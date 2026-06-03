import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import express from 'express';
import dotenv from 'dotenv';
import puppeteer from 'puppeteer-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';
import xlsx from 'xlsx';
import intersect from '@turf/intersect';
import union from '@turf/union';
import { polygon as turfPolygon, multiPolygon as turfMultiPolygon, featureCollection } from '@turf/helpers';
import * as topojson from 'topojson-client';
import * as twocaptcha from './twocaptcha.js';
import { supabase, SUPABASE_ENABLED } from './server/supabase.js';
import { createAuth } from './server/auth.js';
import { createRankRouter } from './server/rank/routes.js';
import { createGetUrlRouter } from './server/get-url/routes.js';
import {
  MAP_SELECTORS_CONFIG_PATH,
  getMapSelectors,
  getDefaultMapSelectors,
  saveMapSelectors,
  resetMapSelectors
} from './server/map-selector-config.js';

puppeteer.use(StealthPlugin());

const app = express();
app.use(express.json({ limit: '10mb' }));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const OUTPUT_DIR = path.join(ROOT_DIR, 'output');
const SESSION_COOKIE = 'ggm_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const APP_USER = process.env.APP_USER || 'admin';
const APP_PASS = process.env.APP_PASS || '123456';
const API_KEY = process.env.API_KEY || crypto.randomBytes(16).toString('hex');
const DEBUG_MODE = (() => {
  const raw = String(process.env.DEBUG_MODE || '').trim().toLowerCase();
  if (!raw) return true;
  return !['0', 'false', 'no', 'off'].includes(raw);
})();
const MAP_CRAWL_PARALLEL_TABS = Math.min(
  4,
  Math.max(1, Number.parseInt(process.env.MAP_CRAWL_PARALLEL_TABS || '2', 10) || 2)
);
const MAP_PAGE_TIMEOUT_MS = Number.parseInt(process.env.MAP_PAGE_TIMEOUT_MS || '45000', 10) || 45000;
const MAP_NAV_SETTLE_MS = Number.parseInt(process.env.MAP_NAV_SETTLE_MS || '900', 10) || 900;
const MAP_PANEL_SETTLE_MS = Number.parseInt(process.env.MAP_PANEL_SETTLE_MS || '450', 10) || 450;
const MAP_SCROLL_WAIT_MS = Number.parseInt(process.env.MAP_SCROLL_WAIT_MS || '180', 10) || 180;

