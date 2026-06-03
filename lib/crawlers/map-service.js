import 'server-only';

import fs from 'node:fs/promises';
import path from 'node:path';

import intersect from '@turf/intersect';
import union from '@turf/union';
import { polygon as turfPolygon, multiPolygon as turfMultiPolygon, featureCollection } from '@turf/helpers';
import xlsx from 'xlsx';

import { prisma } from '../db.js';
import { getSnapshot, startTrackedJob, updateTrackedJob, finishTrackedJob, stopActiveJob } from '../jobs.js';
import { supportsHeadfulCrawler } from '../runtime-config.js';
import { getPuppeteer, getBrowserLaunchOptions } from './browser.js';
import { getMapSelectors } from '../../src/server/map-selector-config.js';

const FEATURE_KEY = 'mapCrawler';
const OUTPUT_DIR = path.join(process.cwd(), 'output');
const MAP_PAGE_TIMEOUT_MS = Number.parseInt(process.env.MAP_PAGE_TIMEOUT_MS || '45000', 10) || 45000;
const MAP_NAV_SETTLE_MS = Number.parseInt(process.env.MAP_NAV_SETTLE_MS || '900', 10) || 900;
const MAP_PANEL_SETTLE_MS = Number.parseInt(process.env.MAP_PANEL_SETTLE_MS || '450', 10) || 450;
const MAP_SCROLL_WAIT_MS = Number.parseInt(process.env.MAP_SCROLL_WAIT_MS || '180', 10) || 180;
const TILE_DEG_ZOOM_GRID = 360 / Math.pow(2, 18);
const HEADFUL_SUPPORTED = supportsHeadfulCrawler();

const globalMap = globalThis.__ggmMapService || {
  instances: new Map()
};
globalThis.__ggmMapService = globalMap;

const MAP_ACTIVE_STATES = new Set(['running', 'queued']);

/** Cụm chữ cuối feed — chỉ dò trong div[role="feed"], không dò cả body. */
const FEED_END_PHRASES = [
  "you've reached the end of the list",
  'you have reached the end of the list',
  'reached the end of the list',
  'end of the list',
  'đã xem hết danh sách',
  'bạn đã xem hết danh sách',
  'xem hết danh sách',
  'không còn địa điểm nào trong danh sách',
  'không còn kết quả nào',
  'no more places',
  'no more results'
];

const MAX_FEED_SCROLL_ATTEMPTS = 300;

const isMapWorkerLive = (userId) => globalMap.instances.has(userId);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const joinSelectors = (selectors) => (Array.isArray(selectors) ? selectors.filter(Boolean).join(', ') : '');

const nowStamp = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
};

const configureMapPage = async (page) => {
  if (!page || page.__ggmConfigured) return;
  page.__ggmConfigured = true;
  page.setDefaultTimeout(MAP_PAGE_TIMEOUT_MS);
  page.setDefaultNavigationTimeout(MAP_PAGE_TIMEOUT_MS);
};

const closeBrowserSafely = async (job) => {
  try {
    if (job?.browser) await job.browser.close();
  } catch (_) {}
};

const extractLatLng = (url) => {
  if (!url) return { lat: '', lng: '' };
  const at = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (at) return { lat: at[1], lng: at[2] };
  const d = url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (d) return { lat: d[1], lng: d[2] };
  const q = url.match(/[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (q) return { lat: q[1], lng: q[2] };
  return { lat: '', lng: '' };
};

const haversineDistanceKm = (lat1, lng1, lat2, lng2) => {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

const isWithinRadius = (placeLat, placeLng, centerLat, centerLng, radiusKm) => {
  if (!Number.isFinite(placeLat) || !Number.isFinite(placeLng)) return true;
  if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng) || !Number.isFinite(radiusKm) || radiusKm <= 0) {
    return true;
  }
  const dist = haversineDistanceKm(centerLat, centerLng, Number(placeLat), Number(placeLng));
  return dist <= radiusKm;
};

const radiusToZoom = (radiusKm) => {
  if (!Number.isFinite(radiusKm) || radiusKm <= 0) return 14;
  if (radiusKm <= 0.5) return 17;
  if (radiusKm <= 1) return 16;
  if (radiusKm <= 2) return 15;
  if (radiusKm <= 5) return 14;
  if (radiusKm <= 10) return 13;
  if (radiusKm <= 20) return 12;
  if (radiusKm <= 50) return 11;
  if (radiusKm <= 100) return 10;
  return 9;
};

function getBoundaryBbox(boundary) {
  if (!boundary?.coordinates) return null;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  const scan = (coords) => {
    if (Array.isArray(coords[0]) && typeof coords[0][0] === 'number') {
      coords.forEach((point) => {
        minLng = Math.min(minLng, point[0]);
        maxLng = Math.max(maxLng, point[0]);
        minLat = Math.min(minLat, point[1]);
        maxLat = Math.max(maxLat, point[1]);
      });
    } else if (Array.isArray(coords[0])) {
      coords.forEach(scan);
    }
  };

  if (boundary.type === 'Polygon') scan(boundary.coordinates[0]);
  else if (boundary.type === 'MultiPolygon') boundary.coordinates.forEach((polygon) => scan(polygon[0]));

  if (!Number.isFinite(minLng)) return null;
  return { minLng, minLat, maxLng, maxLat };
}

function boundaryToTiledCells(boundary, zoom = 18) {
  if (!boundary?.coordinates || (boundary.type !== 'Polygon' && boundary.type !== 'MultiPolygon')) return [];
  const bbox = getBoundaryBbox(boundary);
  if (!bbox) return [];

  const z = Number.isFinite(zoom) ? zoom : 18;
  const tileDeg = z === 18 ? TILE_DEG_ZOOM_GRID : 360 / Math.pow(2, z);
  const boundaryFeature = boundary.type === 'Polygon' ? turfPolygon(boundary.coordinates) : turfMultiPolygon(boundary.coordinates);
  const cells = [];

  for (let i = Math.floor(bbox.minLng / tileDeg) * tileDeg; i < bbox.maxLng; i += tileDeg) {
    for (let j = Math.floor(bbox.minLat / tileDeg) * tileDeg; j < bbox.maxLat; j += tileDeg) {
      const cellMinLng = i;
      const cellMinLat = j;
      const cellMaxLng = i + tileDeg;
      const cellMaxLat = j + tileDeg;
      const ring = [
        [cellMinLng, cellMinLat],
        [cellMaxLng, cellMinLat],
        [cellMaxLng, cellMaxLat],
        [cellMinLng, cellMaxLat],
        [cellMinLng, cellMinLat]
      ];
      const cellPoly = turfPolygon([ring]);
      try {
        const inter = intersect(featureCollection([cellPoly, boundaryFeature]));
        if (inter?.geometry) {
          const centerLat = (cellMinLat + cellMaxLat) / 2;
          const centerLng = (cellMinLng + cellMaxLng) / 2;
          const radiusKm = Math.ceil(haversineDistanceKm(centerLat, centerLng, cellMinLat, cellMinLng)) || 1;
          cells.push({
            centerLat,
            centerLng,
            radiusKm: Math.max(1, radiusKm),
            minLat: cellMinLat,
            minLng: cellMinLng,
            maxLat: cellMaxLat,
            maxLng: cellMaxLng
          });
        }
      } catch (_) {}
    }
  }

  cells.sort((a, b) => {
    if (Math.abs(a.centerLat - b.centerLat) > 1e-9) return b.centerLat - a.centerLat;
    return a.centerLng - b.centerLng;
  });
  return cells;
}

const buildCirclePolygon = (centerLat, centerLng, radiusKm, steps = 64) => {
  const points = [];
  const earthRadiusKm = 6371;
  const latRad = (centerLat * Math.PI) / 180;

  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * 2 * Math.PI;
    const dx = radiusKm * Math.cos(angle);
    const dy = radiusKm * Math.sin(angle);
    const dLat = (dy / earthRadiusKm) * (180 / Math.PI);
    const dLng = (dx / (earthRadiusKm * Math.cos(latRad))) * (180 / Math.PI);
    points.push([centerLng + dLng, centerLat + dLat]);
  }

  return { type: 'Polygon', coordinates: [points] };
};

