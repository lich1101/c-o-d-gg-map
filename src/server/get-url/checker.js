const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GETURL_PAGE_TIMEOUT_MS = Number.parseInt(process.env.GETURL_PAGE_TIMEOUT_MS || '45000', 10) || 45000;
const GETURL_NAV_SETTLE_MS = Number.parseInt(process.env.GETURL_NAV_SETTLE_MS || '450', 10) || 450;
const GETURL_CAPTCHA_POLL_MS = Number.parseInt(process.env.GETURL_CAPTCHA_POLL_MS || '1000', 10) || 1000;
const GETURL_CAPTCHA_RESULTS_TIMEOUT_MS =
  Number.parseInt(process.env.GETURL_CAPTCHA_RESULTS_TIMEOUT_MS || '25000', 10) || 25000;

const BLOCKED_RESOURCE_TYPES = new Set(['image', 'media', 'font']);
const BLOCKED_URL_PARTS = ['doubleclick.net', 'googlesyndication.com', 'googleadservices.com', '/gen_204'];

const buildSearchUrl = (keyword, start) => {
  const url = new URL('https://www.google.com/search');
  url.searchParams.set('q', keyword);
  url.searchParams.set('num', '10');
  url.searchParams.set('start', String(start));
  url.searchParams.set('hl', 'vi');
  return url.toString();
};

const configureSearchPage = async (page, { blockAssets = true } = {}) => {
  if (!page || page.__searchConfigured) return;
  page.__searchConfigured = true;
  page.setDefaultTimeout(GETURL_PAGE_TIMEOUT_MS);
  page.setDefaultNavigationTimeout(GETURL_PAGE_TIMEOUT_MS);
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
      if (BLOCKED_RESOURCE_TYPES.has(type) || BLOCKED_URL_PARTS.some((part) => url.includes(part))) {
        req.abort();
      } else {
        req.continue();
      }
    } catch (_) {
      try { req.continue(); } catch (_) {}
    }
  });
};

const waitForSearchSignal = async (page, timeoutMs = 3000) => {
  try {
    await page.waitForFunction(
      () => {
        const title = (document.title || '').toLowerCase();
        const href = (window.location.href || '').toLowerCase();
        const blocked =
          href.includes('/sorry/') ||
          href.includes('consent.google.com') ||
          title.includes('captcha') ||
          title.includes('sorry') ||
          Boolean(document.querySelector('input[name="captcha"], form#captcha-form, #captcha-form'));
        const hasResults = Boolean(document.querySelector('#search')) &&
          Boolean(document.querySelector('div.g, div.MjjYud'));
        return blocked || hasResults;
      },
      { timeout: timeoutMs }
    );
  } catch (_) {}
};

const navigateAndSettle = async (page, url) => {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForSearchSignal(page);
  if (GETURL_NAV_SETTLE_MS > 0) await sleep(GETURL_NAV_SETTLE_MS);
};

const normalizeExcludeList = (list) =>
  list
    .map((item) => String(item || '').trim().toLowerCase())
    .filter(Boolean);

const shouldExclude = (url, excludes) => {
  if (!url || !excludes.length) return false;
  const lower = String(url).toLowerCase();
  return excludes.some((ex) => lower.includes(ex));
};

const detectBlockInfo = async (page) => {
  try {
    const info = await page.evaluate(() => {
      const title = (document.title || '').toLowerCase();
      const href = (window.location.href || '').toLowerCase();
      const hasSorryUrl = href.includes('/sorry/');
      const hasConsentUrl = href.includes('consent.google.com');
      const hasCaptchaTitle = title.includes('captcha') || title.includes('sorry');
      const hasCaptchaForm = Boolean(document.querySelector('input[name="captcha"], form#captcha-form, #captcha-form'));
      const hasResults = Boolean(document.querySelector('#search')) &&
        Boolean(document.querySelector('div.g, div.MjjYud'));
      const bodyText = (document.body?.innerText || '').toLowerCase();
      const hasUnusualText =
        bodyText.includes('our systems have detected unusual traffic') ||
        bodyText.includes('unusual traffic from your computer');
      return {
        title,
        href,
        hasSorryUrl,
        hasConsentUrl,
        hasCaptchaTitle,
        hasCaptchaForm,
        hasUnusualText,
        hasResults
      };
    });
    const blocked =
      !info.hasResults &&
      (info.hasSorryUrl || info.hasConsentUrl || info.hasCaptchaForm || info.hasUnusualText || info.hasCaptchaTitle);
    return { blocked, info };
  } catch (err) {
    return {
      blocked: true,
      info: {
        error: err?.message || 'evaluate_failed'
      }
    };
  }
};