if (!process.env.API_KEY) {
  console.log(`API key (tu dong tao): ${API_KEY}`);
}
if (!process.env.APP_USER || !process.env.APP_PASS) {
  console.log(`Dang dung tai khoan mac dinh: ${APP_USER} / ${APP_PASS}`);
}
if (!SUPABASE_ENABLED) {
  console.log('Supabase chua duoc cau hinh. Cac tinh nang luu data/thu hang tu khoa se bi khoa.');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAP_BLOCKED_RESOURCE_TYPES = new Set(['font', 'media']);
const MAP_BLOCKED_URL_PARTS = ['doubleclick.net', 'googlesyndication.com', 'googleadservices.com', '/gen_204'];
const joinSelectors = (selectors) => (Array.isArray(selectors) ? selectors.filter(Boolean).join(', ') : '');

const configureMapPageForSpeed = async (
  page,
  { blockAssets = false, blockedResourceTypes = MAP_BLOCKED_RESOURCE_TYPES } = {}
) => {
  if (!page || page.__mapSpeedConfigured) return;
  page.__mapSpeedConfigured = true;
  page.setDefaultTimeout(MAP_PAGE_TIMEOUT_MS);
  page.setDefaultNavigationTimeout(MAP_PAGE_TIMEOUT_MS);
  if (!blockAssets) return;
  try {
    await page.setRequestInterception(true);
  } catch (_) {
    return;
  }
  page.on('request', (req) => {
    try {
      if (typeof req.isInterceptResolutionHandled === 'function' && req.isInterceptResolutionHandled()) return;
      const type = req.resourceType();
      const url = req.url().toLowerCase();
      if (blockedResourceTypes.has(type) || MAP_BLOCKED_URL_PARTS.some((part) => url.includes(part))) {
        req.abort();
      } else {
        req.continue();
      }
    } catch (_) {
      try { req.continue(); } catch (_) {}
    }
  });
};

/**
 * Phát hiện và giải CAPTCHA trên trang
 * @param {import('puppeteer').Page} page - Puppeteer page object
 * @param {string} captchaApiKey - API key của 2captcha
 * @returns {Promise<boolean>} true nếu đã giải CAPTCHA thành công
 */
const detectAndSolveCaptcha = async (page, captchaApiKey) => {
  if (!captchaApiKey) return false;

  try {
    // Kiểm tra reCAPTCHA v2
    const recaptchaV2 = await page.evaluate(() => {
      const iframes = Array.from(document.querySelectorAll('iframe'));
      for (const iframe of iframes) {
        const src = iframe.getAttribute('src') || '';
        if (src.includes('recaptcha') && src.includes('anchor')) {
          return { found: true, siteKey: iframe.getAttribute('data-sitekey') || null };
        }
      }
      const recaptchaDiv = document.querySelector('div[data-sitekey]');
      if (recaptchaDiv) {
        return { found: true, siteKey: recaptchaDiv.getAttribute('data-sitekey') };
      }
      const scripts = Array.from(document.querySelectorAll('script'));
      for (const script of scripts) {
        const content = script.textContent || '';
        const siteKeyMatch = content.match(/sitekey['"]?\s*[:=]\s*['"]([^'"]+)['"]/i);
        if (siteKeyMatch) {
          return { found: true, siteKey: siteKeyMatch[1] };
        }
      }
      return { found: false };
    });

    if (recaptchaV2.found && recaptchaV2.siteKey) {
      broadcast('log', { message: 'Phat hien reCAPTCHA v2, dang giai...' });
      const token = await twocaptcha.solveRecaptchaV2(captchaApiKey, recaptchaV2.siteKey, page.url());
      await page.evaluate((t) => {
        const textarea = document.querySelector('textarea[name="g-recaptcha-response"]');
        if (textarea) {
          textarea.value = t;
          textarea.innerText = t;
          textarea.dispatchEvent(new Event('input', { bubbles: true }));
          textarea.dispatchEvent(new Event('change', { bubbles: true }));
        }
        const callbacks = document.querySelectorAll('[data-callback]');
        callbacks.forEach((el) => {
          const cbName = el.getAttribute('data-callback');
          if (window[cbName] && typeof window[cbName] === 'function') {
            window[cbName](t);
          }
        });
      }, token);
      broadcast('log', { message: 'Da giai reCAPTCHA v2 thanh cong!' });
      await sleep(2000);
      return true;
    }

    // Kiểm tra reCAPTCHA v3
    const recaptchaV3 = await page.evaluate(() => {
      const scripts = Array.from(document.querySelectorAll('script'));
      for (const script of scripts) {
        const src = script.getAttribute('src') || '';
        if (src.includes('recaptcha') && src.includes('render')) {
          const siteKeyMatch = src.match(/render\/([^/?]+)/);
          if (siteKeyMatch) {
            return { found: true, siteKey: siteKeyMatch[1] };
          }
        }
      }
      return { found: false };
    });

    if (recaptchaV3.found && recaptchaV3.siteKey) {
      broadcast('log', { message: 'Phat hien reCAPTCHA v3, dang giai...' });
      const token = await twocaptcha.solveRecaptchaV3(captchaApiKey, recaptchaV3.siteKey, page.url());
      await page.evaluate((t) => {
        window.grecaptcha = window.grecaptcha || {};
        window.grecaptcha.execute = () => Promise.resolve(t);
        const callbacks = document.querySelectorAll('[data-callback]');
        callbacks.forEach((el) => {
          const cbName = el.getAttribute('data-callback');
          if (window[cbName] && typeof window[cbName] === 'function') {
            window[cbName](t);
          }
        });
      }, token);
      broadcast('log', { message: 'Da giai reCAPTCHA v3 thanh cong!' });
      await sleep(2000);
      return true;
    }

    return false;
  } catch (err) {
    broadcast('log', { message: `Loi khi giai CAPTCHA: ${err.message}` });
    return false;
  }
};

const nowStamp = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
};

const extractLatLng = (url) => {
  if (!url) return { lat: '', lng: '' };
  const at = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (at) return { lat: at[1], lng: at[2] };
  const d = url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (d) return { lat: d[1], lng: d[2] };
  return { lat: '', lng: '' };
};

/** Khoảng cách giữa 2 điểm (km) - công thức Haversine */
const haversineDistanceKm = (lat1, lng1, lat2, lng2) => {
  const R = 6371; // bán kính Trái Đất (km)
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

/** Kiểm tra địa điểm có trong bán kính không */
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

/** Kích thước 1 tile ở zoom 18 (độ) dùng cho lưới ô quét. */
const TILE_DEG_ZOOM_GRID = 360 / Math.pow(2, 18);

/** Lấy bbox [minLng, minLat, maxLng, maxLat] từ boundary GeoJSON. */
function getBoundaryBbox(boundary) {
  if (!boundary?.coordinates) return null;
  let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
  const scan = (coords) => {
    if (Array.isArray(coords[0]) && typeof coords[0][0] === 'number') {
      coords.forEach((c) => { minLng = Math.min(minLng, c[0]); maxLng = Math.max(maxLng, c[0]); minLat = Math.min(minLat, c[1]); maxLat = Math.max(maxLat, c[1]); });
    } else if (Array.isArray(coords[0])) {
      coords.forEach(scan);
    }
  };
  if (boundary.type === 'Polygon') scan(boundary.coordinates[0]);
  else if (boundary.type === 'MultiPolygon') boundary.coordinates.forEach((p) => scan(p[0]));
  if (!Number.isFinite(minLng)) return null;
  return { minLng, minLat, maxLng, maxLat };
}

/**
 * Chia vùng boundary thành các ô hình chữ nhật theo kích thước tile zoom (mac dinh: 18).
 * Chỉ giữ ô giao với boundary. Mỗi ô trả về { centerLat, centerLng, radiusKm } để quét.
 * Thứ tự trả về: từ trên xuống dưới (Bắc -> Nam), trong mỗi hàng từ trái qua phải (Tây -> Đông).
 */
function boundaryToTiledCells(boundary, zoom = 18) {
  if (!boundary?.coordinates || (boundary.type !== 'Polygon' && boundary.type !== 'MultiPolygon')) return [];
  const bbox = getBoundaryBbox(boundary);
  if (!bbox) return [];
  const z = Number.isFinite(zoom) ? zoom : 18;
  const tileDeg = z === 18 ? TILE_DEG_ZOOM_GRID : 360 / Math.pow(2, z);
  const { minLng, minLat, maxLng, maxLat } = bbox;
  const boundaryFeature =
    boundary.type === 'Polygon'
      ? turfPolygon(boundary.coordinates)
      : turfMultiPolygon(boundary.coordinates);
  const cells = [];
  for (let i = Math.floor(minLng / tileDeg) * tileDeg; i < maxLng; i += tileDeg) {
    for (let j = Math.floor(minLat / tileDeg) * tileDeg; j < maxLat; j += tileDeg) {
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
        if (inter && inter.geometry) {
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
  // Sắp xếp: hàng trên (lat lớn hơn) trước, trong hàng sort theo lng tăng dần (trái sang phải)
  cells.sort((a, b) => {
    if (Math.abs(a.centerLat - b.centerLat) > 1e-9) return b.centerLat - a.centerLat;
    return a.centerLng - b.centerLng;
  });
  return cells;
}

/**
 * Chia hình tròn (centerLat, centerLng, radiusKm) thành các ô chữ nhật zoom (mặc định: 18).
 * Thực chất: biến hình tròn thành 1 Polygon (turf.circle) rồi tái sử dụng boundaryToTiledCells,
 * nên tâm ô và thứ tự quét giống hệt chế độ vẽ theo boundary.
 */
function circleToTiledCells(centerLat, centerLng, radiusKm, zoom = 18) {
  if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng) || !Number.isFinite(radiusKm) || radiusKm <= 0) {
    return [];
  }
  // Tạo polygon hình tròn khoảng 64 đỉnh cho mượt.
  const circleGeom = turf.circle([centerLng, centerLat], radiusKm, { units: 'kilometers', steps: 64 }).geometry;
  // boundaryToTiledCells nhận geometry, nên dùng trực tiếp geometry này.
  const baseCells = boundaryToTiledCells(circleGeom, zoom);
  // Vì boundaryToTiledCells đã thêm min/max, chỉ cần trả về.
  return baseCells;
}

/** Lấy center và radius (km) từ boundary GeoJSON để dùng cho search URL (1 ô tổng). */
function boundaryToCenterAndRadius(boundary) {
  const bbox = getBoundaryBbox(boundary);
  if (!bbox) return null;
  const { minLng, minLat, maxLng, maxLat } = bbox;
  const centerLat = (minLat + maxLat) / 2;
  const centerLng = (minLng + maxLng) / 2;
  const radiusKm = Math.ceil(haversineDistanceKm(centerLat, centerLng, minLat, minLng) * 1.2);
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

const getText = async (page, selectors) => {
  return page.evaluate((selectorsToCheck) => {
    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    for (const sel of selectorsToCheck) {
      const nodes = Array.from(document.querySelectorAll(sel));
      for (const node of nodes) {
        const text = node.textContent?.trim() || '';
        if (isVisible(node) && text) return text;
      }
    }
    return '';
  }, selectors);
};

const stripUrlParams = (url) => {
  if (!url) return '';
  return String(url).split('#')[0].split('?')[0];
};

/** Trích place_id từ URL Google Maps (nếu có). */
function extractPlaceIdFromMapUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    const qp = u.searchParams.get('query_place_id');
    if (qp) return qp;
  } catch (_) {
    // ignore parse error, se thu bang regex ben duoi
  }
  try {
    const m1 = url.match(/!1s([^!]+)!2e[0-9]/);
    if (m1 && m1[1]) return decodeURIComponent(m1[1]);
    const m2 = url.match(/!3m1!4b1!4m5!3m4!1s([^!]+)!/);
    if (m2 && m2[1]) return decodeURIComponent(m2[1]);
  } catch (_) {
    // ignore
  }
  return null;
}

/** Chuẩn hoá link Google Maps: nếu có place_id thì thêm query_place_id vào URL. */
function normalizePlaceUrl(url) {
  const cleanUrl = stripUrlParams(url);
  const placeId = extractPlaceIdFromMapUrl(url);
  if (!placeId) {
    return { url: cleanUrl || url, placeId: null, cleanUrl };
  }
  try {
    const u = new URL(url, 'https://www.google.com');
    const base = new URL('https://www.google.com/maps/search/');
    base.searchParams.set('api', '1');
    base.searchParams.set('query_place_id', placeId);
    return { url: base.toString(), placeId, cleanUrl };
  } catch (_) {
    // fallback: them query_place_id truc tiep vao URL goc
    const sep = String(url || '').includes('?') ? '&' : '?';
    return { url: `${url}${sep}query_place_id=${encodeURIComponent(placeId)}`, placeId, cleanUrl };
  }
}

/** Trích xuất thông tin place từ DOM (dùng chung cho trang place và panel overlay) */
const extractPlaceInfoFromDOM = async (page) => {
  const selectorConfig = getMapSelectors();

  const name = await getText(page, selectorConfig.placeTitle);

  const category = await getText(page, selectorConfig.placeCategory);

  const rating = await getText(page, selectorConfig.placeRating);

  const reviewCount = await page.evaluate((cfg) => {
    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const selectAll = (selectors) => {
      const query = Array.isArray(selectors) ? selectors.filter(Boolean).join(', ') : '';
      return query ? Array.from(document.querySelectorAll(query)) : [];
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

    const extractFromText = (text) => {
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

    // 1) Nut bieu do review (mot so layout cu)
    for (const chartBtn of selectAll(cfg.reviewChartButtons)) {
      if (!isVisible(chartBtn)) continue;
      const fromChart = extractFromText(chartBtn.textContent || chartBtn.getAttribute('aria-label') || '');
      if (fromChart) return fromChart;
    }

    // 2) Khoi rating chinh (layout cu / moi)
    for (const ratingBlock of selectAll(cfg.reviewBlocks)) {
      if (!isVisible(ratingBlock)) continue;
      const fromBlock = extractFromText(ratingBlock.textContent || '');
      if (fromBlock) return fromBlock;
    }

    // 3) Span role="img" aria-label="59 reviews" (layout moi)
    const spanImgs = selectAll(cfg.reviewBadge);
    for (const spanImg of spanImgs) {
      if (!isVisible(spanImg)) continue;
      const fromImg = extractFromText(spanImg.getAttribute('aria-label') || spanImg.textContent || '');
      if (fromImg) return fromImg;
    }

    // 4) Phuong an du phong: bat so tu aria-label tong quat
    const ariaEls = selectAll(cfg.reviewAria);
    for (const el of ariaEls) {
      if (!isVisible(el)) continue;
      const fromAria = extractFromText(el?.getAttribute('aria-label') || '');
      if (fromAria) return fromAria;
    }

    // 5) Nut/label review trong panel (layout moi)
    const reviewBtns = selectAll(cfg.reviewButtons);
    for (const reviewBtn of reviewBtns) {
      if (!isVisible(reviewBtn)) continue;
      const fromBtn = extractFromText(reviewBtn.textContent || reviewBtn.getAttribute('aria-label') || '');
      if (fromBtn) return fromBtn;
    }

    // 6) Tim trong cac element gan rating
    const nearRating = selectAll(cfg.reviewNearRating);
    for (const el of nearRating) {
      if (!isVisible(el)) continue;
      const fromEl = extractFromText(el.textContent || el.getAttribute('aria-label') || '');
      if (fromEl) return fromEl;
    }

    return '';
  }, selectorConfig);

  const info = await page.evaluate((cfg) => {
    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const firstVisible = (selectors) => {
      const query = Array.isArray(selectors) ? selectors.filter(Boolean).join(', ') : '';
      return query ? Array.from(document.querySelectorAll(query)).find((el) => isVisible(el)) || null : null;
    };

    const byDataId = (id) => {
      const el = firstVisible([`[data-item-id="${id}"]`]);
      if (!el) return '';
      return (el.textContent || '').trim();
    };

    const websiteEl = firstVisible(cfg.websiteLinks);
    const website = websiteEl?.getAttribute('href') || (websiteEl?.textContent || '').trim();

    const normalizePhone = (value) => {
      if (!value) return '';
      return value.replace(/^tel:/i, '').trim();
    };

    let phone = '';
    const telLink = firstVisible(cfg.phoneLinks);
    if (telLink?.getAttribute('href')) {
      phone = normalizePhone(telLink.getAttribute('href'));
    }

    if (!phone) {
      for (const sel of cfg.phoneButtons || []) {
        const el = firstVisible([sel]);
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
      const addrBtn = firstVisible(cfg.addressButtons);
      address = (addrBtn?.getAttribute('aria-label') || addrBtn?.getAttribute('data-tooltip') || '').replace(/^(Sao chép địa chỉ|Copy address)[:\s]*/i, '').trim();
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
      address = address.substring(1);
      address = address.replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\p{P}\p{S}]+/gu, '').replace(/\bNg\./g, 'Ngõ').replace(/\bP\./g, 'Phố').replace(/\bĐ\./g, 'Đường').trim();
    }

    return { address, phone, website, plusCode, openingHours };
  }, selectorConfig);

  return { name, category, rating, reviewCount, info };
};

/** Trích xuất từ trang place đầy đủ (URL thay đổi) */
const extractPlaceDetails = async (page) => {
  await page.waitForSelector('h1', { timeout: 60000 });
  const { name, category, rating, reviewCount, info } = await extractPlaceInfoFromDOM(page);
  const rawUrl = page.url();
  const norm = normalizePlaceUrl(rawUrl);
  const mapUrl = norm.url;
  const { lat, lng } = extractLatLng(mapUrl);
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
    lat,
    lng,
    map_url: mapUrl,
    place_id: norm.placeId || null
  };
};

/** Trích xuất từ panel overlay (click item trong danh sách, không chuyển trang) */
const extractFromPanel = async (page, placeUrl) => {
  const panelSelectors = getMapSelectors().panelReady;
  await Promise.race(
    panelSelectors.map((sel) => page.waitForSelector(sel, { timeout: 8000 }))
  ).catch(() => {});
  // Panel thường hiển thị khá nhanh, chỉ cần chờ ngắn.
  await sleep(MAP_PANEL_SETTLE_MS);
  const { name, category, rating, reviewCount, info } = await extractPlaceInfoFromDOM(page);
  const norm = normalizePlaceUrl(placeUrl);
  const normUrl = norm.url;
  const { lat, lng } = extractLatLng(normUrl);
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
    lat,
    lng,
    map_url: normUrl,
    place_id: norm.placeId || null
  };
};

const waitForMapSurface = async (page, timeoutMs = Math.max(2200, MAP_NAV_SETTLE_MS * 4)) => {
  const selectors = getMapSelectors().mapSurface;
  await Promise.race(
    selectors.map((sel) => page.waitForSelector(sel, { timeout: timeoutMs }))
  ).catch(() => {});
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
        for (const sel of selectors) {
          const nodes = Array.from(document.querySelectorAll(sel));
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
  await page.waitForFunction((prev, cfg) => {
    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const pick = (selectors) => {
      for (const sel of selectors) {
        const nodes = Array.from(document.querySelectorAll(sel));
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
  }, { timeout: Math.max(2200, MAP_PANEL_SETTLE_MS * 4) }, previousSignature, getMapSelectors()).catch(() => {});
  await sleep(Math.min(120, MAP_PANEL_SETTLE_MS));
};

/**
 * Kiểm tra đã tới cuối danh sách (Google hiện "You've reached the end of the list" / "Bạn đã xem hết...")
 */
const hasReachedEndOfList = async (page) => {
  return await page.evaluate(() => {
    const text = document.body.innerText || '';
    const lower = text.toLowerCase();
    if (lower.includes("you've reached the end of the list")) return true;
    if (lower.includes('end of the list')) return true;
    if (lower.includes('đã xem hết danh sách') || lower.includes('xem hết danh sách')) return true;
    if (lower.includes('reached the end')) return true;
    return false;
  });
};

const normalizeFeedHref = (href) => stripUrlParams(href);

/**
 * Lấy danh sách link từ feed hiện tại (chưa scroll)
 */
const getLinksFromFeed = async (page) => {
  const selectors = getMapSelectors().feedItemLinks;
  const query = joinSelectors(selectors);
  if (!query) return [];
  const links = await page.$$eval(query, (els) => els.map((e) => e.href));
  return links.map((l) => normalizeFeedHref(l));
};

/**
 * Click vào item trong feed theo href (mở panel chi tiết)
 */
const clickFeedItemByHref = async (page, href) => {
  const selectors = getMapSelectors().feedItemLinks;
  const query = joinSelectors(selectors);
  if (!query) throw new Error('Chua cau hinh selector link feed');

  const linkHandles = await page.$$(query);
  try {
    for (const handle of linkHandles) {
      const normalized = await handle.evaluate((node) => String(node?.href || '').split('#')[0].split('?')[0]);
      if (normalized === href) {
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
        await sleep(200);
        await clickableElement.click({ delay: 60 });
        await clickableHandle?.dispose?.().catch(() => {});
        return;
      }
    }
    throw new Error('Khong tim thay item trong feed');
  } finally {
    await Promise.all(linkHandles.map((handle) => handle.dispose().catch(() => {}))).catch(() => {});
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

    const title = firstVisibleText(cfg.feedCardTitle, card);
    const rating = firstVisibleText(cfg.feedCardRatingValue, card);
    const metaRows = queryAll(cfg.feedCardMetaRows, card).filter((node) => isVisible(node));

    let category = '';
    let address = '';
    let openingHours = '';

    for (const row of metaRows) {
      const line = linesFromRow(row).join(' · ');
      if (!line) continue;
      if (!category) {
        const parts = line.split('·').map((part) => part.trim()).filter(Boolean);
        if (parts.length >= 2) {
          category = parts[0];
          address = parts[parts.length - 1];
          continue;
        }
      }
      if (!openingHours && /(open|close|closes|opening|đóng cửa|mở cửa)/i.test(line)) {
        openingHours = line;
      }
    }

    return { title, rating, category, address, openingHours };
  }, normalizedTarget, selectorConfig);

  if (!cardData?.title) return null;

  const norm = normalizePlaceUrl(placeUrl);
  const normUrl = norm.url;
  const { lat, lng } = extractLatLng(normUrl);
  return {
    name: cardData.title,
    category: cardData.category,
    rating: cardData.rating,
    review_count: '',
    address: cardData.address,
    phone: '',
    website: '',
    plus_code: '',
    opening_hours: cardData.openingHours,
    lat,
    lng,
    map_url: normUrl,
    place_id: norm.placeId || null
  };
};

/**
 * Cuộn feed để tải thêm địa điểm
 * Google Maps: feed nằm trong scrollable pane. Thử nhiều cách: scroll feed, scroll pane cha, Page Down
 */
const scrollFeed = async (page, waitMs = MAP_SCROLL_WAIT_MS, boost = false) => {
  await page.evaluate((repeat) => {
    const feed = document.querySelector('div[role="feed"]');
    if (feed) {
      const parent = feed.closest('[style*="overflow"]') || feed.parentElement;
      for (let i = 0; i < repeat; i++) {
        feed.scrollBy(0, feed.scrollHeight);
        if (parent && parent.scrollHeight > parent.clientHeight) {
          parent.scrollTop = parent.scrollHeight;
        }
      }
    }
  }, boost ? 3 : 1);
  await sleep(60);
  try {
    const feed = await page.$('div[role="feed"]');
    if (feed) {
      await feed.focus();
      const times = boost ? 3 : 1;
      for (let i = 0; i < times; i++) {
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

/**
 * Quét feed theo từng lô nhỏ:
 * - Chỉ cuộn đến khi gom đủ một lô địa điểm cần xử lý.
 * - Trích xuất xong lô hiện tại mới cuộn tiếp nếu còn thiếu kết quả.
 * Cách này nhanh hơn đáng kể so với cuộn toàn bộ feed rồi mới bắt đầu click từng item.
 */
const collectAndExtractStreaming = async (page, job, searchUrl, onProgress, isCancelled) => {
  const visitedLinks = new Set();
  const queuedLinks = new Set();
  const hasBoundary = job.boundary && job.boundary.coordinates;
  const hasRadiusFilter =
    !hasBoundary &&
    Number.isFinite(job.centerLat) &&
    Number.isFinite(job.centerLng) &&
    Number.isFinite(job.radiusKm) &&
    job.radiusKm > 0;

  broadcast('log', {
    message: hasBoundary
      ? '1 tab: Cuộn feed theo lô + trích xuất (lọc theo biên giới vùng)...'
      : hasRadiusFilter
        ? `1 tab: Cuộn feed theo lô + trích xuất (lọc theo bán kính ${job.radiusKm}km)...`
        : '1 tab: Cuộn feed theo lô + trích xuất...'
  });

  let lastCount = 0;
  let lastIncreaseAt = Date.now();
  let lastReportedCount = -1;
  const FEED_IDLE_LIMIT_MS = 5000;
  let feedExhausted = false;

  const collectCandidateBatch = async () => {
    const batch = [];
    let skippedByLink = 0;
    let idleReached = false;
    const targetSize = getFeedBatchTarget(job);

    for (;;) {
      if (isCancelled() || job.cancelled || job.results.length >= job.limit) {
        return { batch, feedExhausted: true };
      }

      const links = await getLinksFromFeed(page);
      const count = links.length;
      const now = Date.now();

      if (count > lastCount) {
        lastCount = count;
        lastIncreaseAt = now;
      }

      if (count !== lastReportedCount) {
        lastReportedCount = count;
        broadcast('log', { message: `Đang cuộn danh sách... hiện có ${count} địa điểm trong feed.` });
      }

      for (const link of links) {
        if (targetSize > 0 && batch.length >= targetSize) break;
        if (visitedLinks.has(link) || queuedLinks.has(link)) continue;
        const norm = normalizePlaceUrl(link);
        const key = norm.placeId ? `pid:${norm.placeId}` : `url:${norm.cleanUrl || norm.url}`;
        if (job.seenPlaceKeys && job.seenPlaceKeys.has(key)) {
          skippedByLink++;
          continue;
        }
        if (job.seenPlaceKeys) job.seenPlaceKeys.add(key);
        queuedLinks.add(link);
        batch.push({ href: link, key });
      }

      if (skippedByLink > 0 && job.skippedDuplicates !== undefined) {
        job.skippedDuplicates += skippedByLink;
        broadcast('log', { message: `Đã lọc bỏ ${skippedByLink} địa điểm trùng ngay từ feed.` });
        skippedByLink = 0;
      }

      const atEnd = await hasReachedEndOfList(page);
      if (atEnd) {
        broadcast('log', { message: 'Google Maps báo đã tới cuối danh sách feed.' });
        return { batch, feedExhausted: true };
      }

      if (targetSize > 0 && batch.length >= targetSize) {
        broadcast('log', { message: `Đã gom ${batch.length} địa điểm từ feed, chuyển sang trích xuất để tăng tốc.` });
        return { batch, feedExhausted: false };
      }

      if (now - lastIncreaseAt >= FEED_IDLE_LIMIT_MS) {
        idleReached = true;
        break;
      }

      await scrollFeed(page, MAP_SCROLL_WAIT_MS, true);
    }

    if (idleReached) {
      broadcast('log', {
        message: `Không có địa điểm mới trong ${Math.round(FEED_IDLE_LIMIT_MS / 1000)} giây, dùng danh sách hiện có để trích xuất tiếp.`
      });
    }
    return { batch, feedExhausted: idleReached && batch.length === 0 };
  };

  const totalLabel = job.unlimited ? '∞' : job.limit;

  while (!job.cancelled && !isCancelled() && job.results.length < job.limit) {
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
      if (job.cancelled || isCancelled() || job.results.length >= job.limit) break;

      queuedLinks.delete(link);
      if (visitedLinks.has(link)) continue;
      visitedLinks.add(link);

      try {
        const previousSignature = await getPanelSignature(page);
        await clickFeedItemByHref(page, link);
        await waitForPanelContentChange(page, previousSignature);

        if (job.captchaApiKey) {
          await detectAndSolveCaptcha(page, job.captchaApiKey);
        }

        let detail;
        try {
          detail = await extractFromPanel(page, link);
          if (!detail?.name) {
            await sleep(Math.max(220, MAP_PANEL_SETTLE_MS));
            detail = await extractFromPanel(page, link);
          }
          if (!detail?.name) throw new Error('Panel chưa tải xong');
        } catch (panelErr) {
          const feedCardDetail = await extractFromFeedCard(page, link).catch(() => null);
          if (feedCardDetail?.name) {
            broadcast('log', { message: '  -> Panel không ổn định, dùng dữ liệu từ thẻ danh sách để tránh reload.' });
            detail = feedCardDetail;
          } else {
            broadcast('log', { message: '  -> Panel lỗi, chuyển sang trang chi tiết để lấy dữ liệu.' });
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
        if (job.seenKeys && job.seenKeys.has(key)) {
          if (job.skippedDuplicates !== undefined) job.skippedDuplicates++;
          broadcast('log', { message: '  -> Trùng giữa các ô, bỏ qua để không hiển thị lặp.' });
          continue;
        }
        if (job.seenKeys) job.seenKeys.add(key);

        const displayTotal = job.unlimited ? 0 : job.limit;

        if (!inside) {
          broadcast('log', {
            message: hasBoundary
              ? '  -> Ngoài biên giới vùng, chỉ hiển thị trên bản đồ.'
              : `  -> Ngoài bán kính ${job.radiusKm}km, chỉ hiển thị trên bản đồ.`
          });
          broadcast('item', {
            index: null,
            total: displayTotal,
            data: { ...detail, inside: false }
          });
        } else {
          job.results.push(detail);
          broadcast('log', {
            message: `[${job.results.length}/${totalLabel}] Đã trích xuất địa điểm trong vùng.`
          });
          broadcast('item', {
            index: job.results.length,
            total: displayTotal,
            data: { ...detail, inside: true }
          });
          broadcast('status', { state: job.state, total: displayTotal, count: job.results.length });
          if (onProgress) onProgress(job.results.length);
        }
      } catch (err) {
        visitedLinks.delete(link);
        if (job.seenPlaceKeys && item?.key) job.seenPlaceKeys.delete(item.key);
        broadcast('log', { message: `Không thể lấy địa điểm: ${err.message}` });
        if (String(err?.message || '').includes('item trong feed')) {
          refreshFeedAfterBatchItem = true;
        }
      }

      if (refreshFeedAfterBatchItem) {
        for (let restIndex = batchIndex + 1; restIndex < batch.length; restIndex += 1) {
          queuedLinks.delete(batch[restIndex].href);
        }
        broadcast('log', { message: 'Đã làm mới ngữ cảnh feed, sẽ quét lại danh sách đang hiển thị thay vì dùng batch cũ.' });
        break;
      }
    }

    if (feedExhausted) break;
    if (refreshFeedAfterBatchItem) continue;
  }

  if (job.results.length < job.limit) {
    const totalLabelEnd = job.unlimited ? '∞' : job.limit;
    const regionLabel = hasBoundary ? 'biên giới vùng' : 'bán kính';
    broadcast('log', {
      message: `Chỉ lấy được ${job.results.length}/${totalLabelEnd} địa điểm trong ${regionLabel}. Có thể khu vực không đủ kết quả.`
    });
  }
};

let currentJob = null;
const clients = new Set();

const broadcast = (event, payload) => {
  if (!DEBUG_MODE && event === 'log') return;
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    res.write(data);
  }
};

const closeBrowserSafely = async (job) => {
  try {
    if (job?.browser) await job.browser.close();
  } catch (err) {
    // ignore close errors
  }
};

const { requireAuth, loginHandler, logoutHandler } = createAuth({
  appUser: APP_USER,
  appPass: APP_PASS,
  apiKey: API_KEY,
  sessionCookie: SESSION_COOKIE,
  sessionTtlMs: SESSION_TTL_MS,
  supabase
});

/** Xóa tất cả file xlsx/csv cũ trong output */
const clearOutputFiles = async () => {
  try {
    const files = await fs.readdir(OUTPUT_DIR);
    for (const f of files) {
      if (f.endsWith('.xlsx') || f.endsWith('.csv')) {
        await fs.unlink(path.join(OUTPUT_DIR, f)).catch(() => {});
      }
    }
  } catch {
    // ignore
  }
};

const runJob = async (job) => {
  try {
    await fs.mkdir(OUTPUT_DIR, { recursive: true });

    await clearOutputFiles();
    broadcast('log', { message: 'Da xoa file ket qua lan truoc.' });

    job.state = 'running';
    broadcast('status', {
      state: job.state,
      keyword: job.keyword,
      total: job.unlimited ? 0 : job.limit,
      count: 0
    });
    broadcast('log', { message: 'Dang khoi dong trinh duyet...' });

    job.browser = await puppeteer.launch({
      headless: job.headful ? false : 'new',
      defaultViewport: { width: 1280, height: 800 }
    });

    // Puppeteer thường mở sẵn 1 tab about:blank ban đầu. Đóng nó đi để tránh tab trống bị giữ lại.
    try {
      const initialPages = await job.browser.pages();
      for (const p of initialPages) {
        const url = p.url();
        if (!url || url === 'about:blank') {
          try {
            await p.close();
          } catch (_) {}
        }
      }
    } catch (_) {}

    const hasBoundary = job.boundary && job.boundary.coordinates;
    const defaultRadiusKm = Number.isFinite(job.radiusKm) && job.radiusKm > 0 ? job.radiusKm : 10;
    const gridZoom = Number.isFinite(job.gridZoom) ? job.gridZoom : 18;
    let cells;
    if (hasBoundary) {
      cells = boundaryToTiledCells(job.boundary, gridZoom);
    } else if (Number.isFinite(job.centerLat) && Number.isFinite(job.centerLng) && Number.isFinite(job.radiusKm) && job.radiusKm > 0) {
      // Chế độ hình tròn: chia thành nhiều ô chữ nhật theo gridZoom, quét từ trên xuống dưới, trái sang phải.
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
    // Khi mở trình duyệt để quan sát trực tiếp, giữ 1 tab để tránh nhiều cửa sổ nhảy qua lại.
    const requestedParallel = Math.min(job.parallelTabs || MAP_CRAWL_PARALLEL_TABS, 4);
    const maxParallel = job.headful ? 1 : requestedParallel;
    const onProgress = (count) => broadcast('status', { state: job.state, total: job.unlimited ? 0 : job.limit, count });
    const isCancelled = () => job.cancelled;

    if (job.headful && requestedParallel > 1) {
      broadcast('log', { message: 'Đang ở chế độ mở trình duyệt, tạm dùng 1 tab để tránh nhảy tab và reload gây khó theo dõi.' });
    }

    if (hasBoundary) {
      if (cells.length === 0) {
        broadcast('log', { message: 'Khong co o nao trong bien gioi. Kiem tra lai vung tim kiem.' });
      } else {
        broadcast('log', {
          message: `Vung chia ${cells.length} o (zoom ${gridZoom}). Dang quet voi toi da ${maxParallel} tab song song.`
        });
      }
    } else if (Number.isFinite(job.centerLat) && Number.isFinite(job.centerLng) && Number.isFinite(job.radiusKm) && job.radiusKm > 0) {
      broadcast('log', {
        message: `Hinh tron tam (${job.centerLat.toFixed(5)}, ${job.centerLng.toFixed(5)}), R=${job.radiusKm}km duoc chia thanh ${cells.length} o (zoom ${gridZoom}). Dang quet voi toi da ${maxParallel} tab song song.`
      });
    } else {
      broadcast('log', { message: `Dang quet voi toi da ${maxParallel} tab song song.` });
    }

    // Gui thong tin grid o cho frontend ve ve len ban do (chi gui bbox va index).
    try {
      const gridPayload = cells.map((c, idx) => ({
        index: idx + 1,
        minLat: c.minLat,
        minLng: c.minLng,
        maxLat: c.maxLat,
        maxLng: c.maxLng
      }));
      broadcast('grid', { cells: gridPayload, zoom: gridZoom });
    } catch (_) {}

    const totalCells = cells.length;
    let nextCellIndex = 0;

    const runWorker = async (workerId) => {
      while (!job.cancelled && job.results.length < job.limit && nextCellIndex < totalCells) {
        const cellIndex = nextCellIndex++;
        const cell = cells[cellIndex];
        const searchUrl = buildSearchUrl(job.keyword, cell.centerLat, cell.centerLng, cell.radiusKm, null, job.gridZoom);

        let page;
        try {
          // Thong bao frontend biet tab nay bat dau quet o nao (de ve diem tam o).
          broadcast('cellstart', {
            workerId: workerId + 1,
            cellIndex: cellIndex + 1,
            centerLat: cell.centerLat,
            centerLng: cell.centerLng
          });

          page = await job.browser.newPage();
          await configureMapPageForSpeed(page);
          if (!job.page) job.page = page; // giữ tham chiếu 1 page đầu tiên

          broadcast('log', {
            message: `Tab ${workerId + 1}: đang quét ô ${cellIndex + 1}/${totalCells}...`
          });

          await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: MAP_PAGE_TIMEOUT_MS });
          await waitForMapSurface(page);

          if (job.captchaApiKey) {
            await detectAndSolveCaptcha(page, job.captchaApiKey);
          }

          const hasFeed = await page.$('div[role="feed"]');
          if (!hasFeed) {
            if (!job.cancelled && job.results.length < job.limit) {
              const detail = await extractPlaceDetails(page);
              if (detail?.name) {
                const norm = normalizePlaceUrl(detail.map_url || searchUrl);
                const placeKey = norm.placeId ? `pid:${norm.placeId}` : `url:${norm.cleanUrl || norm.url}`;
                if (job.seenPlaceKeys && job.seenPlaceKeys.has(placeKey)) {
                  if (job.skippedDuplicates !== undefined) job.skippedDuplicates++;
                  broadcast('log', { message: '  -> Trung (da co trong danh sach), bo qua.' });
                  continue;
                }
                if (job.seenPlaceKeys) job.seenPlaceKeys.add(placeKey);
                const key = `${Number(detail.lat).toFixed(5)}|${Number(detail.lng).toFixed(5)}|${(detail.name || '').slice(0, 80)}`;
                if (!job.seenKeys.has(key)) {
                  job.seenKeys.add(key);
                  job.results.push(detail);
                  broadcast('item', { index: job.results.length, total: job.unlimited ? 0 : job.limit, data: detail });
                  broadcast('status', { state: job.state, total: job.unlimited ? 0 : job.limit, count: job.results.length });
                } else if (job.skippedDuplicates !== undefined) job.skippedDuplicates++;
              }
            }
          } else {
            await collectAndExtractStreaming(page, job, searchUrl, onProgress, isCancelled);
          }
        } catch (err) {
          broadcast('log', { message: `Tab ${workerId + 1}: loi khi quet o ${cellIndex + 1}: ${err.message}` });
        } finally {
          if (page) {
            try {
              await page.close();
            } catch (_) {}
          }
        }
      }
    };

    const workerCount = Math.min(maxParallel, Math.max(1, totalCells));
    const workers = [];
    for (let i = 0; i < workerCount; i++) {
      workers.push(runWorker(i));
    }
    await Promise.all(workers);

    if (job.cancelled) {
      job.state = 'cancelled';
      broadcast('status', { state: job.state, total: job.unlimited ? 0 : job.limit, count: job.results.length });
      broadcast('done', { cancelled: true });
      return;
    }

    if (!job.results.length) {
      job.state = 'done';
      if (job.skippedDuplicates > 0) broadcast('log', { message: `Da bo qua ${job.skippedDuplicates} diem trung (trong va giua cac o).` });
      broadcast('done', { cancelled: false, empty: true });
      return;
    }

    if (job.skippedDuplicates > 0) broadcast('log', { message: `Da bo qua ${job.skippedDuplicates} diem trung (trong va giua cac o).` });
    const stamp = nowStamp();
    const xlsxPath = path.join(OUTPUT_DIR, `places-${stamp}.xlsx`);
    const csvPath = path.join(OUTPUT_DIR, `places-${stamp}.csv`);

    const worksheet = xlsx.utils.json_to_sheet(job.results);
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, worksheet, 'places');
    xlsx.writeFile(workbook, xlsxPath);

    const csv = xlsx.utils.sheet_to_csv(worksheet);
    await fs.writeFile(csvPath, csv, 'utf8');

    job.output = { xlsxPath, csvPath };
    job.state = 'done';

    broadcast('done', {
      cancelled: false,
      xlsx: path.basename(xlsxPath),
      csv: path.basename(csvPath)
    });
  } catch (err) {
    job.state = 'error';
    broadcast('joberror', { message: err?.message || 'Loi khong xac dinh.' });
  } finally {
    await closeBrowserSafely(job);
  }
};

app.use('/static', express.static(PUBLIC_DIR));

app.get('/login', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});

app.post('/api/login', loginHandler);
app.post('/api/logout', logoutHandler);

app.use(requireAuth);

app.get('/', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.get('/rank', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'rank.html'));
});

app.get('/get-url', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'get-url.html'));
});