function circleToTiledCells(centerLat, centerLng, radiusKm, zoom = 18) {
  if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng) || !Number.isFinite(radiusKm) || radiusKm <= 0) {
    return [];
  }
  const circleGeom = buildCirclePolygon(centerLat, centerLng, radiusKm);
  return boundaryToTiledCells(circleGeom, zoom);
}

function ensureCellBbox(cell, zoom = 17) {
  if (
    Number.isFinite(cell?.minLat) &&
    Number.isFinite(cell?.minLng) &&
    Number.isFinite(cell?.maxLat) &&
    Number.isFinite(cell?.maxLng)
  ) {
    return cell;
  }
  if (!Number.isFinite(cell?.centerLat) || !Number.isFinite(cell?.centerLng)) return cell;
  const z = Number.isFinite(zoom) ? zoom : 17;
  const tileDeg = z === 18 ? TILE_DEG_ZOOM_GRID : 360 / Math.pow(2, z);
  const half = tileDeg / 2;
  return {
    ...cell,
    minLng: cell.centerLng - half,
    maxLng: cell.centerLng + half,
    minLat: cell.centerLat - half,
    maxLat: cell.centerLat + half
  };
}

function buildGridProgress(cells, gridZoom) {
  const normalized = (Array.isArray(cells) ? cells : [])
    .map((cell, idx) => {
      const withBbox = ensureCellBbox(cell, gridZoom);
      if (
        !Number.isFinite(withBbox.minLat) ||
        !Number.isFinite(withBbox.minLng) ||
        !Number.isFinite(withBbox.maxLat) ||
        !Number.isFinite(withBbox.maxLng)
      ) {
        return null;
      }
      return {
        index: idx + 1,
        minLat: withBbox.minLat,
        minLng: withBbox.minLng,
        maxLat: withBbox.maxLat,
        maxLng: withBbox.maxLng,
        centerLat: withBbox.centerLat,
        centerLng: withBbox.centerLng
      };
    })
    .filter(Boolean);

  if (!normalized.length) return null;

  return {
    zoom: gridZoom,
    totalCells: normalized.length,
    activeCellIndex: null,
    completedCellIndices: [],
    cells: normalized
  };
}

function computeCellsFromRunConfig(runConfig) {
  if (!runConfig || typeof runConfig !== 'object') return [];
  const gridZoom = Number.isFinite(runConfig.gridZoom) ? runConfig.gridZoom : 17;
  const hasBoundary = runConfig.boundary?.coordinates;
  if (hasBoundary) {
    return boundaryToTiledCells(runConfig.boundary, gridZoom);
  }
  if (
    runConfig.regionMode !== 'place' &&
    Number.isFinite(runConfig.centerLat) &&
    Number.isFinite(runConfig.centerLng) &&
    Number.isFinite(runConfig.radiusKm) &&
    runConfig.radiusKm > 0
  ) {
    const cells = circleToTiledCells(runConfig.centerLat, runConfig.centerLng, runConfig.radiusKm, gridZoom);
    if (cells.length) return cells;
  }
  if (Number.isFinite(runConfig.centerLat) && Number.isFinite(runConfig.centerLng)) {
    return [
      {
        centerLat: runConfig.centerLat,
        centerLng: runConfig.centerLng,
        radiusKm: Number.isFinite(runConfig.radiusKm) && runConfig.radiusKm > 0 ? runConfig.radiusKm : 10
      }
    ];
  }
  return [];
}

function inferGridProgressFromLogs(snapshot, baseGrid) {
  if (!baseGrid?.cells?.length) return baseGrid;
  const logs = Array.isArray(snapshot?.logs) ? snapshot.logs : [];
  let activeCellIndex = baseGrid.activeCellIndex ?? null;
  let completedCellIndices = Array.isArray(baseGrid.completedCellIndices) ? [...baseGrid.completedCellIndices] : [];

  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const match = String(logs[i] || '').match(/Đang quét ô (\d+)\/(\d+)/i);
    if (!match) continue;
    const current = Number.parseInt(match[1], 10);
    if (!Number.isFinite(current) || current < 1) break;
    const completedSet = new Set(completedCellIndices);
    if (completedSet.has(current)) {
      activeCellIndex = null;
    } else {
      activeCellIndex = current;
    }
    for (let n = 1; n < current; n += 1) completedSet.add(n);
    completedCellIndices = [...completedSet].sort((a, b) => a - b);
    break;
  }

  return { ...baseGrid, activeCellIndex, completedCellIndices };
}

function resolveGridProgressForStatus(userId, snapshot) {
  const state = String(snapshot?.state || 'idle').toLowerCase();
  if (!MAP_ACTIVE_STATES.has(state)) return null;

  const liveJob = globalMap.instances.get(userId);
  if (liveJob?.gridProgress?.cells?.length) {
    return liveJob.gridProgress;
  }

  if (snapshot?.gridProgress?.cells?.length) {
    return inferGridProgressFromLogs(snapshot, snapshot.gridProgress);
  }

  const runConfig = snapshot?.runConfig;
  if (!runConfig) return null;

  const rebuilt = buildGridProgress(computeCellsFromRunConfig(runConfig), runConfig.gridZoom || 17);
  if (!rebuilt) return null;
  return inferGridProgressFromLogs(snapshot, rebuilt);
}

function boundaryToCenterAndRadius(boundary) {
  const bbox = getBoundaryBbox(boundary);
  if (!bbox) return null;
  const centerLat = (bbox.minLat + bbox.maxLat) / 2;
  const centerLng = (bbox.minLng + bbox.maxLng) / 2;
  const radiusKm = Math.ceil(haversineDistanceKm(centerLat, centerLng, bbox.minLat, bbox.minLng) * 1.2);
  return { centerLat, centerLng, radiusKm: Math.max(1, radiusKm) };
}

const buildSearchUrl = (keyword, centerLat, centerLng, radiusKm, boundary, forcedZoom) => {
  if (boundary) {
    const cr = boundaryToCenterAndRadius(boundary);
    if (cr) return buildSearchUrl(keyword, cr.centerLat, cr.centerLng, cr.radiusKm, null, forcedZoom);
  }
  if (Number.isFinite(centerLat) && Number.isFinite(centerLng)) {
    const zoom = Number.isFinite(forcedZoom) ? forcedZoom : radiusToZoom(radiusKm);
    return `https://www.google.com/maps/search/${encodeURIComponent(keyword)}/@${centerLat},${centerLng},${zoom}z`;
  }
  return `https://www.google.com/maps/search/${encodeURIComponent(keyword)}`;
};

const getText = async (page, selectors) =>
  page.evaluate((selectorsToCheck) => {
    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    for (const selector of selectorsToCheck) {
      const nodes = Array.from(document.querySelectorAll(selector));
      for (const node of nodes) {
        const text = node.textContent?.trim() || '';
        if (isVisible(node) && text) return text;
      }
    }
    return '';
  }, selectors);

const stripUrlParams = (url) => {
  if (!url) return '';
  return String(url).split('#')[0].split('?')[0];
};

function extractPlaceIdFromMapUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    const qp = u.searchParams.get('query_place_id');
    if (qp) return qp;
  } catch (_) {}
  try {
    const matchA = url.match(/!1s([^!]+)!2e[0-9]/);
    if (matchA?.[1]) return decodeURIComponent(matchA[1]);
    const matchB = url.match(/!3m1!4b1!4m5!3m4!1s([^!]+)!/);
    if (matchB?.[1]) return decodeURIComponent(matchB[1]);
  } catch (_) {}
  return null;
}

