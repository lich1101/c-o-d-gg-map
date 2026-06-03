import express from 'express';
import { createRankChecker } from './checker.js';

const normalizeDomain = (value) => {
  if (!value) return '';
  let domain = String(value).trim().toLowerCase();
  domain = domain.replace(/^https?:\/\//i, '');
  domain = domain.replace(/^www\./i, '');
  domain = domain.split('/')[0];
  return domain;
};

const createRankRouter = ({ puppeteer, supabase, broadcast }) => {
  const router = express.Router();
  const emit = (type, payload) => broadcast(`rank_${type}`, payload);
  const checker = createRankChecker({ puppeteer, emit });
  const mapDbError = (err, fallback) => {
    const msg = String(err?.message || '').trim();
    const lower = msg.toLowerCase();
    if (lower.includes('fetch failed') || lower.includes('enotfound') || lower.includes('econnrefused')) {
      return 'Khong ket noi duoc Supabase. Kiem tra SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY trong .env.';
    }
    return msg || fallback;
  };

  const ensureSupabase = (res) => {
    if (!supabase) {
      res.status(400).json({ error: 'Supabase chua duoc cau hinh.' });
      return null;
    }
    return supabase;
  };

  router.get('/domains', async (req, res) => {
    const db = ensureSupabase(res);
    if (!db) return;
    try {
      const { data } = await db
        .from('rank_domains')
        .select('id,name,domain,created_at')
        .order('created_at', { ascending: true })
        .throwOnError();
      res.json({ items: data || [] });
    } catch (err) {
      res.status(500).json({ error: mapDbError(err, 'Khong the lay danh sach domain.') });
    }
  });

  router.post('/domains', async (req, res) => {
    const db = ensureSupabase(res);
    if (!db) return;
    const name = String(req.body?.name || '').trim();
    const domain = normalizeDomain(req.body?.domain || '');
    if (!name || !domain) {
      return res.status(400).json({ error: 'Can name va domain.' });
    }
    try {
      const { data } = await db
        .from('rank_domains')
        .insert({ name, domain })
        .select('id,name,domain,created_at')
        .single()
        .throwOnError();
      res.json({ item: data });
    } catch (err) {
      res.status(500).json({ error: mapDbError(err, 'Khong the tao domain.') });
    }
  });

  router.get('/domains/:id/keywords', async (req, res) => {
    const db = ensureSupabase(res);
    if (!db) return;
    const domainId = req.params.id;
    try {
      const { data } = await db
        .from('rank_keywords')
        .select('id,keyword,rank,anchor_text,url,status,last_checked_at,created_at')
        .eq('domain_id', domainId)
        .order('created_at', { ascending: true })
        .throwOnError();
      res.json({ items: data || [] });
    } catch (err) {
      res.status(500).json({ error: mapDbError(err, 'Khong the lay tu khoa.') });
    }
  });

  router.post('/domains/:id/keywords', async (req, res) => {
    const db = ensureSupabase(res);
    if (!db) return;
    const domainId = req.params.id;
    const raw = Array.isArray(req.body?.keywords) ? req.body.keywords : [];
    const items = raw
      .map((kw) => String(kw || '').trim())
      .filter(Boolean);
    if (!items.length) {
      return res.status(400).json({ error: 'Danh sach tu khoa trong.' });
    }
    const rows = items.map((keyword) => ({
      domain_id: domainId,
      keyword,
      status: 'queued'
    }));
    try {
      await db.from('rank_keywords').insert(rows).throwOnError();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: mapDbError(err, 'Khong the them tu khoa.') });
    }
  });

  router.post('/run', async (req, res) => {
    const db = ensureSupabase(res);
    if (!db) return;
    const domainId = String(req.body?.domainId || '').trim();
    const headful = Boolean(req.body?.headful);
    const keywordIds = Array.isArray(req.body?.keywordIds) ? req.body.keywordIds.filter(Boolean) : [];
    if (!domainId) {
      return res.status(400).json({ error: 'Can domainId.' });
    }
    if (!keywordIds.length) {
      return res.status(400).json({ error: 'Hay chon tu khoa can quet.' });
    }
    try {
      const { data: domain } = await db
        .from('rank_domains')
        .select('id,domain')
        .eq('id', domainId)
        .single()
        .throwOnError();

      let keywordQuery = db
        .from('rank_keywords')
        .select('id,keyword')
        .eq('domain_id', domainId)
        .order('created_at', { ascending: true });
      if (keywordIds.length) {
        keywordQuery = keywordQuery.in('id', keywordIds);
      }
      const { data: keywords } = await keywordQuery.throwOnError();

      if (!keywords?.length) {
        return res.status(400).json({ error: 'Chua co tu khoa de quet.' });
      }

      const statusUpdate = db.from('rank_keywords').update({ status: 'queued' });
      if (keywordIds.length) {
        await statusUpdate.in('id', keywordIds).throwOnError();
      } else {
        await statusUpdate.eq('domain_id', domainId).throwOnError();
      }

      await checker.start({
        domainId: domain.id,
        domain: domain.domain,
        keywords,
        headful,
        supabase: db
      });

      res.json({ ok: true });
    } catch (err) {
      if (err?.code === 'RANK_RUNNING') {
        return res.status(409).json({ error: 'Dang co tien trinh dang chay.' });
      }
      res.status(500).json({ error: mapDbError(err, 'Khong the bat dau.') });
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

  router.get('/status', (req, res) => {
    const job = checker.getJob();
    if (!job) return res.json({ state: 'idle' });
    res.json({
      state: job.state,
      domainId: job.domainId,
      total: job.total,
      count: job.currentIndex || 0
    });
  });

  return router;
};

export { createRankRouter };