app.get('/api/config', (req, res) => {
  res.json({
    debugMode: DEBUG_MODE,
    supabaseEnabled: SUPABASE_ENABLED,
    mapSelectorsConfigPath: MAP_SELECTORS_CONFIG_PATH
  });
});

app.get('/api/map-selectors', (req, res) => {
  res.json({
    selectors: getMapSelectors(),
    defaults: getDefaultMapSelectors(),
    configPath: MAP_SELECTORS_CONFIG_PATH
  });
});

app.post('/api/map-selectors', async (req, res) => {
  try {
    const incoming = req.body?.selectors && typeof req.body.selectors === 'object' ? req.body.selectors : req.body;
    const selectors = await saveMapSelectors(incoming || {});
    res.json({ ok: true, selectors, configPath: MAP_SELECTORS_CONFIG_PATH });
  } catch (err) {
    res.status(400).json({ error: err?.message || 'Không thể lưu cấu hình selector.' });
  }
});

app.post('/api/map-selectors/reset', async (req, res) => {
  try {
    const selectors = await resetMapSelectors();
    res.json({ ok: true, selectors, configPath: MAP_SELECTORS_CONFIG_PATH });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Không thể khôi phục cấu hình mặc định.' });
  }
});

app.use('/api/rank', createRankRouter({ puppeteer, supabase, broadcast }));
app.use('/api/get-url', createGetUrlRouter({ puppeteer, broadcast, sessionCookie: SESSION_COOKIE }));

