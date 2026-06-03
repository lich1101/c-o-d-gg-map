const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const RANK_BASE_OFFSET = Number.parseInt(process.env.RANK_BASE_OFFSET || '0', 10) || 0;
const RANK_PAGE_TIMEOUT_MS = Number.parseInt(process.env.RANK_PAGE_TIMEOUT_MS || '45000', 10) || 45000;
const RANK_NAV_SETTLE_MS = Number.parseInt(process.env.RANK_NAV_SETTLE_MS || '450', 10) || 450;
const RANK_CAPTCHA_POLL_MS = Number.parseInt(process.env.RANK_CAPTCHA_POLL_MS || '1000', 10) || 1000;
const RANK_CAPTCHA_RESULTS_TIMEOUT_MS =
  Number.parseInt(process.env.RANK_CAPTCHA_RESULTS_TIMEOUT_MS || '25000', 10) || 25000;

const BLOCKED_RESOURCE_TYPES = new Set(['image', 'media', 'font']);
const BLOCKED_URL_PARTS = ['doubleclick.net', 'googlesyndication.com', 'googleadservices.com', '/gen_204'];

const normalizeDomain = (value) => {
  if (!value) return '';
  let domain = String(value).trim().toLowerCase();
  domain = domain.replace(/^https?:\/\//i, '');
  domain = domain.replace(/^www\./i, '');
  domain = domain.split('/')[0];
  return domain;
};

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
  page.setDefaultTimeout(RANK_PAGE_TIMEOUT_MS);
  page.setDefaultNavigationTimeout(RANK_PAGE_TIMEOUT_MS);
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
  if (RANK_NAV_SETTLE_MS > 0) await sleep(RANK_NAV_SETTLE_MS);
};