function normalizePlaceUrl(url) {
  const cleanUrl = stripUrlParams(url);
  const placeId = extractPlaceIdFromMapUrl(url);
  if (!placeId) {
    return { url: cleanUrl || url, placeId: null, cleanUrl };
  }
  try {
    const base = new URL('https://www.google.com/maps/search/');
    base.searchParams.set('api', '1');
    base.searchParams.set('query_place_id', placeId);
    return { url: base.toString(), placeId, cleanUrl };
  } catch (_) {
    const sep = String(url || '').includes('?') ? '&' : '?';
    return { url: `${url}${sep}query_place_id=${encodeURIComponent(placeId)}`, placeId, cleanUrl };
  }
}

const extractPlaceInfoFromDOM = async (page) => {
  const selectorConfig = getMapSelectors();
  return page.evaluate((cfg) => {
    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const feed = document.querySelector('div[role="feed"]');
    const isInFeed = (el) => Boolean(feed && el && feed.contains(el));
    const selectAllIn = (root, selectors) => {
      const query = Array.isArray(selectors) ? selectors.filter(Boolean).join(', ') : '';
      return query ? Array.from(root.querySelectorAll(query)) : [];
    };
    const firstVisibleText = (selectors, root = document) => {
      for (const node of selectAllIn(root, selectors)) {
        if (isInFeed(node)) continue;
        const text = node.textContent?.trim() || '';
        if (isVisible(node) && text) return text;
      }
      return '';
    };
    const firstVisible = (selectors, root = document) => {
      for (const node of selectAllIn(root, selectors)) {
        if (isInFeed(node)) continue;
        if (isVisible(node)) return node;
      }
      return null;
    };
    const findPlaceDetailRoot = () => {
      let titleNode = null;
      for (const node of selectAllIn(document, cfg.placeTitle)) {
        if (!isVisible(node) || isInFeed(node)) continue;
        titleNode = node;
        break;
      }
      if (!titleNode) return document;

      const markers = [
        '[data-item-id="address"]',
        'button[jsaction*="pane.review"]',
        'button[jsaction*="pane.rating.category"]',
        'button[jsaction*="pane.heroHeaderImage"]'
      ];
      let root = titleNode;
      for (let node = titleNode; node && node !== document.body; node = node.parentElement) {
        const hasMarker = markers.some((selector) => node.querySelector(selector));
        if (hasMarker) root = node;
      }
      if (isInFeed(root)) {
        return titleNode.closest('[role="main"]') || titleNode.parentElement || titleNode;
      }
      return root;
    };

    const normalizeCount = (value) => {
      if (!value) return '';
      const raw = String(value).trim();
      const lower = raw.toLowerCase();
      const compact = lower.match(/(\d+(?:[\.,]\d+)?)(?:\s*)(k|nghìn|nghin|ngh)/i);
      if (compact) {
        const num = parseFloat(compact[1].replace(',', '.'));
        if (!Number.isNaN(num)) return String(Math.round(num * 1000));
      }
      return raw.replace(/[^\d]/g, '');
    };
    const extractReviewFromText = (text) => {
      if (!text) return '';
      const t = String(text).replace(/\s+/g, ' ').trim();
      const inParen = t.match(/\(([\d\.,kK]+)\)/);
      if (inParen) return normalizeCount(inParen[1]);
      const basedOn = t.match(/(?:dựa trên|based on)\s*([\d\.,kK]+)/i);
      if (basedOn) return normalizeCount(basedOn[1]);
      const withWord = t.match(/([\d\.,kK]+)\s*(?:đánh giá|reviews?|bài đánh giá|lượt đánh giá)/i);
      if (withWord) return normalizeCount(withWord[1]);
      return '';
    };
    const extractReviewCount = (root) => {
      const groups = [
        cfg.reviewChartButtons,
        cfg.reviewBadge,
        cfg.reviewButtons,
        cfg.reviewBlocks,
        cfg.reviewNearRating,
        cfg.reviewAria
      ];
      for (const selectors of groups) {
        for (const el of selectAllIn(root, selectors)) {
          if (isInFeed(el) || !isVisible(el)) continue;
          const value = extractReviewFromText(
            el.getAttribute('aria-label') || el.textContent || el.getAttribute('data-tooltip') || ''
          );
          if (value) return value;
        }
      }
      return '';
    };
    const extractImageUrl = (root) => {
      for (const node of selectAllIn(root, cfg.placeImages)) {
        if (isInFeed(node) || !isVisible(node)) continue;
        const rect = node.getBoundingClientRect();
        if (rect.width < 40 || rect.height < 40) continue;
        const src = node.getAttribute('src') || node.currentSrc || '';
        if (src) return src;
      }
      return '';
    };

    const pickCategory = (root) => {
      let value = firstVisibleText(cfg.placeCategory, root);
      if (value) return value;
      for (const btn of selectAllIn(document, ['button[jsaction*="pane.rating.category"]', 'button.DkEaL'])) {
        if (isInFeed(btn) || !isVisible(btn)) continue;
        value = (btn.textContent || btn.getAttribute('aria-label') || '').replace(/^(category|danh mục)[:\s]*/i, '').trim();
        if (value) return value;
      }
      return '';
    };

    const root = findPlaceDetailRoot();
    const name = firstVisibleText(cfg.placeTitle, root);
    const category = pickCategory(root) || pickCategory(document);
    const rating = firstVisibleText(cfg.placeRating, root);
    const reviewCount = extractReviewCount(root);
    const imageUrl = extractImageUrl(root);

    const byDataId = (id) => {
      const el = firstVisible([`[data-item-id="${id}"]`], root);
      if (!el) return '';
      return (el.textContent || '').trim();
    };
    const websiteEl = firstVisible(cfg.websiteLinks, root);
    const website = websiteEl?.getAttribute('href') || (websiteEl?.textContent || '').trim();

    const normalizePhone = (value) => {
      if (!value) return '';
      return value.replace(/^tel:/i, '').trim();
    };

    let phone = '';
    const telLink = firstVisible(cfg.phoneLinks, root);
    if (telLink?.getAttribute('href')) {
      phone = normalizePhone(telLink.getAttribute('href'));
    }
    if (!phone) {
      for (const selector of cfg.phoneButtons || []) {
        const el = firstVisible([selector], root);
        if (!el) continue;
        const dataId = el.getAttribute('data-item-id') || '';
        const aria = el.getAttribute('aria-label') || '';
        const tooltip = el.getAttribute('data-tooltip') || '';
        const text = (el.textContent || '').trim();
        const fromDataId = dataId.includes('tel:') ? dataId.split('tel:')[1] : '';
        const candidate = aria || tooltip || fromDataId || text;
        phone = normalizePhone(candidate.replace(/[^0-9+().\\s-]/g, '').trim());
        if (phone) break;
      }
    }

    let address = '';
    for (const dataItem of cfg.addressDataItems || []) {
      address = byDataId(dataItem);
      if (address) break;
    }
    if (!address) {
      const addrBtn = firstVisible(cfg.addressButtons, root);
      address = (addrBtn?.getAttribute('aria-label') || addrBtn?.getAttribute('data-tooltip') || '')
        .replace(/^(Sao chép địa chỉ|Copy address)[:\s]*/i, '')
        .trim();
    }

    let plusCode = '';
    for (const dataItem of cfg.plusCodeDataItems || []) {
      plusCode = byDataId(dataItem);
      if (plusCode) break;
    }
    let openingHours = '';
    for (const dataItem of cfg.openingHoursDataItems || []) {
      openingHours = byDataId(dataItem);
      if (openingHours) break;
    }

    if (address) {
      address = address
        .substring(1)
        .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s\p{P}\p{S}]+/gu, '')
        .replace(/\bNg\./g, 'Ngõ')
        .replace(/\bP\./g, 'Phố')
        .replace(/\bĐ\./g, 'Đường')
        .trim();
    }

    return {
      name,
      category,
      rating,
      reviewCount,
      imageUrl,
      info: { address, phone, website, plusCode, openingHours }
    };
  }, selectorConfig);
};