app.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const snapshot = currentJob
    ? {
        state: currentJob.state,
        keyword: currentJob.keyword,
        total: currentJob.limit,
        count: currentJob.results.length
      }
    : { state: 'idle' };

  res.write(`event: status\ndata: ${JSON.stringify(snapshot)}\n\n`);
  clients.add(res);

  req.on('close', () => {
    clients.delete(res);
  });
});

app.post('/api/start', async (req, res) => {
  if (currentJob?.state === 'running') {
    return res.status(409).json({ error: 'Dang co tien trinh dang chay.' });
  }

  const keyword = String(req.body?.keyword || '').trim();
  const limitParam = Number.parseInt(req.body?.limit, 10);
  const unlimited = limitParam === 0;
  const limit = unlimited ? Number.MAX_SAFE_INTEGER : limitParam;
  const headful = DEBUG_MODE ? Boolean(req.body?.headful) : false;
  const captchaApiKey =
    String(req.body?.captchaApiKey || '').trim() ||
    String(process.env.TWOCAPTCHA_API_KEY || '').trim() ||
    null;
  const centerLat = Number.parseFloat(req.body?.centerLat);
  const centerLng = Number.parseFloat(req.body?.centerLng);
  const radiusKm = Number.parseFloat(req.body?.radiusKm);
  const parallelTabsRaw = Number.parseInt(req.body?.parallelTabs, 10);
  const parallelTabs = Number.isFinite(parallelTabsRaw) && parallelTabsRaw > 0
    ? Math.min(4, Math.max(1, parallelTabsRaw))
    : MAP_CRAWL_PARALLEL_TABS;
  const gridZoomRaw = Number.parseInt(req.body?.gridZoom, 10);
  const gridZoom = [15, 16, 17, 18].includes(gridZoomRaw) ? gridZoomRaw : 18;
  const boundary = req.body?.boundary && (req.body.boundary.type === 'Polygon' || req.body.boundary.type === 'MultiPolygon') && req.body.boundary.coordinates
    ? req.body.boundary
    : null;

  if (!keyword) {
    return res.status(400).json({ error: 'Du lieu nhap khong hop le.' });
  }
  if (!unlimited && (!Number.isFinite(limitParam) || limitParam <= 0)) {
    return res.status(400).json({ error: 'So luong phai la so duong hoac chon khong gioi han (0).' });
  }

  if (!boundary && (Number.isFinite(centerLat) && !Number.isFinite(centerLng)) || (!Number.isFinite(centerLat) && Number.isFinite(centerLng))) {
    return res.status(400).json({ error: 'Toa do tam khong hop le.' });
  }

  // Kiểm tra số dư 2captcha nếu có API key
  if (captchaApiKey) {
    try {
      const balance = await twocaptcha.getBalance(captchaApiKey);
      console.log(`2captcha balance: $${balance}`);
      if (balance <= 0) {
        return res.status(400).json({ error: 'Tai khoan 2captcha khong du so du. Vui long nap tien.' });
      }
    } catch (err) {
      return res.status(400).json({ error: `Loi khi kiem tra 2captcha: ${err.message}` });
    }
  }

  currentJob = {
    keyword,
    limit,
    unlimited,
    headful,
    captchaApiKey,
    boundary: boundary || null,
    centerLat: Number.isFinite(centerLat) ? centerLat : null,
    centerLng: Number.isFinite(centerLng) ? centerLng : null,
    radiusKm: Number.isFinite(radiusKm) ? radiusKm : null,
    gridZoom,
    parallelTabs,
    state: 'queued',
    results: [],
    output: null,
    cancelled: false,
    browser: null,
    page: null
  };

  res.json({ ok: true });
  runJob(currentJob);
});