const isCaptchaPage = async (page) => {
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
      const hasConsentText =
        bodyText.includes('before you continue to google') ||
        bodyText.includes('truoc khi ban tiep tuc') ||
        bodyText.includes('trước khi bạn tiếp tục');
      const hasConsentButton = Boolean(document.querySelector('form[action*="consent"], button[aria-label*="Accept all"]'));
      return {
        hasSorryUrl,
        hasConsentUrl,
        hasCaptchaTitle,
        hasCaptchaForm,
        hasUnusualText,
        hasConsentText,
        hasConsentButton,
        hasResults
      };
    });
    if (info.hasResults) return false;
    return (
      info.hasSorryUrl ||
      info.hasConsentUrl ||
      info.hasConsentText ||
      info.hasConsentButton ||
      info.hasCaptchaForm ||
      info.hasUnusualText ||
      info.hasCaptchaTitle
    );
  } catch (_) {
    return true;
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
  let blocked = await isCaptchaPage(page);
  if (!blocked) return;

  emit('captcha', {
    keyword: ctx.keyword,
    start: ctx.start,
    url: page.url()
  });

  try {
    await page.bringToFront();
  } catch (_) {}

  emit('log', { message: `Can giai CAPTCHA cho tu khoa "${ctx.keyword}" (start ${ctx.start}).` });

  let tries = 0;
  let resolvedLogged = false;
  while (!job.cancelled) {
    blocked = await isCaptchaPage(page);
    if (blocked) {
      await sleep(RANK_CAPTCHA_POLL_MS);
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

    const ready = await waitForSearchResults(page, RANK_CAPTCHA_RESULTS_TIMEOUT_MS);
    if (ready) {
      if (!resolvedLogged) {
        emit('log', { message: `Da giai CAPTCHA, tiep tuc quet start ${ctx.start}.` });
        resolvedLogged = true;
      }
      return;
    }

    tries += 1;
    if (tries % 2 === 0) {
      emit('log', { message: 'Chua thay ket qua sau CAPTCHA, dang doi them...' });
    }
    try {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForSearchSignal(page, 2000);
      if (RANK_NAV_SETTLE_MS > 0) await sleep(RANK_NAV_SETTLE_MS);
    } catch (_) {}
    await sleep(Math.max(600, Math.floor(RANK_CAPTCHA_POLL_MS * 0.8)));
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

const findDomainMatch = (results, domain, start) => {
  const target = normalizeDomain(domain);
  if (!target) return null;

  for (let i = 0; i < results.length; i += 1) {
    const item = results[i];
    if (!item?.href) continue;
    let host = '';
    try {
      const u = new URL(item.href);
      host = u.hostname.toLowerCase().replace(/^www\./, '');
    } catch (_) {
      continue;
    }
    if (host === target || host.endsWith(`.${target}`)) {
      const position = i + 1;
      const rank = start + position + RANK_BASE_OFFSET;
      return {
        rank,
        position,
        anchorText: item.title || '',
        url: item.href
      };
    }
  }
  return null;
};

const createRankChecker = ({ puppeteer, emit }) => {
  let currentJob = null;
  const MAX_EMPTY_RETRIES = 3;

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

  const stop = async () => {
    if (!currentJob) return;
    currentJob.cancelled = true;
    if (currentJob.browser) {
      try {
        await currentJob.browser.close();
      } catch (_) {}
    }
  };

  const start = async ({ domainId, domain, keywords, headful, supabase }) => {
    if (currentJob?.state === 'running') {
      const err = new Error('Dang co tien trinh dang chay.');
      err.code = 'RANK_RUNNING';
      throw err;
    }

    const job = {
      state: 'running',
      domainId,
      domain,
      keywords,
      headful,
      browser: null,
      captchaBrowser: null,
      cancelled: false,
      currentIndex: 0,
      total: keywords.length
    };
    currentJob = job;

    emit('status', {
      state: 'running',
      domainId,
      total: job.total,
      count: 0
    });

    const run = async () => {
      try {
        job.browser = await puppeteer.launch({
          headless: headful ? false : 'new',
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
        const ensureHeadfulPage = async () => {
          if (job.headful) {
            if (job.headfulPage && !job.headfulPage.isClosed()) return job.headfulPage;
            job.headfulPage = await job.browser.newPage();
            await configureSearchPage(job.headfulPage, { blockAssets: false });
            return job.headfulPage;
          }
          const browser = await ensureCaptchaBrowser();
          if (job.captchaPage && !job.captchaPage.isClosed()) return job.captchaPage;
          job.captchaPage = await browser.newPage();
          await configureSearchPage(job.captchaPage, { blockAssets: false });
          return job.captchaPage;
        };

        let globalUseHeadful = job.headful;
        for (let idx = 0; idx < job.keywords.length; idx += 1) {
          if (job.cancelled) break;
          const kw = job.keywords[idx];
          const keyword = kw.keyword;
          job.currentIndex = idx;

          emit('status', {
            state: 'running',
            domainId,
            total: job.total,
            count: idx,
            keyword
          });

          if (supabase) {
            await supabase
              .from('rank_keywords')
              .update({ status: 'checking' })
              .eq('id', kw.id)
              .throwOnError();
          }
          emit('item', {
            keywordId: kw.id,
            keyword,
            status: 'checking'
          });

          const starts = Array.from({ length: 10 }, (_, i) => i * 10);
          let match = null;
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
                page = await ensureHeadfulPage();
              } else {
                page = await job.browser.newPage();
                await configureSearchPage(page);
              }
              await navigateAndSettle(page, url);
              const hasCaptcha = await isCaptchaPage(page);
              let results = [];

              if (hasCaptcha) {
                hadCaptcha = true;
                if (!useHeadful) {
                  emit('log', { message: 'Dang chuyen sang che do mo cua so de giai CAPTCHA.' });
                  useHeadful = true;
                  globalUseHeadful = true;
                  if (page) {
                    try { await page.close(); } catch (_) {}
                  }
                  page = await ensureHeadfulPage();
                  await navigateAndSettle(page, url);
                }
                emit('status', { state: 'captcha', domainId, total: job.total, count: job.currentIndex });
                await waitForCaptchaClear(page, job, emit, { keyword, start, url });
                emit('status', { state: 'running', domainId, total: job.total, count: job.currentIndex, keyword });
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

              if (!job.cancelled) {
                const found = findDomainMatch(results || [], domain, start);
                if (found) {
                  match = found;
                  break;
                }
              }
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

          const payload = {
            rank: match?.rank ?? null,
            anchor_text: match?.anchorText || null,
            url: match?.url || null,
            status: match ? 'found' : 'not_found',
            last_checked_at: new Date().toISOString()
          };

          if (supabase) {
            await supabase
              .from('rank_keywords')
              .update(payload)
              .eq('id', kw.id)
              .throwOnError();
          }

          emit('item', {
            keywordId: kw.id,
            keyword,
            ...payload
          });

          emit('log', {
            message: match
              ? `Tim thay ${domain} o tu khoa "${keyword}" (rank ${payload.rank}).`
              : `Khong tim thay ${domain} o tu khoa "${keyword}".`
          });
          job.currentIndex = idx + 1;
          emit('status', {
            state: 'running',
            domainId,
            total: job.total,
            count: job.currentIndex
          });
        }

        if (job.cancelled) {
          job.state = 'cancelled';
          emit('status', { state: 'cancelled', domainId, total: job.total, count: job.currentIndex || 0 });
          emit('done', { cancelled: true });
        } else {
          job.state = 'done';
          emit('status', { state: 'done', domainId, total: job.total, count: job.total });
          emit('done', { cancelled: false });
        }
      } catch (err) {
        job.state = 'error';
        emit('log', { message: err?.message || 'Loi khong xac dinh.' });
        emit('status', { state: 'error', domainId, total: job.total, count: job.currentIndex || 0 });
      } finally {
        if (job.browser) {
          try {
            await job.browser.close();
          } catch (_) {}
        }
        if (job.headfulPage) {
          try {
            await job.headfulPage.close();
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

export { createRankChecker };
