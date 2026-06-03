import express from 'express';
import { createGetUrlChecker } from './checker.js';
import { parseCookies } from '../auth.js';

const createGetUrlRouter = ({ puppeteer, broadcast, sessionCookie }) => {
  const router = express.Router();
  const emit = (type, payload) => broadcast(`geturl_${type}`, payload);

  const store = (() => {
    const map = new Map();
    return {
      get(sessionId) {
        if (!sessionId) return [];
        if (!map.has(sessionId)) map.set(sessionId, []);
        return map.get(sessionId);
      },
      append(sessionId, item) {
        if (!sessionId) return;
        const list = this.get(sessionId);
        list.push(item);
      },
      clear(sessionId) {
        if (!sessionId) return;
        map.set(sessionId, []);
      }
    };
  })();

  const checker = createGetUrlChecker({ puppeteer, emit, store });

  const getSessionId = (req) => {
    const cookies = parseCookies(req);
    return cookies[sessionCookie] || null;
  };

  router.get('/results', (req, res) => {
    const sessionId = getSessionId(req);
    const items = store.get(sessionId);
    res.json({ items });
  });

  router.post('/clear', (req, res) => {
    const sessionId = getSessionId(req);
    store.clear(sessionId);
    res.json({ ok: true });
  });

  router.get('/status', (req, res) => {
    const job = checker.getJob();
    if (!job) return res.json({ state: 'idle' });
    res.json({
      state: job.state,
      total: job.total,
      count: job.currentIndex || 0
    });
  });

  router.post('/run', async (req, res) => {
    const keywords = Array.isArray(req.body?.keywords) ? req.body.keywords : [];
    const excludeList = Array.isArray(req.body?.excludeList) ? req.body.excludeList : [];
    const topUrl = Number.parseInt(req.body?.topUrl, 10);

    if (!keywords.length) {
      return res.status(400).json({ error: 'Can danh sach tu khoa.' });
    }
    if (!Number.isFinite(topUrl) || topUrl <= 0) {
      return res.status(400).json({ error: 'Top URL khong hop le.' });
    }

    try {
      const sessionId = getSessionId(req);
      await checker.start({
        keywords,
        excludeList,
        topUrl,
        sessionId
      });
      res.json({ ok: true });
    } catch (err) {
      if (err?.code === 'GETURL_RUNNING') {
        return res.status(409).json({ error: 'Dang co tien trinh dang chay.' });
      }
      res.status(500).json({ error: err?.message || 'Khong the bat dau.' });
    }
  });

  router.post('/stop', async (req, res) => {
    try {
      await checker.stop();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err?.message || 'Khong the dung.' });
    }
  });

  return router;
};

export { createGetUrlRouter };