app.post('/api/stop', async (req, res) => {
  if (!currentJob || currentJob.state !== 'running') {
    return res.status(409).json({ error: 'Khong co tien trinh dang chay.' });
  }

  currentJob.cancelled = true;
  broadcast('log', { message: 'Dang dung tien trinh...' });
  await closeBrowserSafely(currentJob);
  res.json({ ok: true });
});

app.get('/api/export', (req, res) => {
  if (!currentJob?.output) {
    return res.status(404).json({ error: 'Chua co file xuat.' });
  }

  const format = String(req.query.format || 'xlsx').toLowerCase();
  const filePath = format === 'csv' ? currentJob.output.csvPath : currentJob.output.xlsxPath;

  res.download(filePath, path.basename(filePath));
});

app.post('/api/export-table', (req, res) => {
  const rows = req.body?.rows;
  if (!Array.isArray(rows) || rows.length === 0) {
    return res.status(400).json({ error: 'Khong co du lieu de xuat.' });
  }

  const format = String(req.query.format || 'xlsx').toLowerCase();
  const stamp = nowStamp();
  const filename = `places-${stamp}.${format === 'csv' ? 'csv' : 'xlsx'}`;

  const worksheet = xlsx.utils.json_to_sheet(rows);
  const workbook = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(workbook, worksheet, 'places');

  if (format === 'csv') {
    const csv = xlsx.utils.sheet_to_csv(worksheet);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  }

  const buffer = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(buffer);
});

app.get('/api/places', (req, res) => {
  if (!currentJob) {
    return res.json({ state: 'idle', results: [] });
  }

  return res.json({
    state: currentJob.state,
    keyword: currentJob.keyword,
    total: currentJob.limit,
    count: currentJob.results.length,
    results: currentJob.results
  });
});

let mapSearchBrowser = null;

app.get('/api/google-maps-search', async (req, res) => {
  const query = String(req.query.q || '').trim();
  if (!query) {
    return res.status(400).json({ error: 'Thieu tu khoa tim kiem.' });
  }

  let page = null;
  try {
    if (!mapSearchBrowser || !mapSearchBrowser.connected) {
      mapSearchBrowser = await puppeteer.launch({
        headless: 'new',
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
        defaultViewport: { width: 800, height: 600 }
      });
    }
    page = await mapSearchBrowser.newPage();
    await configureMapPageForSpeed(page);

    const searchUrl = `https://www.google.com/maps/search/${encodeURIComponent(query)}`;
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded' });
    await sleep(Math.max(600, MAP_NAV_SETTLE_MS));

    const results = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('div[role="feed"] a[href*="/maps/place/"]'));
      const seen = new Set();
      return links
        .slice(0, 12)
        .map((a) => {
          const href = a.href;
          const at = href.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
          const d = href.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
          const lat = at ? at[1] : d ? d[1] : null;
          const lon = at ? at[2] : d ? d[2] : null;
          if (!lat || !lon) return null;
          const key = `${lat}_${lon}`;
          if (seen.has(key)) return null;
          seen.add(key);
          const name = (a.textContent || '').trim() || decodeURIComponent((href.match(/place\/([^/@]+)/) || [])[1] || '').replace(/\+/g, ' ');
          return { display_name: name || `${lat}, ${lon}`, lat, lon, url: href };
        })
        .filter(Boolean);
    });

    await page.close();
    return res.json({ results });
  } catch (err) {
    if (page) try { await page.close(); } catch {}
    return res.status(500).json({ error: `Loi khi tim tren Google Maps: ${err.message}` });
  }
});

app.get('/api/parse-map-link', async (req, res) => {
  const urlParam = String(req.query.url || '').trim();
  if (!urlParam) {
    return res.status(400).json({ error: 'Thieu URL.' });
  }

  try {
    let url = urlParam;
    if (url.includes('maps.app.goo.gl') || url.includes('goo.gl/maps')) {
      const r = await fetch(urlParam, { redirect: 'follow', headers: { 'User-Agent': 'gg-map-scraper/1.0' } });
      url = r.url || urlParam;
    }

    const at = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (at) {
      return res.json({ lat: Number(at[1]), lng: Number(at[2]) });
    }
    const d = url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
    if (d) {
      return res.json({ lat: Number(d[1]), lng: Number(d[2]) });
    }
    const q = url.match(/[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (q) {
      return res.json({ lat: Number(q[1]), lng: Number(q[2]) });
    }
    return res.status(400).json({ error: 'Khong tim thay toa do trong link.' });
  } catch (err) {
    return res.status(500).json({ error: 'Loi khi xu ly link.' });
  }
});

const OVERPASS_APIS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.nchc.org.tw/api/interpreter'
];

async function fetchOverpass(query, timeoutMs = 30000) {
  for (const endpoint of OVERPASS_APIS) {
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!r.ok) continue;
      const raw = await r.text();
      if (!raw.trim().startsWith('{')) continue;
      try {
        const data = JSON.parse(raw);
        return { data, endpoint };
      } catch (_) {
        continue;
      }
    } catch (_) {
      continue;
    }
  }
  return null;
}

let vietnamLandBoundaryCache = null;
let triedLoadVietnamLandBoundary = false;

function toTurfFeature(geom) {
  if (!geom || !geom.type || !geom.coordinates) return null;
  if (geom.type === 'Polygon') return turfPolygon(geom.coordinates);
  if (geom.type === 'MultiPolygon') return turfMultiPolygon(geom.coordinates);
  return null;
}

async function getVietnamLandBoundaryCached() {
  if (triedLoadVietnamLandBoundary) return vietnamLandBoundaryCache;
  triedLoadVietnamLandBoundary = true;
  try {
    vietnamLandBoundaryCache = await getVietnamLandBoundaryFromOverpass();
  } catch (_) {
    vietnamLandBoundaryCache = null;
  }
  return vietnamLandBoundaryCache;
}

async function clipBoundaryToLand(boundary) {
  if (!boundary || !boundary.type || !boundary.coordinates) return boundary;
  if (boundary.type !== 'Polygon' && boundary.type !== 'MultiPolygon') return boundary;

  const land = await getVietnamLandBoundaryCached();
  if (!land) return boundary;

  try {
    const boundaryFeature = toTurfFeature(boundary);
    const landFeature = toTurfFeature(land);
    if (!boundaryFeature || !landFeature) return boundary;
    const inter = intersect(featureCollection([boundaryFeature, landFeature]));
    const geom = inter?.geometry;
    if (!geom) return boundary;
    if (geom.type === 'Polygon' || geom.type === 'MultiPolygon') return geom;
    return boundary;
  } catch (_) {
    return boundary;
  }
}