const extractPlaceDetails = async (page) => {
  await page.waitForSelector('h1', { timeout: 60000 });
  const { name, category, rating, reviewCount, info, imageUrl } = await extractPlaceInfoFromDOM(page);
  const rawUrl = page.url();
  const norm = normalizePlaceUrl(rawUrl);
  const { lat, lng } = extractLatLng(norm.url);
  return {
    name,
    category,
    rating,
    review_count: reviewCount,
    address: info.address,
    phone: info.phone,
    website: info.website,
    plus_code: info.plusCode,
    opening_hours: info.openingHours,
    image_url: imageUrl || '',
    lat: lat ? Number(lat) : null,
    lng: lng ? Number(lng) : null,
    map_url: norm.url,
    place_id: norm.placeId || null
  };
};

const enrichDetailFromFeedCard = async (page, link, detail) => {
  if (!detail) return detail;
  const needsFeed =
    !detail.category || !detail.review_count || !detail.image_url || !detail.address || !detail.rating;
  if (!needsFeed) return detail;

  const feedCardDetail = await extractFromFeedCard(page, link).catch(() => null);
  if (!feedCardDetail) return detail;

  return {
    ...detail,
    category: detail.category || feedCardDetail.category || '',
    rating: detail.rating || feedCardDetail.rating || '',
    review_count: detail.review_count || feedCardDetail.review_count || '',
    image_url: detail.image_url || feedCardDetail.image_url || '',
    address: detail.address || feedCardDetail.address || '',
    opening_hours: detail.opening_hours || feedCardDetail.opening_hours || ''
  };
};

const extractFromPanel = async (page, placeUrl) => {
  const panelSelectors = getMapSelectors().panelReady;
  await Promise.race(panelSelectors.map((selector) => page.waitForSelector(selector, { timeout: 6000 }))).catch(() => {});
  await sleep(Math.min(180, MAP_PANEL_SETTLE_MS));
  const { name, category, rating, reviewCount, info, imageUrl } = await extractPlaceInfoFromDOM(page);
  const norm = normalizePlaceUrl(placeUrl);
  const { lat, lng } = extractLatLng(norm.url);
  return {
    name,
    category,
    rating,
    review_count: reviewCount,
    address: info.address,
    phone: info.phone,
    website: info.website,
    plus_code: info.plusCode,
    opening_hours: info.openingHours,
    image_url: imageUrl || '',
    lat: lat ? Number(lat) : null,
    lng: lng ? Number(lng) : null,
    map_url: norm.url,
    place_id: norm.placeId || null
  };
};

const waitForMapSurface = async (page, timeoutMs = Math.max(2200, MAP_NAV_SETTLE_MS * 4)) => {
  const selectors = getMapSelectors().mapSurface;
  await Promise.race(selectors.map((selector) => page.waitForSelector(selector, { timeout: timeoutMs }))).catch(() => {});
  await sleep(Math.min(160, MAP_NAV_SETTLE_MS));
};