const waitForSearchResults = async (page, timeoutMs = 15000) => {
  try {
    await page.waitForFunction(
      () => {
        const hasResults = Boolean(document.querySelector('#search')) &&
          Boolean(document.querySelector('div.g, div.MjjYud'));
        return hasResults;
      },
      { timeout: timeoutMs }
    );
    return true;
  } catch (_) {
    return false;
  }
};

const isTargetSearchUrl = (currentUrl, targetUrl) => {
  try {
    if (!currentUrl || !targetUrl) return false;
    const current = new URL(currentUrl);
    const target = new URL(targetUrl);
    if (current.pathname !== '/search') return false;
    const currentStart = Number.parseInt(current.searchParams.get('start') || '0', 10) || 0;
    const targetStart = Number.parseInt(target.searchParams.get('start') || '0', 10) || 0;
    if (currentStart !== targetStart) return false;
    const currentQ = (current.searchParams.get('q') || '').trim();
    const targetQ = (target.searchParams.get('q') || '').trim();
    if (currentQ && targetQ && currentQ !== targetQ) return false;
    return true;
  } catch (_) {
    return false;
  }
};

const waitForCaptchaClear = async (page, job, emit, ctx) => {
  let check = await detectBlockInfo(page);
  if (!check.blocked) return;

  emit('status', {
    state: 'captcha',
    total: job.total,
    count: job.currentIndex,
    keyword: ctx.keyword
  });

  emit('captcha', {
    keyword: ctx.keyword,
    start: ctx.start,
    url: page.url()
  });

  emit('log', { message: `Can giai CAPTCHA cho tu khoa "${ctx.keyword}" (start ${ctx.start}).` });

  try {
    await page.bringToFront();
  } catch (_) {}

  let tries = 0;
  let resolvedLogged = false;
  while (!job.cancelled) {
    check = await detectBlockInfo(page);
    if (check.blocked) {
      await sleep(GETURL_CAPTCHA_POLL_MS);
      continue;
    }

    const currentUrl = page.url() || '';
    const targetUrl = ctx.url || '';
    const shouldGoto = !isTargetSearchUrl(currentUrl, targetUrl);
    if (shouldGoto && ctx.url) {
      try {
        await navigateAndSettle(page, ctx.url);
      } catch (_) {}
    }

    const ready = await waitForSearchResults(page, GETURL_CAPTCHA_RESULTS_TIMEOUT_MS);
    if (ready) {
      if (!resolvedLogged) {
        emit('log', { message: `Da giai CAPTCHA, tiep tuc quet start ${ctx.start}.` });
        resolvedLogged = true;
      }
      emit('status', {
        state: 'running',
        total: job.total,
        count: job.currentIndex,
        keyword: ctx.keyword
      });
      return;
    }

    tries += 1;
    if (tries % 2 === 0) {
      emit('log', { message: 'Chua thay ket qua sau CAPTCHA, dang doi them...' });
    }
    try {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForSearchSignal(page, 2000);
      if (GETURL_NAV_SETTLE_MS > 0) await sleep(GETURL_NAV_SETTLE_MS);
    } catch (_) {}
    await sleep(Math.max(600, Math.floor(GETURL_CAPTCHA_POLL_MS * 0.8)));
  }
};