const NOMINATIM_SEARCH = 'https://nominatim.openstreetmap.org/search';
const NOMINATIM_DETAILS = 'https://nominatim.openstreetmap.org/details';
const VIETNAM_RELATION_ID = 49915;
const AREA_ID_OFFSET = 2400000000;

const nominatimHeaders = { 'User-Agent': 'gg-map-scraper/1.0 (local)', 'Accept-Language': 'vi' };

/** Overpass: area id Vietnam (relation 49915). Một số server dùng 3600049915, một số 2400049915. */
const VN_AREA_IDS = [3600049915, 2400049915];
const VN_BBOX = [8.2, 102.1, 23.4, 109.5];

/** Chỉ giữ relation có tag VN hoặc tên tiếng Việt (loại bỏ tỉnh Thái Lan, Campuchia trong bbox). */
function isVietnamProvince(tags) {
  if (tags['ISO3166-1:alpha2'] === 'VN' || tags['addr:country'] === 'VN') return true;
  const nameVi = (tags['name:vi'] || '').trim();
  if (nameVi) return true;
  const name = (tags.name || '').trim();
  if (!name) return false;
  return /^(Tỉnh|Thành phố)\s/.test(name) || ['Hà Nội', 'Hồ Chí Minh', 'Đà Nẵng', 'Cần Thơ', 'Huế', 'Hải Phòng'].some((c) => name.startsWith(c) || name === c);
}

/** Lấy danh sách tỉnh/thành chỉ ở Việt Nam từ OSM (Overpass). */
async function overpassProvinces() {
  for (const areaId of VN_AREA_IDS) {
    const query = `[out:json][timeout:30];area(${areaId})->.v;relation(area.v)["boundary"="administrative"]["admin_level"="4"];out body;`;
    const result = await fetchOverpass(query, 30000);
    const data = result?.data;
    if (!data) continue;
    const elements = (data.elements || []).filter((el) => el.type === 'relation' && el.tags && (el.tags.name || el.tags['name:vi']));
    if (elements.length > 0) {
      return elements
        .map((el) => ({ osm_type: 'R', osm_id: el.id, name: (el.tags['name:vi'] || el.tags.name || '').trim() }))
        .filter((a) => a.name)
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    }
  }
  const [s, w, n, e] = VN_BBOX;
  const bboxQuery = `[out:json][timeout:30];relation["boundary"="administrative"]["admin_level"="4"](${s},${w},${n},${e});out body;`;
  const result = await fetchOverpass(bboxQuery, 30000);
  const data = result?.data;
  if (!data) return [];
  const elements = (data.elements || []).filter((el) => el.type === 'relation' && el.tags && isVietnamProvince(el.tags));
  return elements
    .map((el) => ({ osm_type: 'R', osm_id: el.id, name: (el.tags['name:vi'] || el.tags.name || '').trim() }))
    .filter((a) => a.name)
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

/** Lấy phường/xã trong tỉnh (OSM relation id của tỉnh) - không qua cấp quận/huyện. */
async function overpassWardsByProvince(provinceOsmId) {
  const id = Number.parseInt(provinceOsmId, 10);
  if (!Number.isFinite(id)) return [];
  const areaId = AREA_ID_OFFSET + id;
  const query = `[out:json][timeout:30];area(${areaId})->.a;relation(area.a)["boundary"="administrative"]["admin_level"="8"];out body;`;
  const result = await fetchOverpass(query, 30000);
  const data = result?.data;
  if (!data) return [];
  const elements = (data.elements || []).filter((el) => el.type === 'relation' && el.tags && (el.tags.name || el.tags['name:vi']));
  return elements
    .map((el) => ({
      osm_type: 'R',
      osm_id: el.id,
      name: (el.tags['name:vi'] || el.tags.name || '').trim()
    }))
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

const VIETNAM_OPENAPI = 'https://provinces.open-api.vn/api';

/** Fallback tỉnh (chỉ name, không có osm_id; khi Lấy vùng sẽ gọi place-boundary bằng q=name). */
async function provincesFallbackOpenApi() {
  try {
    const r = await fetch(`${VIETNAM_OPENAPI}/p`, { headers: { 'Accept': 'application/json' } });
    if (!r.ok) return [];
    const data = await r.json();
    return Array.isArray(data) ? data.map((x) => ({ code: x.code, name: x.name })) : [];
  } catch (_) {}
  return [];
}

async function wardsByOpenApiCode(provinceCode) {
  try {
    const r = await fetch(`${VIETNAM_OPENAPI}/p/${provinceCode}?depth=3`, { headers: { 'Accept': 'application/json' } });
    if (!r.ok) return [];
    const data = await r.json();
    const wards = Array.isArray(data.districts)
      ? data.districts.flatMap((d) => (Array.isArray(d.wards) ? d.wards : []))
      : [];
    return wards.map((x) => ({ code: x.code, name: x.name }));
  } catch (_) {}
  return [];
}

// Danh sách tỉnh/thành sử dụng GADM level 1 (không còn dùng OSM/geoBoundaries cho dropdown).
app.get('/api/vietnam-admin/provinces', async (req, res) => {
  try {
    const features = await loadGadmLevel(1);
    const list = features
      .map((fe) => {
        const p = fe.properties || {};
        const name = (p.NAME_1 || p.VARNAME_1 || '').trim();
        if (!name) return null;
        let code = (p.GID_1 || p.HASC_1 || p.ISO_1 || '').trim();
        if (!code || code.toUpperCase() === 'NA') code = name;
        return { name, code };
      })
      .filter(Boolean)
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'vi'));
    return res.json(list);
  } catch (err) {
    return res.status(500).json({ error: 'Loi khi doc GADM level 1: ' + (err.message || '') });
  }
});

// Danh sách xã/phường theo tỉnh, dùng GADM level 3. Không phân cấp quận/huyện để UI đơn giản.
app.get('/api/vietnam-admin/wards', async (req, res) => {
  const provinceName = String(req.query.provinceName || req.query.name || '').trim();
  if (!provinceName) {
    return res.status(400).json({ error: 'Thieu provinceName.' });
  }
  try {
    const features = await loadGadmLevel(3);
    const normProvince = normalizeAdminName(provinceName);
    const wardsMap = new Map();
    for (const fe of features) {
      const p = fe.properties || {};
      const n1 = normalizeAdminName(p.NAME_1 || '');
      if (!n1 || n1 !== normProvince) continue;
      const wardName = (p.NAME_3 || p.VARNAME_3 || '').trim();
      if (!wardName) continue;
      if (!wardsMap.has(wardName)) {
        wardsMap.set(wardName, { name: wardName, code: wardName });
      }
    }
    const list = Array.from(wardsMap.values()).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'vi'));
    return res.json(list);
  } catch (err) {
    return res.status(500).json({ error: 'Loi khi doc GADM level 3: ' + (err.message || '') });
  }
});

// Lấy ranh giới từ GADM: nếu có wardName -> dùng level 3, ngược lại dùng level 1 (tỉnh).
app.get('/api/gadm-boundary', async (req, res) => {
  const provinceName = String(req.query.provinceName || req.query.province || '').trim();
  const districtName = String(req.query.districtName || req.query.district || '').trim();
  const wardName = String(req.query.wardName || req.query.ward || '').trim();

  if (!provinceName) {
    return res.status(400).json({ error: 'Thieu provinceName.' });
  }

  const useWard = Boolean(wardName);
  const level = useWard ? 3 : 1;

  try {
    const geom = await getGadmBoundary(level, { provinceName, districtName, wardName });
    if (!geom) {
      return res.status(404).json({ error: 'Khong tim thay ranh gioi tuong ung trong GADM.' });
    }
    const display = useWard ? `${wardName}, ${provinceName}` : provinceName;
    return res.json({
      level,
      provinceName,
      districtName: districtName || null,
      wardName: wardName || null,
      boundary: geom,
      display_name: display,
      source: 'gadm'
    });
  } catch (err) {
    return res.status(500).json({ error: 'Loi khi lay ranh gioi GADM: ' + (err.message || '') });
  }
});

/** Resolve tên tỉnh từ osm_id (relation) qua Nominatim. */
async function getProvinceNameByOsmId(osmId) {
  try {
    const url = new URL('https://nominatim.openstreetmap.org/details');
    url.searchParams.set('format', 'json');
    url.searchParams.set('osmtype', 'R');
    url.searchParams.set('osmid', String(osmId));
    const r = await fetch(url, { headers: { 'User-Agent': 'gg-map-scraper/1.0 (local)', 'Accept-Language': 'vi' } });
    if (!r.ok) return null;
    const data = await r.json();
    return (data?.localname || data?.name || '').trim() || null;
  } catch (_) {}
  return null;
}

let openApiProvincesCache = null;
async function getOpenApiProvinces() {
  if (openApiProvincesCache) return openApiProvincesCache;
  try {
    const r = await fetch(`${VIETNAM_OPENAPI}/p`, { headers: { 'Accept': 'application/json' } });
    if (!r.ok) return [];
    const data = await r.json();
    openApiProvincesCache = Array.isArray(data) ? data : [];
    return openApiProvincesCache;
  } catch (_) {}
  return [];
}

/** Match tên tỉnh (từ OSM) với open-api để lấy code. */
function normalizeProvinceNameForMatch(name) {
  if (!name || typeof name !== 'string') return '';
  return name.replace(/^(Tỉnh|Thành phố)\s+/i, '').trim();
}

async function getProvinceCodeByName(provinceName) {
  const openList = await getOpenApiProvinces();
  const normalized = normalizeProvinceNameForMatch(provinceName);
  if (!normalized) return null;
  const match = openList.find((p) => {
    const n = normalizeProvinceNameForMatch(p.name);
    return n === normalized || n.includes(normalized) || normalized.includes(n);
  });
  return match ? match.code : null;
}