const getPanelSignature = async (page) => {
  try {
    return await page.evaluate((cfg) => {
      const isVisible = (el) => {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const pick = (selectors) => {
        for (const selector of selectors) {
          const nodes = Array.from(document.querySelectorAll(selector));
          for (const node of nodes) {
            const text = node.textContent?.trim();
            if (isVisible(node) && text) return text;
          }
        }
        return '';
      };
      const title = pick(cfg.placeTitle || []);
      const address = pick([...(cfg.addressButtons || []), ...((cfg.addressDataItems || []).map((id) => `[data-item-id="${id}"]`))]);
      return `${title}||${address}`;
    }, getMapSelectors());
  } catch (_) {
    return '';
  }
};

const waitForPanelContentChange = async (page, previousSignature) => {
  await page.waitForFunction(
    (prev, cfg) => {
      const isVisible = (el) => {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const pick = (selectors) => {
        for (const selector of selectors) {
          const nodes = Array.from(document.querySelectorAll(selector));
          for (const node of nodes) {
            const text = node.textContent?.trim();
            if (isVisible(node) && text) return text;
          }
        }
        return '';
      };
      const title = pick(cfg.placeTitle || []);
      const address = pick([...(cfg.addressButtons || []), ...((cfg.addressDataItems || []).map((id) => `[data-item-id="${id}"]`))]);
      const signature = `${title}||${address}`;
      if (!signature) return false;
      if (!prev) return true;
      return signature !== prev;
    },
    { timeout: Math.max(2200, MAP_PANEL_SETTLE_MS * 4) },
    previousSignature,
    getMapSelectors()
  ).catch(() => {});
  await sleep(80);
};

const hasReachedEndOfList = async (page) =>
  page.evaluate((phrases) => {
    const feed = document.querySelector('div[role="feed"]');
    if (!feed) return false;
    const lower = String(feed.innerText || '').toLowerCase();
    return phrases.some((phrase) => lower.includes(String(phrase).toLowerCase()));
  }, FEED_END_PHRASES);

const normalizeFeedHref = (href) => stripUrlParams(href);

const getLinksFromFeed = async (page) => {
  const selectors = getMapSelectors().feedItemLinks;
  const query = joinSelectors(selectors);
  if (!query) return [];
  const links = await page.$$eval(query, (els) => els.map((el) => el.href));
  return links.map((href) => normalizeFeedHref(href));
};

const clickFeedItemByHref = async (page, href) => {
  const selectors = getMapSelectors().feedItemLinks;
  const query = joinSelectors(selectors);
  if (!query) throw new Error('Chưa cấu hình selector feed.');

  const handles = await page.$$(query);
  try {
    for (const handle of handles) {
      const normalized = await handle.evaluate((node) => String(node?.href || '').split('#')[0].split('?')[0]);
      if (normalized !== href) continue;

      const clickableHandle = await handle.evaluateHandle((node, containerSelectors) => {
        if (!node) return null;
        const selectorsToCheck = Array.isArray(containerSelectors) ? containerSelectors : [];
        for (const selector of selectorsToCheck) {
          if (!selector) continue;
          const container = node.closest(selector);
          if (container) return container;
        }
        return node;
      }, getMapSelectors().feedCardContainers || []);

      const clickableElement = clickableHandle?.asElement?.() || handle;
      await clickableElement.evaluate((node) => node.scrollIntoView({ block: 'center', inline: 'nearest' }));
      await sleep(80);
      await clickableElement.click({ delay: 40 });
      await clickableHandle?.dispose?.().catch(() => {});
      return;
    }
    throw new Error('Không tìm thấy item trong feed.');
  } finally {
    await Promise.all(handles.map((handle) => handle.dispose().catch(() => {}))).catch(() => {});
  }
};

const extractFromFeedCard = async (page, placeUrl) => {
  const selectorConfig = getMapSelectors();
  const normalizedTarget = normalizeFeedHref(placeUrl);
  const cardData = await page.evaluate((targetHref, cfg) => {
    const normalizeHref = (href) => String(href || '').split('#')[0].split('?')[0];
    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const queryAll = (selectors, root = document) => {
      const query = Array.isArray(selectors) ? selectors.filter(Boolean).join(', ') : '';
      return query ? Array.from(root.querySelectorAll(query)) : [];
    };
    const firstVisibleText = (selectors, root) => {
      for (const node of queryAll(selectors, root)) {
        const text = node.textContent?.trim() || '';
        if (isVisible(node) && text) return text;
      }
      return '';
    };
    const linesFromRow = (row) =>
      String(row?.innerText || row?.textContent || '')
        .split('\n')
        .map((part) => part.replace(/\s+/g, ' ').trim())
        .filter(Boolean);

    const linkNode = queryAll(cfg.feedItemLinks).find((node) => normalizeHref(node.href) === targetHref);
    if (!linkNode) return null;

    let card = null;
    for (const selector of cfg.feedCardContainers || []) {
      if (!selector) continue;
      const candidate = linkNode.closest(selector);
      if (candidate) {
        card = candidate;
        break;
      }
    }
    if (!card) card = linkNode.closest('div[role="article"]') || linkNode.parentElement;
    if (!card) return null;

    const normalizeCount = (value) => {
      if (!value) return '';
      const raw = String(value).trim();
      const lower = raw.toLowerCase();
      const compact = lower.match(/(\d+(?:[\.,]\d+)?)(?:\s*)(k|nghìn|nghin|ngh)/i);
      if (compact) {
        const num = parseFloat(compact[1].replace(',', '.'));
        if (!Number.isNaN(num)) return String(Math.round(num * 1000));
      }
      return raw.replace(/[^\d]/g, '');
    };
    const extractReviewFromText = (text) => {
      if (!text) return '';
      const t = String(text).replace(/\s+/g, ' ').trim();
      const inParen = t.match(/\(([\d\.,kK]+)\)/);
      if (inParen) return normalizeCount(inParen[1]);
      const basedOn = t.match(/(?:dựa trên|based on)\s*([\d\.,kK]+)/i);
      if (basedOn) return normalizeCount(basedOn[1]);
      const withWord = t.match(/([\d\.,kK]+)\s*(?:đánh giá|reviews?|bài đánh giá|lượt đánh giá)/i);
      if (withWord) return normalizeCount(withWord[1]);
      return '';
    };

    const title = firstVisibleText(cfg.feedCardTitle, card);
    const rating = firstVisibleText(cfg.feedCardRatingValue, card);
    let imageUrl = '';
    for (const node of queryAll(cfg.feedCardImages, card)) {
      const src = node.getAttribute('src') || node.currentSrc || '';
      if (isVisible(node) && src) {
        imageUrl = src;
        break;
      }
    }
    let reviewCount = '';
    for (const node of queryAll(cfg.feedCardReviewCount, card)) {
      const value = extractReviewFromText(node.textContent || node.getAttribute('aria-label') || '');
      if (value) {
        reviewCount = value;
        break;
      }
    }
    if (!reviewCount) {
      reviewCount = extractReviewFromText(linkNode.getAttribute('aria-label') || '');
    }
    const metaRows = queryAll(cfg.feedCardMetaRows, card).filter((node) => isVisible(node));

    let category = '';
    let address = '';
    let openingHours = '';

    const looksLikeCategory = (part) => {
      const text = String(part || '').trim();
      if (!text || text.length < 2) return false;
      if (/^\d+([.,]\d+)?$/.test(text)) return false;
      if (/^\d+([.,]\d+)?\s*\(/.test(text)) return false;
      if (/(open|close|closes|opening|đóng cửa|mở cửa|24\s*hours)/i.test(text)) return false;
      return true;
    };

    for (const row of metaRows) {
      const line = linesFromRow(row).join(' · ');
      if (!line) continue;
      if (!reviewCount) {
        const fromRow = extractReviewFromText(line);
        if (fromRow) reviewCount = fromRow;
      }
      const parts = line.split('·').map((part) => part.trim()).filter(Boolean);
      if (!category) {
        const categoryPart = parts.find((part) => looksLikeCategory(part));
        if (categoryPart) category = categoryPart;
      }
      if (!address && parts.length >= 2) {
        const last = parts[parts.length - 1];
        if (last && !/(open|close|đóng|mở)/i.test(last)) address = last;
      }
      if (!openingHours && /(open|close|closes|opening|đóng cửa|mở cửa)/i.test(line)) {
        openingHours = line;
      }
    }

    return { title, rating, reviewCount, category, address, openingHours, imageUrl };
  }, normalizedTarget, selectorConfig);

  if (!cardData?.title) return null;

  const norm = normalizePlaceUrl(placeUrl);
  const { lat, lng } = extractLatLng(norm.url);
  return {
    name: cardData.title,
    category: cardData.category,
    rating: cardData.rating,
    review_count: cardData.reviewCount || '',
    address: cardData.address,
    phone: '',
    website: '',
    plus_code: '',
    opening_hours: cardData.openingHours,
    image_url: cardData.imageUrl || '',
    lat: lat ? Number(lat) : null,
    lng: lng ? Number(lng) : null,
    map_url: norm.url,
    place_id: norm.placeId || null
  };
};

const scrollFeed = async (page, waitMs = MAP_SCROLL_WAIT_MS, boost = false) => {
  await page.evaluate((repeat) => {
    const feed = document.querySelector('div[role="feed"]');
    if (!feed) return;
    const parent = feed.closest('[style*="overflow"]') || feed.parentElement;
    for (let i = 0; i < repeat; i += 1) {
      feed.scrollBy(0, feed.scrollHeight);
      if (parent && parent.scrollHeight > parent.clientHeight) {
        parent.scrollTop = parent.scrollHeight;
      }
    }
  }, boost ? 3 : 1);
  await sleep(60);
  try {
    const feed = await page.$('div[role="feed"]');
    if (feed) {
      await feed.focus();
      const times = boost ? 3 : 1;
      for (let i = 0; i < times; i += 1) {
        await page.keyboard.press('PageDown');
      }
    }
  } catch (_) {}
  try {
    await page.mouse.wheel({ deltaY: boost ? 2400 : 1200 });
  } catch (_) {}
  await sleep(waitMs);
};

const getFeedBatchTarget = (job) => {
  if (job.unlimited) return 30;
  const remaining = Math.max(job.limit - job.results.length, 0);
  if (remaining <= 0) return 0;
  return Math.min(Math.max(remaining + 8, 16), Math.max(remaining * 2, 24));
};

function isWithinBoundary(lat, lng, boundary) {
  if (!boundary || !boundary.coordinates) return true;
  const point = [Number(lng), Number(lat)];
  if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) return true;

  const pointInRing = (ring, p) => {
    const x = p[0];
    const y = p[1];
    let inside = false;
    const n = ring.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = ring[i][0];
      const yi = ring[i][1];
      const xj = ring[j][0];
      const yj = ring[j][1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };

  if (boundary.type === 'Polygon') {
    const outer = boundary.coordinates[0];
    if (!pointInRing(outer, point)) return false;
    for (let i = 1; i < boundary.coordinates.length; i += 1) {
      if (pointInRing(boundary.coordinates[i], point)) return false;
    }
    return true;
  }

  if (boundary.type === 'MultiPolygon') {
    for (const poly of boundary.coordinates) {
      const outer = poly[0];
      if (!pointInRing(outer, point)) continue;
      let inHole = false;
      for (let i = 1; i < poly.length; i += 1) {
        if (pointInRing(poly[i], point)) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return true;
    }
    return false;
  }
  return true;
}

const appendLog = async (userId, message) => {
  const previous = await getSnapshot(userId, FEATURE_KEY);
  const logs = Array.isArray(previous.logs) ? previous.logs.slice(-149) : [];
  logs.push(message);
  await updateTrackedJob({ userId, featureKey: FEATURE_KEY, patch: { logs } });
  return logs;
};

const setStatusSnapshot = async (userId, patch = {}, persistState) => {
  const previous = await getSnapshot(userId, FEATURE_KEY);
  const next = {
    ...previous,
    ...patch
  };
  await updateTrackedJob({ userId, featureKey: FEATURE_KEY, patch: next, persistState });
  return next;
};

const publishGridProgress = async (userId, gridProgress) => {
  await setStatusSnapshot(userId, { gridProgress: gridProgress || null });
};

const persistMapResult = async ({ userId, keyword, detail, insideRegion }) => {
  await prisma.mapPlaceResult.create({
    data: {
      userId,
      keyword,
      name: detail.name || 'Không có tên',
      imageUrl: detail.image_url || null,
      category: detail.category || null,
      rating: detail.rating || null,
      reviewCount: detail.review_count || null,
      address: detail.address || null,
      phone: detail.phone || null,
      website: detail.website || null,
      plusCode: detail.plus_code || null,
      openingHours: detail.opening_hours || null,
      lat: Number.isFinite(detail.lat) ? detail.lat : null,
      lng: Number.isFinite(detail.lng) ? detail.lng : null,
      mapUrl: detail.map_url || '',
      placeId: detail.place_id || null,
      insideRegion
    }
  });
};

const collectAndExtractStreaming = async (page, job, searchUrl) => {
  const visitedLinks = new Set();
  const queuedLinks = new Set();
  const hasBoundary = job.boundary && job.boundary.coordinates;
  const hasRadiusFilter =
    job.regionMode !== 'place' &&
    !hasBoundary &&
    Number.isFinite(job.centerLat) &&
    Number.isFinite(job.centerLng) &&
    Number.isFinite(job.radiusKm) &&
    job.radiusKm > 0;

  await appendLog(
    job.userId,
    hasBoundary
      ? '1 tab: Cuộn feed theo lô + trích xuất (lọc theo biên giới vùng)...'
      : hasRadiusFilter
        ? `1 tab: Cuộn feed theo lô + trích xuất (lọc theo bán kính ${job.radiusKm}km)...`
        : '1 tab: Cuộn feed theo lô + trích xuất...'
  );

  let lastCount = 0;
  let lastReportedCount = -1;
  let feedExhausted = false;

  const collectCandidateBatch = async () => {
    const batch = [];
    let skippedByLink = 0;
    const targetSize = getFeedBatchTarget(job);
    let scrollAttempts = 0;

    for (;;) {
      if (job.cancelled || job.results.length >= job.limit) {
        return { batch, feedExhausted: true };
      }

      const links = await getLinksFromFeed(page);
      const count = links.length;

      if (count > lastCount) {
        lastCount = count;
      }

      if (count !== lastReportedCount) {
        lastReportedCount = count;
        await appendLog(job.userId, `Đang cuộn danh sách... hiện có ${count} địa điểm trong feed.`);
      }

      for (const link of links) {
        if (targetSize > 0 && batch.length >= targetSize) break;
        if (visitedLinks.has(link) || queuedLinks.has(link)) continue;
        const norm = normalizePlaceUrl(link);
        const key = norm.placeId ? `pid:${norm.placeId}` : `url:${norm.cleanUrl || norm.url}`;
        if (job.seenPlaceKeys.has(key)) {
          skippedByLink += 1;
          continue;
        }
        job.seenPlaceKeys.add(key);
        queuedLinks.add(link);
        batch.push({ href: link, key });
      }

      if (skippedByLink > 0) {
        job.skippedDuplicates += skippedByLink;
        await appendLog(job.userId, `Đã lọc bỏ ${skippedByLink} địa điểm trùng ngay từ feed.`);
        skippedByLink = 0;
      }

      const atEnd = await hasReachedEndOfList(page);
      if (atEnd) {
        await appendLog(job.userId, 'Google Maps báo đã tới cuối danh sách feed (không còn địa điểm mới).');
        return { batch, feedExhausted: true };
      }

      if (targetSize > 0 && batch.length >= targetSize) {
        await appendLog(job.userId, `Đã gom ${batch.length} địa điểm từ feed, chuyển sang trích xuất.`);
        return { batch, feedExhausted: false };
      }

      scrollAttempts += 1;
      if (scrollAttempts >= MAX_FEED_SCROLL_ATTEMPTS) {
        await appendLog(
          job.userId,
          `Đã cuộn ${MAX_FEED_SCROLL_ATTEMPTS} lần nhưng chưa thấy thông báo cuối danh sách — dùng danh sách hiện có.`
        );
        return { batch, feedExhausted: true };
      }

      await scrollFeed(page, MAP_SCROLL_WAIT_MS, true);
    }
  };

  const totalLabel = job.unlimited ? '∞' : job.limit;

  while (!job.cancelled && job.results.length < job.limit) {
    const { batch, feedExhausted: batchFeedExhausted } = await collectCandidateBatch();
    feedExhausted = batchFeedExhausted;

    if (!batch.length) {
      if (feedExhausted) break;
      continue;
    }

    let refreshFeedAfterBatchItem = false;
    for (let batchIndex = 0; batchIndex < batch.length; batchIndex += 1) {
      const item = batch[batchIndex];
      const link = item.href;
      if (job.cancelled || job.results.length >= job.limit) break;

      queuedLinks.delete(link);
      if (visitedLinks.has(link)) continue;
      visitedLinks.add(link);

      try {
        const previousSignature = await getPanelSignature(page);
        await clickFeedItemByHref(page, link);
        await waitForPanelContentChange(page, previousSignature);

        let detail;
        try {
          detail = await extractFromPanel(page, link);
          if (!detail?.name) {
            await sleep(150);
            detail = await extractFromPanel(page, link);
          }
          if (!detail?.name) throw new Error('Panel chưa tải xong');
          detail = await enrichDetailFromFeedCard(page, link, detail);
        } catch (_) {
          const feedCardDetail = await extractFromFeedCard(page, link).catch(() => null);
          if (feedCardDetail?.name) {
            await appendLog(job.userId, '  -> Panel không ổn định, dùng dữ liệu từ thẻ danh sách để tránh reload.');
            detail = feedCardDetail;
          } else {
            await appendLog(job.userId, '  -> Panel lỗi, chuyển sang trang chi tiết để lấy dữ liệu.');
            await page.goto(link, { waitUntil: 'domcontentloaded', timeout: MAP_PAGE_TIMEOUT_MS });
            await waitForMapSurface(page);
            detail = await extractPlaceDetails(page);
            const wentBack = await page.goBack({ waitUntil: 'domcontentloaded', timeout: MAP_PAGE_TIMEOUT_MS }).catch(() => null);
            if (wentBack) {
              await waitForMapSurface(page);
            } else {
              await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: MAP_PAGE_TIMEOUT_MS });
              await waitForMapSurface(page);
            }
            refreshFeedAfterBatchItem = true;
          }
        }

        let inside = true;
        if (hasBoundary) {
          inside = isWithinBoundary(Number(detail.lat), Number(detail.lng), job.boundary);
        } else if (hasRadiusFilter) {
          inside = isWithinRadius(Number(detail.lat), Number(detail.lng), job.centerLat, job.centerLng, job.radiusKm);
        }

        const key = `${Number(detail.lat).toFixed(5)}|${Number(detail.lng).toFixed(5)}|${(detail.name || '').slice(0, 80)}`;
        if (job.seenKeys.has(key)) {
          job.skippedDuplicates += 1;
          await appendLog(job.userId, '  -> Trùng giữa các ô, bỏ qua để không hiển thị lặp.');
          continue;
        }
        job.seenKeys.add(key);

        const shouldPersist = inside || job.includeOutsidePoints;
        if (!inside) {
          await appendLog(
            job.userId,
            hasBoundary
              ? '  -> Ngoài biên giới vùng.'
              : `  -> Ngoài bán kính ${job.radiusKm}km.`
          );
        }

        if (shouldPersist) {
          job.results.push({ ...detail, inside_region: inside });
          await persistMapResult({ userId: job.userId, keyword: job.keyword, detail, insideRegion: inside });
          await appendLog(job.userId, `[${job.results.length}/${totalLabel}] Đã lấy dữ liệu địa điểm.`);
          await setStatusSnapshot(job.userId, {
            state: 'running',
            total: job.unlimited ? 0 : job.limit,
            count: job.results.length,
            keyword: job.keyword
          });
        }
      } catch (error) {
        visitedLinks.delete(link);
        if (item?.key) job.seenPlaceKeys.delete(item.key);
        await appendLog(job.userId, `Không thể lấy địa điểm: ${error.message}`);
        if (String(error?.message || '').includes('item trong feed')) {
          refreshFeedAfterBatchItem = true;
        }
      }

      if (refreshFeedAfterBatchItem) {
        for (let restIndex = batchIndex + 1; restIndex < batch.length; restIndex += 1) {
          queuedLinks.delete(batch[restIndex].href);
        }
        await appendLog(job.userId, 'Đã làm mới ngữ cảnh feed, sẽ quét lại danh sách đang hiển thị.');
        break;
      }
    }

    if (feedExhausted) break;
    if (refreshFeedAfterBatchItem) continue;
  }

  if (job.results.length < job.limit) {
    const totalLabelEnd = job.unlimited ? '∞' : job.limit;
    const regionLabel = hasBoundary ? 'biên giới vùng' : 'bán kính';
    await appendLog(job.userId, `Chỉ lấy được ${job.results.length}/${totalLabelEnd} địa điểm trong ${regionLabel}.`);
  }
};

const clearOutputFiles = async () => {
  try {
    const files = await fs.readdir(OUTPUT_DIR);
    for (const fileName of files) {
      if (fileName.endsWith('.xlsx') || fileName.endsWith('.csv')) {
        await fs.unlink(path.join(OUTPUT_DIR, fileName)).catch(() => {});
      }
    }
  } catch (_) {}
};

const runMapJob = async (job) => {
  try {
    await fs.mkdir(OUTPUT_DIR, { recursive: true });
    await clearOutputFiles();
    await appendLog(job.userId, 'Đã xóa file kết quả map cũ trong thư mục output.');

    job.state = 'running';
    await setStatusSnapshot(job.userId, {
      state: 'running',
      keyword: job.keyword,
      total: job.unlimited ? 0 : job.limit,
      count: 0
    });
    await appendLog(job.userId, 'Đang khởi động trình duyệt Google Maps...');

    if (job.headful && !HEADFUL_SUPPORTED) {
      job.headful = false;
      await appendLog(job.userId, 'Môi trường hiện tại không hỗ trợ mở trình duyệt thật. Hệ thống tự chuyển sang chế độ headless.');
    }

    job.browser = await getPuppeteer().launch(
      getBrowserLaunchOptions({
        headless: job.headful ? false : 'new',
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
        defaultViewport: { width: 1280, height: 800 }
      })
    );
    await appendLog(job.userId, `Đã mở Chromium ở chế độ ${job.headful ? 'headful' : 'headless'}.`);

    try {
      const initialPages = await job.browser.pages();
      for (const page of initialPages) {
        const url = page.url();
        if (!url || url === 'about:blank') {
          try {
            await page.close();
          } catch (_) {}
        }
      }
    } catch (_) {}

    const hasBoundary = job.boundary && job.boundary.coordinates;
    const defaultRadiusKm = Number.isFinite(job.radiusKm) && job.radiusKm > 0 ? job.radiusKm : 10;
    const gridZoom = Number.isFinite(job.gridZoom) ? job.gridZoom : 17;
    let cells;
    if (hasBoundary) {
      cells = boundaryToTiledCells(job.boundary, gridZoom);
    } else if (
      job.regionMode !== 'place' &&
      Number.isFinite(job.centerLat) &&
      Number.isFinite(job.centerLng) &&
      Number.isFinite(job.radiusKm) &&
      job.radiusKm > 0
    ) {
      cells = circleToTiledCells(job.centerLat, job.centerLng, job.radiusKm, gridZoom);
      if (!cells.length) {
        cells = [{ centerLat: job.centerLat, centerLng: job.centerLng, radiusKm: defaultRadiusKm }];
      }
    } else {
      cells = [{ centerLat: job.centerLat, centerLng: job.centerLng, radiusKm: defaultRadiusKm }];
    }

    job.seenKeys = new Set();
    job.seenPlaceKeys = new Set();
    job.skippedDuplicates = 0;
    const maxParallel = 1;

    if (hasBoundary) {
      if (!cells.length) {
        await appendLog(job.userId, 'Không có ô nào trong vùng đã chọn. Kiểm tra lại boundary.');
      } else {
        await appendLog(job.userId, `Vùng chia ${cells.length} ô (zoom ${gridZoom}). Mỗi tài khoản chạy 1 tab.`);
      }
    } else if (Number.isFinite(job.centerLat) && Number.isFinite(job.centerLng) && Number.isFinite(job.radiusKm) && job.radiusKm > 0) {
      await appendLog(
        job.userId,
        `Quét theo tâm (${job.centerLat.toFixed(5)}, ${job.centerLng.toFixed(5)}), R=${job.radiusKm}km, ${cells.length} ô, 1 tab / tài khoản.`
      );
    } else if (job.regionMode === 'place' && job.placeName) {
      await appendLog(job.userId, `Quét theo địa danh "${job.placeName}" với 1 tab cho tài khoản hiện tại.`);
    } else {
      await appendLog(job.userId, 'Quét toàn bộ theo từ khóa với 1 tab cho tài khoản hiện tại.');
    }

    const totalCells = cells.length;
    job.gridProgress = buildGridProgress(cells, gridZoom);
    if (job.gridProgress) {
      await publishGridProgress(job.userId, job.gridProgress);
      await appendLog(job.userId, `Lưới ô quét: ${job.gridProgress.totalCells} ô (zoom ${gridZoom}).`);
    }

    for (let index = 0; index < totalCells; index += 1) {
      if (job.cancelled || job.results.length >= job.limit) break;

      const cell = cells[index];
      if (job.gridProgress) {
        job.gridProgress = { ...job.gridProgress, activeCellIndex: index + 1 };
        await publishGridProgress(job.userId, job.gridProgress);
      }

      const searchQuery = job.regionMode === 'place' && job.placeName ? `${job.keyword} ${job.placeName}` : job.keyword;
      const searchUrl = buildSearchUrl(searchQuery, cell.centerLat, cell.centerLng, cell.radiusKm, null, job.gridZoom);
      let page;
      try {
        await appendLog(job.userId, `Đang quét ô ${index + 1}/${totalCells}...`);
        page = await job.browser.newPage();
        await configureMapPage(page);
        await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: MAP_PAGE_TIMEOUT_MS });
        await waitForMapSurface(page);

        const hasFeed = await page.$('div[role="feed"]');
        if (!hasFeed) {
          const detail = await extractPlaceDetails(page);
          if (detail?.name) {
            const norm = normalizePlaceUrl(detail.map_url || searchUrl);
            const placeKey = norm.placeId ? `pid:${norm.placeId}` : `url:${norm.cleanUrl || norm.url}`;
            if (!job.seenPlaceKeys.has(placeKey)) {
              job.seenPlaceKeys.add(placeKey);
              const key = `${Number(detail.lat).toFixed(5)}|${Number(detail.lng).toFixed(5)}|${(detail.name || '').slice(0, 80)}`;
              if (!job.seenKeys.has(key)) {
                job.seenKeys.add(key);
                const inside = hasBoundary
                  ? isWithinBoundary(Number(detail.lat), Number(detail.lng), job.boundary)
                  : isWithinRadius(Number(detail.lat), Number(detail.lng), job.centerLat, job.centerLng, job.radiusKm);
                const shouldPersist = inside || job.includeOutsidePoints;
                if (shouldPersist) {
                  job.results.push({ ...detail, inside_region: inside });
                  await persistMapResult({ userId: job.userId, keyword: job.keyword, detail, insideRegion: inside });
                  await setStatusSnapshot(job.userId, {
                    state: 'running',
                    total: job.unlimited ? 0 : job.limit,
                    count: job.results.length,
                    keyword: job.keyword
                  });
                }
              }
            }
          }
        } else {
          await collectAndExtractStreaming(page, job, searchUrl);
        }
      } catch (error) {
        await appendLog(job.userId, `Lỗi khi quét ô ${index + 1}/${totalCells}: ${error.message}`);
      } finally {
        if (job.gridProgress) {
          const completed = new Set(job.gridProgress.completedCellIndices || []);
          completed.add(index + 1);
          job.gridProgress = {
            ...job.gridProgress,
            activeCellIndex: null,
            completedCellIndices: [...completed].sort((a, b) => a - b)
          };
          await publishGridProgress(job.userId, job.gridProgress);
        }
        if (page) {
          try {
            await page.close();
          } catch (_) {}
        }
      }
    }

    if (job.cancelled) {
      job.state = 'cancelled';
      await finishTrackedJob({
        userId: job.userId,
        featureKey: FEATURE_KEY,
        state: 'CANCELLED',
        patch: {
          ...(await getSnapshot(job.userId, FEATURE_KEY)),
          state: 'cancelled',
          keyword: job.keyword,
          total: job.unlimited ? 0 : job.limit,
          count: job.results.length,
          gridProgress: null
        }
      });
      return;
    }

    if (job.skippedDuplicates > 0) {
      await appendLog(job.userId, `Đã bỏ qua ${job.skippedDuplicates} địa điểm trùng.`);
    }

    if (!job.results.length) {
      job.state = 'done';
      await finishTrackedJob({
        userId: job.userId,
        featureKey: FEATURE_KEY,
        state: 'DONE',
        patch: {
          ...(await getSnapshot(job.userId, FEATURE_KEY)),
          state: 'done',
          keyword: job.keyword,
          total: job.unlimited ? 0 : job.limit,
          count: 0,
          gridProgress: null
        }
      });
      return;
    }

    const stamp = nowStamp();
    const xlsxPath = path.join(OUTPUT_DIR, `places-${stamp}.xlsx`);
    const csvPath = path.join(OUTPUT_DIR, `places-${stamp}.csv`);
    const worksheet = xlsx.utils.json_to_sheet(job.results);
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, worksheet, 'places');
    xlsx.writeFile(workbook, xlsxPath);
    const csv = xlsx.utils.sheet_to_csv(worksheet);
    await fs.writeFile(csvPath, csv, 'utf8');

    job.state = 'done';
    await finishTrackedJob({
      userId: job.userId,
      featureKey: FEATURE_KEY,
      state: 'DONE',
      patch: {
        ...(await getSnapshot(job.userId, FEATURE_KEY)),
        state: 'done',
        keyword: job.keyword,
        total: job.unlimited ? 0 : job.limit,
        count: job.results.length,
        output: {
          xlsx: path.basename(xlsxPath),
          csv: path.basename(csvPath)
        },
        gridProgress: null
      }
    });
  } catch (error) {
    console.error('[map-service] runMapJob failed:', error);
    job.state = 'error';
    await finishTrackedJob({
      userId: job.userId,
      featureKey: FEATURE_KEY,
      state: 'ERROR',
      patch: {
        ...(await getSnapshot(job.userId, FEATURE_KEY)),
        state: 'error',
        logs: [...(((await getSnapshot(job.userId, FEATURE_KEY)).logs || []).slice(-149)), `Lỗi tiến trình: ${error.message || 'Không xác định'}`],
        error: error.message || 'Lỗi không xác định.',
        gridProgress: null
      }
    });
  } finally {
    await closeBrowserSafely(job);
    globalMap.instances.delete(job.userId);
  }
};

