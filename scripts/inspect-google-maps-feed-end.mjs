import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import puppeteer from 'puppeteer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(ROOT_DIR, 'output', 'google-maps-feed-end-phrases.json');

const targetUrl =
  process.argv[2] ||
  'https://www.google.com/maps/search/qu%C3%A1n+n%C6%B0%E1%BB%9Bng/@21.028511,105.804817,14z';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const scrollFeedOnce = async (page) => {
  await page.evaluate(() => {
    const feed = document.querySelector('div[role="feed"]');
    if (!feed) return;
    feed.scrollBy(0, feed.scrollHeight);
    const parent = feed.closest('[style*="overflow"]') || feed.parentElement;
    if (parent && parent.scrollHeight > parent.clientHeight) {
      parent.scrollTop = parent.scrollHeight;
    }
  });
  await wait(400);
};

const collectFeedSignals = async (page) =>
  page.evaluate(() => {
    const feed = document.querySelector('div[role="feed"]');
    const feedText = feed?.innerText || '';
    const bodyText = document.body?.innerText || '';

    const candidates = [];
    const pushLines = (source, label) => {
      String(source || '')
        .split('\n')
        .map((line) => line.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .forEach((line) => {
          const lower = line.toLowerCase();
          if (
            /end|hết|cuối|không còn|no more|reached|xem hết|đã xem|nữa/.test(lower) &&
            line.length < 180
          ) {
            candidates.push({ label, line });
          }
        });
    };

    pushLines(feedText, 'feed');
    pushLines(bodyText, 'body');

    const visibleEndNodes = [];
    const root = feed || document.body;
    for (const node of root.querySelectorAll('span, div, p')) {
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length > 180) continue;
      const lower = text.toLowerCase();
      if (!/end|hết|cuối|không còn|no more|reached|xem hết|đã xem|nữa/.test(lower)) continue;
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      visibleEndNodes.push(text);
    }

    return {
      linkCount: document.querySelectorAll('div[role="feed"] a[href*="/maps/place/"]').length,
      feedSnippet: feedText.slice(-1200),
      candidates: [...new Map(candidates.map((item) => [item.line, item])).values()],
      visibleEndNodes: [...new Set(visibleEndNodes)].slice(0, 30)
    };
  });

const browser = await puppeteer.launch({
  headless: 'new',
  defaultViewport: { width: 1440, height: 960 },
  args: ['--no-sandbox', '--disable-setuid-sandbox']
});

try {
  const page = await browser.newPage();
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await wait(5000);

  const timeline = [];
  let lastCount = 0;
  let stagnant = 0;

  for (let step = 0; step < 80; step += 1) {
    const snapshot = await collectFeedSignals(page);
    timeline.push({ step, ...snapshot });

    if (snapshot.linkCount === lastCount) stagnant += 1;
    else {
      stagnant = 0;
      lastCount = snapshot.linkCount;
    }

    const endLike = snapshot.candidates.length > 0 || snapshot.visibleEndNodes.length > 0;
    if (endLike && stagnant >= 2) break;
    if (stagnant >= 8) break;

    await scrollFeedOnce(page);
  }

  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await fs.writeFile(OUTPUT_PATH, `${JSON.stringify({ targetUrl, timeline }, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({ output: OUTPUT_PATH, last: timeline[timeline.length - 1] }, null, 2));
} finally {
  await browser.close().catch(() => {});
}