app.get('/api/geocode', async (req, res) => {
  const query = String(req.query.q || '').trim();
  if (!query) {
    return res.status(400).json({ error: 'Thieu tu khoa tim kiem.' });
  }

  try {
    const [nominatimRes, photonRes] = await Promise.allSettled([
      (async () => {
        const url = new URL('https://nominatim.openstreetmap.org/search');
        url.searchParams.set('format', 'json');
        url.searchParams.set('q', query);
        url.searchParams.set('limit', '10');
        url.searchParams.set('addressdetails', '1');
        url.searchParams.set('accept-language', 'vi');
        const r = await fetch(url, {
          headers: { 'User-Agent': 'gg-map-scraper/1.0 (local)', 'Accept-Language': 'vi' }
        });
        if (!r.ok) return [];
        const data = await r.json();
        return Array.isArray(data)
          ? data.map((x) => {
              const b = x.boundingbox;
              const bounds = b && b.length >= 4
                ? { south: parseFloat(b[0]), north: parseFloat(b[1]), west: parseFloat(b[2]), east: parseFloat(b[3]) }
                : undefined;
              return {
                display_name: x.display_name,
                lat: x.lat,
                lon: x.lon,
                bounds,
                place_id: x.place_id,
                osm_type: x.osm_type,
                osm_id: x.osm_id
              };
            })
          : [];
      })(),
      (async () => {
        const url = new URL('https://photon.komoot.io/api/');
        url.searchParams.set('q', query);
        url.searchParams.set('limit', '10');
        url.searchParams.set('lang', 'vi');
        const r = await fetch(url, { headers: { 'Accept-Language': 'vi' } });
        if (!r.ok) return [];
        const data = await r.json();
        const features = data?.features || [];
        return features.map((f) => {
          const [lng, lat] = f.geometry?.coordinates || [0, 0];
          const p = f.properties || {};
          const parts = [p.name, p.street, p.housenumber, p.city, p.state, p.country].filter(Boolean);
          const display_name = parts.join(', ');
          return { display_name: display_name || p.name || `${lat}, ${lng}`, lat: String(lat), lon: String(lng) };
        });
      })()
    ]);

    const nominatim = nominatimRes.status === 'fulfilled' ? nominatimRes.value : [];
    const photon = photonRes.status === 'fulfilled' ? photonRes.value : [];

    const seen = new Set();
    const merged = [];
    for (const item of [...nominatim, ...photon]) {
      const key = `${Number(item.lat).toFixed(5)}_${Number(item.lon).toFixed(5)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }

    return res.json({ results: merged.slice(0, 15) });
  } catch (err) {
    return res.status(500).json({ error: 'Loi khi goi dich vu tim kiem.' });
  }
});

/** Chuẩn hóa mảng tọa độ thành GeoJSON ring [lng, lat][] (đóng vòng nếu cần). */
function normalizeRing(arr, minPoints = 10) {
  if (!Array.isArray(arr) || arr.length < minPoints) return null;
  const first = arr[0];
  let ring;
  if (Array.isArray(first) && first.length >= 2) {
    const a = Number(first[0]);
    const b = Number(first[1]);
    const isLngLat = a >= -180 && a <= 180 && b >= -90 && b <= 90 && (Math.abs(a) > 1 || Math.abs(b) > 1);
    ring = arr.map((p) => {
      if (!Array.isArray(p) || p.length < 2) return null;
      const x = Number(p[0]);
      const y = Number(p[1]);
      return isLngLat ? [x, y] : [y, x];
    }).filter(Boolean);
  } else if (first && typeof first === 'object' && typeof first.lat === 'number' && typeof first.lng === 'number') {
    ring = arr.map((p) => (p && typeof p.lat === 'number' && typeof p.lng === 'number' ? [p.lng, p.lat] : null)).filter(Boolean);
  } else {
    return null;
  }
  if (ring.length < minPoints) return null;
  const [x0, y0] = ring[0];
  const [xl, yl] = ring[ring.length - 1];
  if (x0 !== xl || y0 !== yl) ring.push([x0, y0]);
  return ring;
}

/** Tìm trong object/array có mảng tọa độ dạng [[lng,lat],...] / [[lat,lng],...] hoặc [{lat,lng},...] đủ dài để là polygon */
function findPolygonInPayload(obj, minPoints = 10) {
  if (!obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj)) {
    const ring = normalizeRing(obj, minPoints);
    if (ring) return ring;
    for (let i = 0; i < obj.length; i++) {
      const found = findPolygonInPayload(obj[i], minPoints);
      if (found) return found;
    }
    return null;
  }
  for (const key of Object.keys(obj)) {
    const found = findPolygonInPayload(obj[key], minPoints);
    if (found) return found;
  }
  return null;
}

async function fetchBoundaryFromGoogleMaps(placeName) {
  let page = null;
  try {
    if (!mapSearchBrowser || !mapSearchBrowser.connected) {
      mapSearchBrowser = await puppeteer.launch({
        headless: 'new',
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
        defaultViewport: { width: 1280, height: 800 }
      });
    }
    page = await mapSearchBrowser.newPage();
    page.setDefaultTimeout(20000);

    let capturedBoundary = null;
    const searchUrl = `https://www.google.com/maps/search/${encodeURIComponent(placeName)}`;
    await page.setRequestInterception(true);
    page.on('response', async (response) => {
      if (capturedBoundary) return;
      const ct = (response.headers()['content-type'] || '').toLowerCase();
      const url = response.url();
      if (!ct.includes('json') && !ct.includes('javascript') && !ct.includes('text/plain') && !url.includes('search') && !url.includes('maps')) return;
      try {
        const body = await response.text();
        if (!body || body.length > 8_000_000) return;
        let json = null;
        try {
          json = JSON.parse(body);
        } catch (_) {
          const open = body.indexOf('{');
          const arrStart = body.indexOf('[');
          if (open >= 0 && (arrStart < 0 || open < arrStart)) {
            const end = body.lastIndexOf('}');
            if (end > open) try { json = JSON.parse(body.slice(open, end + 1)); } catch (_) {}
          }
          if (!json && arrStart >= 0) {
            const end = body.lastIndexOf(']');
            if (end > arrStart) try { json = JSON.parse(body.slice(arrStart, end + 1)); } catch (_) {}
          }
        }
        if (!json) return;
        const coords = findPolygonInPayload(json, 10);
        if (coords && coords.length >= 10) {
          const ring = Array.isArray(coords[0]) ? [...coords] : coords;
          const first = ring[0];
          const last = ring[ring.length - 1];
          if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
          capturedBoundary = { type: 'Polygon', coordinates: [ring] };
        }
      } catch (_) {}
    });

    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await sleep(Math.max(2200, MAP_NAV_SETTLE_MS * 2));

    if (!capturedBoundary) {
      const fromPage = await page.evaluate(() => {
        const scripts = document.querySelectorAll('script');
        const tryParse = (str) => {
          try {
            const arr = JSON.parse(str);
            if (Array.isArray(arr) && arr.length >= 10 && Array.isArray(arr[0]) && arr[0].length >= 2) {
              const ring = arr.map((p) => (Array.isArray(p) && p.length >= 2 ? [Number(p[1]), Number(p[0])] : null)).filter(Boolean);
              if (ring.length >= 10) return ring;
            }
          } catch (_) {}
          return null;
        };
        for (const s of scripts) {
          const t = s.textContent || '';
          const m1 = t.match(/\$d\s*\([^)]*\)\s*\)\s*,(\s*\[\[[\d.e\-,\s]+\]\])/);
          if (m1) { const r = tryParse(m1[1]); if (r) return r; }
          const arrMatch = t.match(/\[\[[\d.e\-]+,\s*[\d.e\-]+\](?:,\s*\[[\d.e\-]+,\s*[\d.e\-]+\]){9,}\]/);
          if (arrMatch) {
            const r = tryParse(arrMatch[0]);
            if (r) return r;
          }
          const flatMatch = t.match(/(?:\[[\d.e\-]+,\s*[\d.e\-]+\],?\s*){10,}/);
          if (flatMatch) {
            const raw = '[' + flatMatch[0].replace(/,\s*$/, '') + ']';
            const r = tryParse(raw);
            if (r) return r;
          }
        }
        return null;
      }).catch(() => null);
      if (fromPage && fromPage.length >= 10) {
        const ring = [...fromPage];
        const first = ring[0];
        const last = ring[ring.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
        capturedBoundary = { type: 'Polygon', coordinates: [ring] };
      }
    }

    await page.close();
    return { boundary: capturedBoundary, display_name: placeName, source: capturedBoundary ? 'google' : null };
  } catch (err) {
    if (page) try { await page.close(); } catch (_) {}
    throw err;
  }
}

app.get('/api/google-maps-boundary', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) {
    return res.status(400).json({ error: 'Thieu tham so q (ten dia danh).' });
  }
  try {
    const data = await fetchBoundaryFromGoogleMaps(q);
    if (data?.boundary) {
      try {
        data.boundary = await clipBoundaryToLand(data.boundary);
      } catch (_) {}
    }
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: `Loi khi lay bien gioi tu Google Maps: ${err.message}` });
  }
});

app.get('/api/place-boundary', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const placeId = req.query.place_id;
  const osmType = (req.query.osmtype || req.query.osm_type || '').toUpperCase();
  const osmId = req.query.osmid || req.query.osm_id;
  const prefer = (req.query.prefer || 'google').toLowerCase();

  if (q) {
    try {
      const fromTopo = await getProvinceBoundaryFromTopojson(q);
      if (fromTopo && fromTopo.coordinates && fromTopo.coordinates.length > 0) {
        return res.json({ boundary: fromTopo, display_name: q, source: 'geoBoundaries' });
      }
    } catch (_) {}
  }

  if (prefer === 'google' && q) {
    try {
      const data = await fetchBoundaryFromGoogleMaps(q);
      if (data.boundary) {
        let boundary = data.boundary;
        try {
          boundary = await clipBoundaryToLand(boundary);
        } catch (_) {}
        return res.json({ boundary, display_name: data.display_name || q, source: 'google' });
      }
    } catch (_) {
      /* fallthrough: dùng OSM (sẽ resolve place_id/osm từ q nếu cần) */
    }
  }

  let resolvedPlaceId = placeId;
  let resolvedOsmType = osmType;
  let resolvedOsmId = osmId;
  if (q && (!resolvedPlaceId || !resolvedOsmType || !resolvedOsmId)) {
    try {
      const geoUrl = new URL('https://nominatim.openstreetmap.org/search');
      geoUrl.searchParams.set('format', 'json');
      geoUrl.searchParams.set('q', q);
      geoUrl.searchParams.set('limit', '1');
      const gr = await fetch(geoUrl, {
        headers: { 'User-Agent': 'gg-map-scraper/1.0 (local)', 'Accept-Language': 'vi' }
      });
      if (gr.ok) {
        const geoData = await gr.json();
        const first = Array.isArray(geoData) ? geoData[0] : null;
        if (first) {
          resolvedPlaceId = resolvedPlaceId || first.place_id;
          resolvedOsmType = resolvedOsmType || (first.osm_type || '').toUpperCase();
          resolvedOsmId = resolvedOsmId || first.osm_id;
        }
      }
    } catch (_) {}
  }

  const displayNameFromNominatim = (data) => data?.localname || data?.name || q;
  const fallbackByName = async () => {
    if (!q) return null;
    try {
      const geom = await getGadmBoundary(1, { provinceName: q });
      if (geom?.coordinates?.length && (geom.type === 'Polygon' || geom.type === 'MultiPolygon')) {
        return { boundary: geom, display_name: q, source: 'gadm' };
      }
    } catch (_) {}
    return null;
  };

  if (!resolvedPlaceId && (!resolvedOsmType || !resolvedOsmId)) {
    const fallback = await fallbackByName();
    if (fallback) return res.json(fallback);
    return res.status(400).json({ error: 'Can q (ten dia danh) hoac place_id hoac (osmtype + osmid).' });
  }

  try {
    if (resolvedOsmType === 'R' && resolvedOsmId) {
      const overpassBoundary = await getProvinceLandBoundaryFromOverpass(resolvedOsmId);
      if (overpassBoundary?.coordinates?.length > 0) {
        let boundary = overpassBoundary;
        try {
          boundary = await clipBoundaryToLand(boundary);
        } catch (_) {}
        return res.json({
          boundary,
          display_name: q || `Relation ${resolvedOsmId}`,
          source: 'osm_overpass'
        });
      }
    }

    const url = new URL('https://nominatim.openstreetmap.org/details');
    url.searchParams.set('format', 'json');
    url.searchParams.set('polygon_geojson', '1');
    if (resolvedPlaceId) {
      url.searchParams.set('place_id', resolvedPlaceId);
    } else {
      url.searchParams.set('osmtype', resolvedOsmType);
      url.searchParams.set('osmid', String(resolvedOsmId));
    }

    let r;
    try {
      r = await fetch(url, {
        headers: { 'User-Agent': 'gg-map-scraper/1.0 (local)', 'Accept-Language': 'vi' }
      });
    } catch (_) {
      const fallback = await fallbackByName();
      if (fallback) return res.json(fallback);
      return res.json({
        boundary: null,
        display_name: q || (resolvedOsmId ? `Relation ${resolvedOsmId}` : ''),
        source: 'osm',
        error: 'Khong the ket noi Nominatim.'
      });
    }
    if (!r.ok) {
      console.warn('[place-boundary] Nominatim details non-OK:', r.status);
      const fallback = await fallbackByName();
      if (fallback) return res.json(fallback);
      return res.json({
        boundary: null,
        display_name: q || (resolvedOsmId ? `Relation ${resolvedOsmId}` : ''),
        source: 'osm',
        error: 'Khong lay duoc chi tiet dia danh.'
      });
    }
    const raw = await r.text();
    let data;
    try {
      data = raw.startsWith('{') ? JSON.parse(raw) : null;
    } catch (_) {
      const fallback = await fallbackByName();
      if (fallback) return res.json(fallback);
      return res.json({
        boundary: null,
        display_name: q || (resolvedOsmId ? `Relation ${resolvedOsmId}` : ''),
        source: 'osm',
        error: 'Phan hoi Nominatim khong hop le.'
      });
    }
    let geom = data?.geometry;
    if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) {
      const fallback = await fallbackByName();
      if (fallback) return res.json(fallback);
      return res.json({ boundary: null, display_name: displayNameFromNominatim(data), source: 'osm' });
    }
    geom = await clipBoundaryToLand(geom);
    return res.json({ boundary: geom, display_name: displayNameFromNominatim(data), source: 'osm' });
  } catch (err) {
    console.error('[place-boundary]', err?.message || err);
    return res.status(500).json({ error: 'Loi khi lay bien gioi. ' + (err?.message || '') });
  }
});