const listMapResults = async (userId) =>
  prisma.mapPlaceResult.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' }
  });

const clearMapResults = async (userId) => {
  await prisma.mapPlaceResult.deleteMany({ where: { userId } });
};

const startMapRun = async ({
  userId,
  keyword,
  placeName,
  regionMode,
  limit,
  headful,
  boundary,
  centerLat,
  centerLng,
  radiusKm,
  gridZoom,
  includeOutsidePoints,
  clearPrevious = true
}) => {
  const parsedLimit = Number(limit || 0);
  const unlimited = parsedLimit === 0;
  const finalLimit = unlimited ? Number.MAX_SAFE_INTEGER : parsedLimit;

  const job = {
    userId,
    keyword,
    placeName: String(placeName || '').trim(),
    regionMode: regionMode || 'center',
    limit: finalLimit,
    unlimited,
    headful: Boolean(headful),
    boundary: boundary || null,
    centerLat: Number.isFinite(centerLat) ? centerLat : null,
    centerLng: Number.isFinite(centerLng) ? centerLng : null,
    radiusKm: Number.isFinite(radiusKm) ? radiusKm : null,
    gridZoom: Number.isFinite(gridZoom) ? gridZoom : 17,
    includeOutsidePoints: Boolean(includeOutsidePoints),
    state: 'queued',
    results: [],
    cancelled: false,
    browser: null
  };

  globalMap.instances.set(userId, job);

  const runConfig = {
    keyword,
    placeName: String(placeName || '').trim(),
    regionMode: regionMode || 'center',
    limit: unlimited ? 0 : parsedLimit,
    unlimited,
    headful: Boolean(headful),
    boundary: boundary || null,
    centerLat: Number.isFinite(centerLat) ? centerLat : null,
    centerLng: Number.isFinite(centerLng) ? centerLng : null,
    radiusKm: Number.isFinite(radiusKm) ? radiusKm : null,
    gridZoom: Number.isFinite(gridZoom) ? gridZoom : 17,
    includeOutsidePoints: Boolean(includeOutsidePoints),
    clearPrevious: clearPrevious !== false
  };

  await startTrackedJob({
    userId,
    featureKey: FEATURE_KEY,
    payload: runConfig,
    stop: async () => {
      job.cancelled = true;
      await appendLog(userId, 'Đang dừng tiến trình quét bản đồ...');
      await closeBrowserSafely(job);
    },
    initialSnapshot: {
      state: 'queued',
      keyword,
      runConfig,
      total: unlimited ? 0 : parsedLimit,
      count: 0,
      logs: ['Đã tạo job quét bản đồ.']
    }
  });

  if (clearPrevious) {
    await clearMapResults(userId);
  }

  setTimeout(() => {
    void runMapJob(job);
  }, 0);
};