const extractResults = async (page) => {
  return page.evaluate(() => {
    const results = [];
    const blocks = Array.from(document.querySelectorAll('div.g, div.MjjYud'));

    const normalizeUrl = (href) => {
      if (!href) return '';
      try {
        const u = new URL(href, window.location.origin);
        if (u.hostname === 'www.google.com' && u.pathname === '/url') {
          const q = u.searchParams.get('q');
          if (q) return q;
        }
        return u.toString();
      } catch (_) {
        return href;
      }
    };

    for (const block of blocks) {
      const titleEl = block.querySelector('h3');
      const linkEl = block.querySelector('a');
      const title = (titleEl?.textContent || linkEl?.textContent || '').trim();
      const href = normalizeUrl(linkEl?.getAttribute('href') || linkEl?.href || '');
      if (!href || !title) continue;
      if (href.includes('google.com/aclk')) continue;
      results.push({ href, title });
    }

    return results;
  });
};

const closeInitialBlankPages = async (browser) => {
  if (!browser) return;
  try {
    const pages = await browser.pages();
    for (const p of pages) {
      const url = p.url();
      if (!url || url === 'about:blank') {
        try {
          await p.close();
        } catch (_) {}
      }
    }
  } catch (_) {}
};

const createGetUrlChecker = ({ puppeteer, emit, store }) => {
  let currentJob = null;
  const MAX_EMPTY_RETRIES = 3;

  const stop = async () => {
    if (!currentJob) return;
    currentJob.cancelled = true;
    if (currentJob.browser) {
      try {
        await currentJob.browser.close();
      } catch (_) {}
    }
    if (currentJob.captchaBrowser) {
      try {
        await currentJob.captchaBrowser.close();
      } catch (_) {}
    }
  };

  const start = async ({ keywords, excludeList, topUrl, sessionId }) => {
    if (currentJob?.state === 'running') {
      const err = new Error('Dang co tien trinh dang chay.');
      err.code = 'GETURL_RUNNING';
      throw err;
    }

    const job = {
      state: 'running',
      keywords,
      excludeList: normalizeExcludeList(excludeList || []),
      topUrl,
      browser: null,
      captchaBrowser: null,
      cancelled: false,
      currentIndex: 0,
      total: keywords.length,
      sessionId
    };
    currentJob = job;

    emit('status', { state: 'running', total: job.total, count: 0 });

    const run = async () => {
      try {
        job.browser = await puppeteer.launch({
          headless: 'new',
          args: ['--no-sandbox', '--disable-setuid-sandbox'],
          defaultViewport: { width: 1280, height: 800 }
        });
        await closeInitialBlankPages(job.browser);

        const ensureCaptchaBrowser = async () => {
          if (job.captchaBrowser && job.captchaBrowser.connected) return job.captchaBrowser;
          job.captchaBrowser = await puppeteer.launch({
            headless: false,
            args: ['--no-sandbox', '--disable-setuid-sandbox'],
            defaultViewport: { width: 1280, height: 800 }
          });
          await closeInitialBlankPages(job.captchaBrowser);
          return job.captchaBrowser;
        };
        const ensureCaptchaPage = async () => {
          const browser = await ensureCaptchaBrowser();
          if (job.captchaPage && !job.captchaPage.isClosed()) return job.captchaPage;
          job.captchaPage = await browser.newPage();
          await configureSearchPage(job.captchaPage, { blockAssets: false });
          return job.captchaPage;
        };

        let globalUseHeadful = false;
        for (let idx = 0; idx < job.keywords.length; idx += 1) {
          if (job.cancelled) break;
          const keyword = job.keywords[idx];
          job.currentIndex = idx;

          emit('status', { state: 'running', total: job.total, count: idx, keyword });

          const pagesNeeded = Math.max(1, Math.ceil(job.topUrl / 10));
          const starts = Array.from({ length: pagesNeeded }, (_, i) => i * 10);
          let collected = 0;
          let useHeadful = globalUseHeadful;

          let startIndex = 0;
          let emptyRetries = 0;
          while (startIndex < starts.length) {
            if (job.cancelled) break;
            const start = starts[startIndex];
            let page = null;
            const url = buildSearchUrl(keyword, start);
            let hadCaptcha = false;
            let repeatStart = false;
            try {
              emit('log', { message: `Dang quet "${keyword}" start ${start}...` });
              if (useHeadful) {
                page = await ensureCaptchaPage();
              } else {
                page = await job.browser.newPage();
                await configureSearchPage(page);
              }
              await navigateAndSettle(page, url);

              const captchaCheck = await detectBlockInfo(page);
              const hasCaptcha = captchaCheck.blocked;
              let results = [];
              if (hasCaptcha) {
                hadCaptcha = true;
                if (captchaCheck.info?.error) {
                  emit('log', { message: `Khong the kiem tra CAPTCHA (${captchaCheck.info.error}). Dang doi...` });
                } else if (captchaCheck.info) {
                  emit('log', {
                    message: `Phat hien chan (captcha/consent). href=${captchaCheck.info.href} title=${captchaCheck.info.title}`
                  });
                }
                if (!useHeadful) {
                  emit('log', { message: 'Dang chuyen sang che do mo cua so de giai CAPTCHA.' });
                  useHeadful = true;
                  globalUseHeadful = true;
                  if (page) {
                    try { await page.close(); } catch (_) {}
                  }
                  page = await ensureCaptchaPage();
                  await navigateAndSettle(page, url);
                }
                await waitForCaptchaClear(page, job, emit, { keyword, start, url });
                if (!job.cancelled) {
                  results = await extractResults(page);
                }
              } else {
                results = await extractResults(page);
              }

              if (!job.cancelled && hadCaptcha && (!results || results.length === 0)) {
                emptyRetries += 1;
                if (emptyRetries <= MAX_EMPTY_RETRIES) {
                  emit('log', { message: `Chua co ket qua cho start ${start}, thu lai (${emptyRetries}/${MAX_EMPTY_RETRIES})...` });
                  repeatStart = true;
                } else {
                  emit('log', { message: `Van khong co ket qua cho start ${start}. Chuyen sang trang tiep theo.` });
                  emptyRetries = 0;
                }
              } else {
                emptyRetries = 0;
              }

              for (const item of results) {
                if (job.cancelled) break;
                if (shouldExclude(item.href, job.excludeList)) continue;
                const anchor = item.title || '';
                const row = {
                  keyword,
                  url: item.href,
                  anchor_text: anchor,
                  char_count: anchor.length
                };
                store.append(job.sessionId, row);
                emit('item', row);
                collected += 1;
                if (collected >= job.topUrl) break;
              }
              if (collected >= job.topUrl) break;
            } catch (err) {
              emit('log', { message: `Loi khi quet "${keyword}" (start ${start}): ${err.message}` });
            } finally {
              if (page && !useHeadful) {
                try {
                  await page.close();
                } catch (_) {}
              }
            }
            if (repeatStart) continue;
            startIndex += 1;
          }
          job.currentIndex = idx + 1;
          emit('status', { state: 'running', total: job.total, count: job.currentIndex });
        }

        if (job.cancelled) {
          job.state = 'cancelled';
          emit('status', { state: 'cancelled', total: job.total, count: job.currentIndex || 0 });
          emit('done', { cancelled: true });
        } else {
          job.state = 'done';
          emit('status', { state: 'done', total: job.total, count: job.total });
          emit('done', { cancelled: false });
        }
      } catch (err) {
        job.state = 'error';
        emit('log', { message: err?.message || 'Loi khong xac dinh.' });
        emit('status', { state: 'error', total: job.total, count: job.currentIndex || 0 });
      } finally {
        if (job.browser) {
          try {
            await job.browser.close();
          } catch (_) {}
        }
        if (job.captchaPage) {
          try {
            await job.captchaPage.close();
          } catch (_) {}
        }
        if (job.captchaBrowser) {
          try {
            await job.captchaBrowser.close();
          } catch (_) {}
        }
      }
    };

    run().catch(() => {});
    return job;
  };

  const getJob = () => currentJob;

  return { start, stop, getJob };
};

export { createGetUrlChecker };
