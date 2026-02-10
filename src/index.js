import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import express from 'express';
import dotenv from 'dotenv';
import puppeteer from 'puppeteer-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';
import xlsx from 'xlsx';
import * as twocaptcha from './twocaptcha.js';

puppeteer.use(StealthPlugin());

const app = express();
app.use(express.json({ limit: '1mb' }));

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

if (!process.env.API_KEY) {
  console.log(`API key (tu dong tao): ${API_KEY}`);
}
if (!process.env.APP_USER || !process.env.APP_PASS) {
  console.log(`Dang dung tai khoan mac dinh: ${APP_USER} / ${APP_PASS}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const buildSearchUrl = (keyword, centerLat, centerLng, radiusKm) => {
  if (Number.isFinite(centerLat) && Number.isFinite(centerLng)) {
    const zoom = radiusToZoom(radiusKm);
    return `https://www.google.com/maps/search/${encodeURIComponent(keyword)}/@${centerLat},${centerLng},${zoom}z`;
  }
  return `https://www.google.com/maps/search/${encodeURIComponent(keyword)}`;
};

const getText = async (page, selectors) => {
  for (const sel of selectors) {
    const el = await page.$(sel);
    if (!el) continue;
    const text = await page.evaluate((node) => node.textContent?.trim() || '', el);
    if (text) return text;
  }
  return '';
};

