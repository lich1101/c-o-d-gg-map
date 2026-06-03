import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import puppeteer from 'puppeteer-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';

puppeteer.use(StealthPlugin());

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(ROOT_DIR, 'output', 'google-maps-dom-inspection.json');

const targetUrl =
  process.argv[2] ||
  'https://www.google.com/maps/search/qu%C3%A1n+n%C6%B0%E1%BB%9Bng/@20.9989929,105.8161926,17z';
const clickMode = process.argv[3] || 'anchor-dom';
const blockMode = process.argv[4] || 'none';
const SCREENSHOT_PATH = path.join(ROOT_DIR, 'output', `google-maps-dom-inspection-${clickMode}-${blockMode}.png`);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const inspectPage = async (page) => {
  return page.evaluate(() => {
    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const visibleText = (selectors, root = document) => {
      for (const selector of selectors) {
        const nodes = Array.from(root.querySelectorAll(selector));
        for (const node of nodes) {
          const text = node.textContent?.trim() || '';
          if (isVisible(node) && text) return text;
        }
      }
      return '';
    };

    const cards = Array.from(document.querySelectorAll('div[role="article"]'))
      .filter((node) => isVisible(node))
      .slice(0, 5)
      .map((card) => {
        const link = card.querySelector('a[href*="/maps/place/"]');
        const title =
          visibleText(['.qBF1Pd', '.fontHeadlineSmall'], card) ||
          link?.getAttribute('aria-label') ||
          '';
        const rating = visibleText(['.MW4etd', '.e4rVHe .MW4etd'], card);
        const rows = Array.from(card.querySelectorAll('.W4Efsd'))
          .filter((node) => isVisible(node))
          .map((node) => (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim())
          .filter(Boolean);
        return {
          href: link?.href || '',
          title,
          rating,
          rows,
          className: card.className || ''
        };
      });

    const detailTitle = visibleText(['h1.DUwDvf', 'h1.fontHeadlineLarge', 'h1[role="heading"]']);
    const detailAddress = visibleText([
      '[data-item-id="address"]',
      'button[data-item-id="address"]',
      'button[aria-label*="Sao chép địa chỉ"]',
      'button[aria-label*="Copy address"]'
    ]);

    const detailSnippet = (() => {
      const titleNode = Array.from(document.querySelectorAll('h1.DUwDvf, h1.fontHeadlineLarge, h1[role="heading"]')).find((node) =>
        isVisible(node)
      );
      const container = titleNode?.closest('[role="main"]') || titleNode?.parentElement;
      return container?.outerHTML?.slice(0, 5000) || '';
    })();

    const visibleCloseButtons = Array.from(document.querySelectorAll('button, [role="button"]'))
      .filter((node) => isVisible(node))
      .map((node) => node.getAttribute('aria-label') || node.textContent || '')
      .filter(Boolean)
      .filter((text) => /close|đóng/i.test(text))
      .slice(0, 10);

    return {
      url: location.href,
      feedLinkCount: document.querySelectorAll('div[role="feed"] a[href*="/maps/place/"]').length,
      articleCount: document.querySelectorAll('div[role="article"]').length,
      visibleArticleCount: Array.from(document.querySelectorAll('div[role="article"]')).filter((node) => isVisible(node)).length,
      titleSelectorCount: document.querySelectorAll('h1.DUwDvf, h1.fontHeadlineLarge, h1[role="heading"]').length,
      addressSelectorCount: document.querySelectorAll('[data-item-id="address"], button[data-item-id="address"]').length,
      detailTitle,
      detailAddress,
      visibleCloseButtons,
      cards,
      detailSnippet,
      bodySnippet: document.body.innerHTML.slice(0, 12000)
    };
  });
};

const browser = await puppeteer.launch({
  headless: 'new',
  defaultViewport: { width: 1440, height: 960 }
});

try {
  const page = await browser.newPage();
  if (blockMode === 'legacy-block') {
    const blockedTypes = new Set(['font', 'media']);
    const blockedUrlParts = ['doubleclick.net', 'googlesyndication.com', 'googleadservices.com', '/gen_204'];
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const type = req.resourceType();
      const url = req.url().toLowerCase();
      if (blockedTypes.has(type) || blockedUrlParts.some((part) => url.includes(part))) {
        req.abort();
      } else {
        req.continue();
      }
    });
  }
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await wait(5000);

  const beforeClick = await inspectPage(page);

  const clicked = await (async () => {
    if (clickMode === 'anchor-dom') {
      return page.evaluate(() => {
        const link = document.querySelector('div[role="feed"] a[href*="/maps/place/"]');
        if (!link) return false;
        link.scrollIntoView({ block: 'center' });
        link.click();
        return true;
      });
    }

    if (clickMode === 'card-dom') {
      return page.evaluate(() => {
        const link = document.querySelector('div[role="feed"] a[href*="/maps/place/"]');
        const card = link?.closest('div[role="article"]');
        if (!card) return false;
        card.scrollIntoView({ block: 'center' });
        card.click();
        return true;
      });
    }

    if (clickMode === 'card-handle') {
      const card = await page.$('div[role="feed"] div[role="article"]');
      if (!card) return false;
      await card.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      await wait(400);
      await card.click({ delay: 60 });
      return true;
    }

    throw new Error(`Unsupported click mode: ${clickMode}`);
  })();

  if (clicked) {
    await wait(6000);
  }

  const afterClick = await inspectPage(page);
  await page.screenshot({ path: SCREENSHOT_PATH, fullPage: true });

  const result = {
    targetUrl,
    clickMode,
    blockMode,
    clicked,
    capturedAt: new Date().toISOString(),
    beforeClick,
    afterClick
  };

  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await fs.writeFile(OUTPUT_PATH, `${JSON.stringify(result, null, 2)}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        output: OUTPUT_PATH,
        screenshot: SCREENSHOT_PATH,
        clicked,
        beforeClick: {
          url: beforeClick.url,
          feedLinkCount: beforeClick.feedLinkCount,
          visibleArticleCount: beforeClick.visibleArticleCount,
          detailTitle: beforeClick.detailTitle
        },
        afterClick: {
          url: afterClick.url,
          feedLinkCount: afterClick.feedLinkCount,
          visibleArticleCount: afterClick.visibleArticleCount,
          detailTitle: afterClick.detailTitle,
          detailAddress: afterClick.detailAddress,
          visibleCloseButtons: afterClick.visibleCloseButtons
        }
      },
      null,
      2
    )
  );
} finally {
  await browser.close().catch(() => {});
}