/** Ranh giới đất liền tỉnh từ Overpass: way trong area, boundary=administrative, maritime!=yes. Nối các way thành hình khép kín. */
async function getProvinceLandBoundaryFromOverpass(relationIdOrName) {
  const id = Number.parseInt(relationIdOrName, 10);
  const isRelationId = Number.isFinite(id) && id > 0;
  let query;
  if (isRelationId) {
    const areaId = AREA_ID_OFFSET + id;
    query = `[out:json][timeout:25];area(${areaId})->.a;(way(area.a)["boundary"="administrative"]["maritime"!="yes"]);out geom;`;
  } else {
    const name = String(relationIdOrName || '').trim();
    if (!name) return null;
    const escaped = name.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    query = `[out:json][timeout:25];area["name"="${escaped}"]->.a;(way(area.a)["boundary"="administrative"]["maritime"!="yes"]);out geom;`;
  }
  try {
    const buildGeomFromRings = (rings) => {
      if (!rings.length) return null;
      if (rings.length === 1) return { type: 'Polygon', coordinates: [rings[0]] };
      return { type: 'MultiPolygon', coordinates: rings.map((r) => [r]) };
    };

    const result = await fetchOverpass(query, 25000);
    const data = result?.data;
    if (data) {
      const rings = stitchWaysToRings(data.elements || [], 2);
      const geom = buildGeomFromRings(rings);
      if (geom) return geom;
    }

    if (isRelationId) {
      const relQuery = `[out:json][timeout:25];relation(${id});way(r);out geom;`;
      const relResult = await fetchOverpass(relQuery, 25000);
      const relData = relResult?.data;
      if (relData) {
        const rings = stitchWaysToRings(relData.elements || [], 2);
        const geom = buildGeomFromRings(rings);
        if (geom) return geom;
      }
    }

    return null;
  } catch (_) {
    return null;
  }
}

/** Nối các way thành vòng kín (men theo bờ biển / biên giới, không cắt thẳng). */
function stitchWaysToRings(elements, minPoints = 2) {
  const segs = (elements || [])
    .filter((el) => el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length >= minPoints)
    .map((way) => way.geometry.map((p) => [Number(p.lon), Number(p.lat)]));
  if (segs.length === 0) return [];
  const tol = 1e-5;
  const same = (a, b) => Math.abs(a[0] - b[0]) < tol && Math.abs(a[1] - b[1]) < tol;
  const rings = [];
  let remaining = segs.map((s) => [...s]);
  while (remaining.length > 0) {
    let ring = remaining.shift();
    if (ring.length < 3) continue;
    let changed = true;
    while (changed) {
      changed = false;
      const end = ring[ring.length - 1];
      for (let i = 0; i < remaining.length; i++) {
        const s = remaining[i];
        if (same(s[0], end)) {
          for (let k = 1; k < s.length; k++) ring.push(s[k]);
          remaining.splice(i, 1);
          changed = true;
          break;
        }
        if (same(s[s.length - 1], end)) {
          for (let k = s.length - 2; k >= 0; k--) ring.push(s[k]);
          remaining.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    if (ring.length >= 3) {
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (!same(first, last)) ring.push([first[0], first[1]]);
      rings.push(ring);
    }
  }
  return rings;
}

/** Overpass: way border_type=terrestrial, admin_level=2 — ranh giới đất liền VN (không biển). */
const VN_TERRESTRIAL_BBOX = [2.6, 100.0, 23.5, 110.0];

async function getVietnamLandBoundaryFromOverpass() {
  const [s, w, n, e] = VN_TERRESTRIAL_BBOX;
  const query = `[out:json][timeout:30];(way["border_type"="terrestrial"]["admin_level"="2"](${s},${w},${n},${e}););out geom;`;
  try {
    const result = await fetchOverpass(query, 30000);
    const data = result?.data;
    if (!data) return null;
    const rings = stitchWaysToRings(data.elements || [], 3);
    if (rings.length === 0) return null;
    if (rings.length === 1) return { type: 'Polygon', coordinates: [rings[0]] };
    return { type: 'MultiPolygon', coordinates: rings.map((r) => [r]) };
  } catch (_) {
    return null;
  }
}

/** GADM GeoJSON các cấp hành chính Việt Nam (đặt tại thư mục gốc project). */
const GADM_L1_PATH = path.join(ROOT_DIR, 'gadm41_VNM_1.json'); // Tỉnh / Thành phố (NAME_1)
const GADM_L2_PATH = path.join(ROOT_DIR, 'gadm41_VNM_2.json'); // Quận / Huyện (NAME_2)
const GADM_L3_PATH = path.join(ROOT_DIR, 'gadm41_VNM_3.json'); // Xã / Phường / Thị trấn (NAME_3)

let gadmL1FeaturesCache = null;
let gadmL2FeaturesCache = null;
let gadmL3FeaturesCache = null;

async function loadGadmLevel(level) {
  let filePath;
  let cacheRef;
  if (level === 1) {
    filePath = GADM_L1_PATH;
    cacheRef = gadmL1FeaturesCache;
  } else if (level === 2) {
    filePath = GADM_L2_PATH;
    cacheRef = gadmL2FeaturesCache;
  } else if (level === 3) {
    filePath = GADM_L3_PATH;
    cacheRef = gadmL3FeaturesCache;
  } else {
    return [];
  }
  if (cacheRef) return cacheRef;
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const json = JSON.parse(raw);
    const features = Array.isArray(json.features) ? json.features : [];
    if (level === 1) gadmL1FeaturesCache = features;
    if (level === 2) gadmL2FeaturesCache = features;
    if (level === 3) gadmL3FeaturesCache = features;
    return features;
  } catch {
    return [];
  }
}

/** Chuẩn hóa tên hành chính để so khớp. */
function normalizeAdminName(str) {
  if (!str || typeof str !== 'string') return '';
  let s = str.trim();
  s = s
    .replace(/^(Tỉnh|Thanh pho|Thành phố|Quan|Quận|Huyen|Huyện|Thi xa|Thị xã|Thi tran|Thị trấn|Phuong|Phường|Xa|Xã)\s+/i, '')
    .trim();
  s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  s = s.replace(/\s+/g, ' ').toLowerCase();
  // GADM names often remove spaces (e.g. "HaNoi"), normalize both styles to compare reliably.
  s = s.replace(/[\s\-_.']/g, '');
  return s;
}

/** Lấy polygon từ GADM theo cấp và tên. */
async function getGadmBoundary(level, { provinceName, districtName, wardName }) {
  const features = await loadGadmLevel(level);
  if (!features.length) return null;

  const normProvince = normalizeAdminName(provinceName || '');
  const normDistrict = normalizeAdminName(districtName || '');
  const normWard = normalizeAdminName(wardName || '');

  const matched = features.filter((fe) => {
    const p = fe.properties || {};
    const n1 = normalizeAdminName(p.NAME_1 || '');
    if (normProvince && n1 !== normProvince) return false;
    if (level >= 2) {
      const n2 = normalizeAdminName(p.NAME_2 || '');
      if (normDistrict && n2 !== normDistrict) return false;
    }
    if (level >= 3) {
      const n3 = normalizeAdminName(p.NAME_3 || '');
      if (normWard && n3 !== normWard) return false;
    }
    return true;
  });

  if (!matched.length) return null;

  // Nếu chỉ có 1 feature thì trả về luôn geometry
  if (matched.length === 1) {
    const g = matched[0].geometry;
    if (g && (g.type === 'Polygon' || g.type === 'MultiPolygon') && g.coordinates?.length) return g;
    return null;
  }

  // Nhiều feature (vd một phường bị chia nhiều polygon) -> union lại
  let merged = null;
  for (const fe of matched) {
    const g = fe.geometry;
    if (!g || !g.coordinates) continue;
    const feat = g.type === 'Polygon' ? turfPolygon(g.coordinates) : turfMultiPolygon(g.coordinates);
    if (!merged) {
      merged = feat;
    } else {
      const u = union(merged, feat);
      if (u && u.geometry) merged = u;
    }
  }
  if (!merged || !merged.geometry || !merged.geometry.coordinates?.length) return null;
  return merged.geometry;
}

/** Point-in-polygon (ray casting). boundary: GeoJSON Polygon or MultiPolygon */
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
    for (let i = 1; i < boundary.coordinates.length; i++) {
      if (pointInRing(boundary.coordinates[i], point)) return false;
    }
    return true;
  }
  if (boundary.type === 'MultiPolygon') {
    for (const poly of boundary.coordinates) {
      const outer = poly[0];
      if (!pointInRing(outer, point)) continue;
      let inHole = false;
      for (let i = 1; i < poly.length; i++) {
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

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Web UI: http://localhost:${PORT}`);
});

setInterval(() => {
  for (const res of clients) {
    res.write('event: ping\ndata: {}\n\n');
  }
}, 15000);