const reconcileStaleMapJob = async (userId, snapshotOverride = null) => {
  const snapshot = snapshotOverride || (await getSnapshot(userId, FEATURE_KEY));
  const state = String(snapshot.state || 'idle').toLowerCase();
  if (!MAP_ACTIVE_STATES.has(state) || isMapWorkerLive(userId)) {
    return false;
  }

  const logs = Array.isArray(snapshot.logs) ? snapshot.logs.slice(-149) : [];
  logs.push('Tiến trình đã được giải phóng (worker không còn hoạt động).');

  await finishTrackedJob({
    userId,
    featureKey: FEATURE_KEY,
    state: 'CANCELLED',
    patch: {
      ...snapshot,
      state: 'cancelled',
      logs,
      gridProgress: null
    }
  });
  globalMap.instances.delete(userId);
  return true;
};

const stopMapRun = async (userId) => {
  const job = globalMap.instances.get(userId);
  if (job) {
    job.cancelled = true;
    await appendLog(userId, 'Đang dừng tiến trình quét bản đồ...');
    await closeBrowserSafely(job);
    return { ok: true, live: true, reconciled: false };
  }

  if (await stopActiveJob(userId)) {
    return { ok: true, live: true, reconciled: false };
  }

  const reconciled = await reconcileStaleMapJob(userId);
  return { ok: reconciled, live: false, reconciled };
};

const getMapStatus = async (userId) => {
  let snapshot = await getSnapshot(userId, FEATURE_KEY);
  const state = String(snapshot.state || 'idle').toLowerCase();
  if (MAP_ACTIVE_STATES.has(state) && !isMapWorkerLive(userId)) {
    await reconcileStaleMapJob(userId, snapshot);
    snapshot = await getSnapshot(userId, FEATURE_KEY);
  }
  const gridProgress = resolveGridProgressForStatus(userId, snapshot);
  return { ...snapshot, gridProgress: gridProgress || null };
};

export {
  FEATURE_KEY as MAP_FEATURE_KEY,
  listMapResults,
  clearMapResults,
  startMapRun,
  stopMapRun,
  getMapStatus
};