/** Trích xuất thông tin place từ DOM (dùng chung cho trang place và panel overlay) */
const extractPlaceInfoFromDOM = async (page) => {
  const name = await getText(page, [
    'h1.DUwDvf',
    'h1.fontHeadlineLarge',
    'h1[role="heading"]'
  ]);

  const category = await getText(page, [
    'button[jsaction*="pane.rating.category"]',
    'button.DkEaL',
    'div.fontBodyMedium span:nth-child(1)'
  ]);

  const rating = await getText(page, [
    'div.F7nice span[aria-hidden="true"]',
    'span[aria-label*="sao"][aria-hidden="true"]',
    'span[aria-label*="stars"][aria-hidden="true"]'
  ]);

  const reviewCount = await page.evaluate(() => {
    const btn = document.querySelector('button[jsaction*="pane.reviewChart"]');
    const text = btn?.textContent || '';
    const m = text.replace(/\s+/g, ' ').match(/(\d+[\d\.\,]*)/);
    return m ? m[1] : '';
  });

  const info = await page.evaluate(() => {
    const byDataId = (id) => {
      const el = document.querySelector(`[data-item-id="${id}"]`);
      if (!el) return '';
      return (el.textContent || '').trim();
    };

    const websiteEl = document.querySelector('a[data-item-id="authority"], a[data-item-id="website"]');
    const website = websiteEl?.getAttribute('href') || (websiteEl?.textContent || '').trim();

    const normalizePhone = (value) => {
      if (!value) return '';
      return value.replace(/^tel:/i, '').trim();
    };

    let phone = '';
    const telLink = document.querySelector('a[href^="tel:"]');
    if (telLink?.getAttribute('href')) {
      phone = normalizePhone(telLink.getAttribute('href'));
    }

    if (!phone) {
      const phoneSelectors = [
        'button[data-item-id="phone"]',
        'button[data-item-id^="phone"]',
        'button[aria-label*="Sao chép số điện thoại"]',
        'button[aria-label*="Copy phone number"]',
        'button[data-tooltip*="Sao chép số điện thoại"]',
        'button[data-tooltip*="Copy phone number"]',
        'button[aria-label*="Call"]',
        'button[aria-label*="Gọi"]'
      ];

      for (const sel of phoneSelectors) {
        const el = document.querySelector(sel);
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

    let address = byDataId('address');
    if (!address) {
      const addrBtn = document.querySelector('button[data-item-id="address"], button[aria-label*="Sao chép địa chỉ"], button[aria-label*="Copy address"]');
      address = (addrBtn?.getAttribute('aria-label') || addrBtn?.getAttribute('data-tooltip') || '').replace(/^(Sao chép địa chỉ|Copy address)[:\s]*/i, '').trim();
    }

    const plusCode = byDataId('oloc');
    const openingHours = byDataId('oh');

    if (address) {
      address = address
        .replace(/\s+/g, ' ')
        .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
        .replace(/\bNg\./g, 'Ngõ')
        .replace(/\bP\./g, 'Phố')
        .replace(/\bĐ\./g, 'Đường')
        .trim();
    }

    return { address, phone, website, plusCode, openingHours };
  });

  return { name, category, rating, reviewCount, info };
};

/** Trích xuất từ trang place đầy đủ (URL thay đổi) */
const extractPlaceDetails = async (page) => {
  await page.waitForSelector('h1', { timeout: 60000 });
  const { name, category, rating, reviewCount, info } = await extractPlaceInfoFromDOM(page);
  const mapUrl = page.url();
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
    map_url: mapUrl
  };
};

/** Trích xuất từ panel overlay (click item trong danh sách, không chuyển trang) */
const extractFromPanel = async (page, placeUrl) => {
  const panelSelectors = [
    'h1.DUwDvf',
    'h1.fontHeadlineLarge',
    'h1[role="heading"]',
    '[data-item-id="address"]'
  ];
  await Promise.race(
    panelSelectors.map((sel) => page.waitForSelector(sel, { timeout: 10000 }))
  ).catch(() => {});
  await sleep(1400);
  const { name, category, rating, reviewCount, info } = await extractPlaceInfoFromDOM(page);
  const { lat, lng } = extractLatLng(placeUrl);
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
    map_url: placeUrl
  };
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

/**
 * Lấy danh sách link từ feed hiện tại (chưa scroll)
 */
const getLinksFromFeed = async (page) => {
  const links = await page.$$eval('div[role="feed"] a[href*="/maps/place/"]', (els) =>
    els.map((e) => e.href)
  );
  return links.map((l) => l.split('&')[0]);
};

/**
 * Click vào item trong feed theo href (mở panel chi tiết)
 */
const clickFeedItemByHref = async (page, href) => {
  const clicked = await page.evaluate((targetHref) => {
    const links = document.querySelectorAll('div[role="feed"] a[href*="/maps/place/"]');
    for (const a of links) {
      const normalized = a.href.split('&')[0];
      if (normalized === targetHref) {
        a.scrollIntoView({ block: 'center' });
        a.click();
        return true;
      }
    }
    return false;
  }, href);
  if (!clicked) throw new Error('Khong tim thay item trong feed');
};

/**
 * Cuộn feed để tải thêm địa điểm
 * Google Maps: feed nằm trong scrollable pane. Thử nhiều cách: scroll feed, scroll pane cha, Page Down
 */
const scrollFeed = async (page, waitMs = 1800) => {
  await page.evaluate(() => {
    const feed = document.querySelector('div[role="feed"]');
    if (feed) {
      feed.scrollBy(0, feed.scrollHeight);
      const scrollParent = feed.closest('[style*="overflow"]') || feed.parentElement;
      if (scrollParent && scrollParent.scrollHeight > scrollParent.clientHeight) {
        scrollParent.scrollTop = scrollParent.scrollHeight;
      }
    }
  });
  await sleep(400);
  try {
    const feed = await page.$('div[role="feed"]');
    if (feed) {
      await feed.focus();
      await page.keyboard.press('PageDown');
    }
  } catch (_) {}
  await sleep(waitMs - 400);
};

/**
 * Luồng 1 tab: Click item trong danh sách → Panel overlay mở → Trích xuất (không chuyển trang)
 */
const collectAndExtractStreaming = async (page, job, searchUrl, onProgress, isCancelled) => {
  const visitedLinks = new Set();
  let stuckCount = 0;
  const hasRadiusFilter =
    Number.isFinite(job.centerLat) &&
    Number.isFinite(job.centerLng) &&
    Number.isFinite(job.radiusKm) &&
    job.radiusKm > 0;

  broadcast('log', {
    message: hasRadiusFilter
      ? `1 tab: Click + trich xuat tu panel (loc theo ban kinh ${job.radiusKm}km)...`
      : '1 tab: Click + trich xuat tu panel...'
  });

  await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(2500);

  if (job.captchaApiKey) {
    await detectAndSolveCaptcha(page, job.captchaApiKey);
  }

  await scrollFeed(page, 2000);
  await scrollFeed(page, 2000);

  while (job.results.length < job.limit && stuckCount < 16) {
    if (isCancelled()) break;

    let links = await getLinksFromFeed(page);
    let newLinks = links.filter((l) => !visitedLinks.has(l));

    if (newLinks.length === 0) {
      const atEnd = await hasReachedEndOfList(page);
      if (atEnd) {
        broadcast('log', { message: 'Da xem het danh sach. Dung cuon.' });
        break;
      }
      broadcast('log', { message: 'Cuon de tai them dia diem...' });
      for (let i = 0; i < 6; i++) {
        await scrollFeed(page, 2500);
      }
      links = await getLinksFromFeed(page);
      newLinks = links.filter((l) => !visitedLinks.has(l));
      if (newLinks.length === 0) {
        const atEndAgain = await hasReachedEndOfList(page);
        if (atEndAgain) {
          broadcast('log', { message: 'Da xem het danh sach. Dung cuon.' });
          break;
        }
        stuckCount += 1;
        if (stuckCount >= 6) {
          broadcast('log', { message: 'Khong tim thay them dia diem moi. Dung lai.' });
        }
        continue;
      }
    }

    stuckCount = 0;

    for (const link of newLinks) {
      if (job.cancelled) break;
      if (job.results.length >= job.limit) break;

      visitedLinks.add(link);
      broadcast('log', {
        message: `[${job.results.length + 1}/${job.limit}] Trich xuat (${visitedLinks.size} da xem)...`
      });

      try {
        await clickFeedItemByHref(page, link);
        await sleep(1600);

        if (job.captchaApiKey) {
          await detectAndSolveCaptcha(page, job.captchaApiKey);
        }

        let detail;
        try {
          detail = await extractFromPanel(page, link);
          if (!detail?.name) throw new Error('Panel chua load');
        } catch (panelErr) {
          broadcast('log', { message: `  -> Panel loi, mo trang place...` });
          await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 45000 });
          await sleep(1200);
          detail = await extractPlaceDetails(page);
          await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
          await sleep(1500);
        }

        const inRadius = isWithinRadius(
          Number(detail.lat),
          Number(detail.lng),
          job.centerLat,
          job.centerLng,
          job.radiusKm
        );

        if (!inRadius) {
          broadcast('log', { message: `  -> Bo qua (nam ngoai ban kinh ${job.radiusKm}km)` });
        } else {
          job.results.push(detail);
          broadcast('item', { index: job.results.length, total: job.limit, data: detail });
          broadcast('status', { state: job.state, total: job.limit, count: job.results.length });
          if (onProgress) onProgress(job.results.length);
        }

        if (job.results.length < job.limit) {
          await scrollFeed(page, 1200);
        }
      } catch (err) {
        broadcast('log', { message: `Khong the lay dia diem: ${err.message}` });
      }
    }
  }

  if (job.results.length < job.limit) {
    broadcast('log', {
      message: `Chi lay duoc ${job.results.length}/${job.limit} dia diem trong ban kinh. Co the khong du dia diem trong khu vuc.`
    });
  }
};

