import 'server-only';

import { getPuppeteer } from './browser.js';

const MAP_PAGE_TIMEOUT_MS = Number.parseInt(process.env.MAP_PAGE_TIMEOUT_MS || '45000', 10) || 45000;
const MAP_NAV_SETTLE_MS = Number.parseInt(process.env.MAP_NAV_SETTLE_MS || '900', 10) || 900;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const configureMapsPage = async (page) => {
  page.setDefaultTimeout(MAP_PAGE_TIMEOUT_MS);
  page.setDefaultNavigationTimeout(MAP_PAGE_TIMEOUT_MS);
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

const parseMapLink = async (inputUrl) => {
  if (!inputUrl) {
    throw new Error('Thiếu URL Google Maps.');
  }

  let resolvedUrl = String(inputUrl).trim();
  if (!resolvedUrl) {
    throw new Error('Thiếu URL Google Maps.');
  }

  if (resolvedUrl.includes('maps.app.goo.gl') || resolvedUrl.includes('goo.gl/maps')) {
    const response = await fetch(resolvedUrl, {
      redirect: 'follow',
      headers: { 'User-Agent': 'gg-map-saas/1.0' }
    });
    resolvedUrl = response.url || resolvedUrl;
  }

  const { lat, lng } = extractLatLng(resolvedUrl);
  if (!lat || !lng) {
    throw new Error('Không tìm thấy tọa độ trong liên kết Google Maps.');
  }

  return {
    lat: Number(lat),
    lng: Number(lng),
    resolvedUrl
  };
};

const searchGoogleMaps = async (query) => {
  const keyword = String(query || '').trim();
  if (!keyword) {
    throw new Error('Thiếu từ khóa tìm kiếm.');
  }

  const puppeteer = getPuppeteer();
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
    defaultViewport: { width: 1366, height: 900 }
  });

  let page = null;
  try {
    page = await browser.newPage();
    await configureMapsPage(page);

    const searchUrl = `https://www.google.com/maps/search/${encodeURIComponent(keyword)}`;
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded' });
    await sleep(Math.max(800, MAP_NAV_SETTLE_MS));

    const results = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('div[role="feed"] a[href*="/maps/place/"]'));
      const seen = new Set();

      return links
        .map((anchor) => {
          const href = anchor.href || '';
          const titleNode =
            anchor.querySelector('.qBF1Pd') ||
            anchor.querySelector('[aria-hidden="true"] .fontHeadlineSmall') ||
            anchor.querySelector('.fontHeadlineSmall');
          const metaNode = anchor.querySelector('.W4Efsd');
          const ratingNode = anchor.querySelector('.MW4etd');
          const title = (titleNode?.textContent || anchor.getAttribute('aria-label') || anchor.textContent || '').trim();
          const meta = (metaNode?.textContent || '').trim();
          const rating = (ratingNode?.textContent || '').trim();
          return { href, title, meta, rating };
        })
        .filter((item) => item.href)
        .filter((item) => {
          if (seen.has(item.href)) return false;
          seen.add(item.href);
          return true;
        });
    });

    return results
      .map((item) => {
        const coords = extractLatLng(item.href);
        return {
          ...item,
          lat: coords.lat ? Number(coords.lat) : null,
          lng: coords.lng ? Number(coords.lng) : null
        };
      })
      .slice(0, 20);
  } finally {
    if (page && !page.isClosed()) {
      try {
        await page.close();
      } catch (_) {}
    }
    await browser.close().catch(() => {});
  }
};

export {
  MAP_PAGE_TIMEOUT_MS,
  MAP_NAV_SETTLE_MS,
  extractLatLng,
  parseMapLink,
  searchGoogleMaps
};