let currentJob = null;
const clients = new Set();
const sessions = new Map();

const broadcast = (event, payload) => {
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

const parseCookies = (req) => {
  const header = req.headers.cookie || '';
  return header.split(';').reduce((acc, part) => {
    const [key, ...rest] = part.trim().split('=');
    if (!key) return acc;
    acc[key] = decodeURIComponent(rest.join('='));
    return acc;
  }, {});
};

const createSession = () => {
  const token = crypto.randomBytes(24).toString('hex');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  sessions.set(token, expiresAt);
  return token;
};

const isValidSession = (token) => {
  if (!token) return false;
  const expiresAt = sessions.get(token);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    sessions.delete(token);
    return false;
  }
  return true;
};

const hasApiKey = (req) => {
  const key = req.get('x-api-key') || req.query.api_key;
  return key && key === API_KEY;
};

const requireAuth = (req, res, next) => {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (isValidSession(token) || hasApiKey(req)) {
    return next();
  }

  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ error: 'Chua dang nhap hoac sai API key.' });
  }

  return res.redirect('/login');
};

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
      total: job.limit,
      count: 0
    });

    job.browser = await puppeteer.launch({
      headless: job.headful ? false : 'new',
      defaultViewport: { width: 1280, height: 800 }
    });

    const searchUrl = buildSearchUrl(job.keyword, job.centerLat, job.centerLng, job.radiusKm);
    broadcast('log', { message: `Dang mo: ${searchUrl}` });

    const page = await job.browser.newPage();
    page.setDefaultTimeout(60000);
    job.page = page;

    await page.goto(searchUrl, { waitUntil: 'domcontentloaded' });
    await sleep(2000);

    if (job.captchaApiKey) {
      await detectAndSolveCaptcha(page, job.captchaApiKey);
    }

    const hasFeed = await page.$('div[role="feed"]');

    if (!hasFeed) {
      broadcast('log', { message: 'Khong thay danh sach. Thu lay thong tin tu dia diem dang mo...' });
      if (!job.cancelled) {
        const detail = await extractPlaceDetails(page);
        job.results.push(detail);
        broadcast('item', { index: 1, total: 1, data: detail });
      }
    } else {
      await collectAndExtractStreaming(
        page,
        job,
        searchUrl,
        (count) => broadcast('status', { state: job.state, total: job.limit, count }),
        () => job.cancelled
      );
    }

    if (job.cancelled) {
      job.state = 'cancelled';
      broadcast('status', { state: job.state, total: job.limit, count: job.results.length });
      broadcast('done', { cancelled: true });
      return;
    }

    if (!job.results.length) {
      job.state = 'done';
      broadcast('done', { cancelled: false, empty: true });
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

app.post('/api/login', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '').trim();

  if (username !== APP_USER || password !== APP_PASS) {
    return res.status(401).json({ error: 'Sai tai khoan hoac mat khau.' });
  }

  const token = createSession();
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`);
  return res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (token) sessions.delete(token);
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  return res.json({ ok: true });
});

app.use(requireAuth);

app.get('/', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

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
  const limit = Number.parseInt(req.body?.limit, 10);
  const headful = Boolean(req.body?.headful);
  const captchaApiKey =
    String(req.body?.captchaApiKey || '').trim() ||
    String(process.env.TWOCAPTCHA_API_KEY || '').trim() ||
    null;
  const centerLat = Number.parseFloat(req.body?.centerLat);
  const centerLng = Number.parseFloat(req.body?.centerLng);
  const radiusKm = Number.parseFloat(req.body?.radiusKm);

  if (!keyword || !Number.isFinite(limit) || limit <= 0) {
    return res.status(400).json({ error: 'Du lieu nhap khong hop le.' });
  }

  if ((Number.isFinite(centerLat) && !Number.isFinite(centerLng)) || (!Number.isFinite(centerLat) && Number.isFinite(centerLng))) {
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
    headful,
    captchaApiKey,
    centerLat: Number.isFinite(centerLat) ? centerLat : null,
    centerLng: Number.isFinite(centerLng) ? centerLng : null,
    radiusKm: Number.isFinite(radiusKm) ? radiusKm : null,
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
    page.setDefaultTimeout(15000);

    const searchUrl = `https://www.google.com/maps/search/${encodeURIComponent(query)}`;
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded' });
    await sleep(2500);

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
        return Array.isArray(data) ? data.map((x) => ({ display_name: x.display_name, lat: x.lat, lon: x.lon })) : [];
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

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Web UI: http://localhost:${PORT}`);
});

setInterval(() => {
  for (const res of clients) {
    res.write('event: ping\ndata: {}\n\n');
  }
}, 15000);
