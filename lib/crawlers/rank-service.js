import 'server-only';

import { prisma } from '../db.js';
import { startTrackedJob, updateTrackedJob, finishTrackedJob, getSnapshot } from '../jobs.js';
import { getPuppeteer } from './browser.js';
import { createRankChecker } from '../../src/server/rank/checker.js';

const globalRank = globalThis.__ggmRankService || {
  instances: new Map()
};
globalThis.__ggmRankService = globalRank;

const FEATURE_KEY = 'rankChecker';

const normalizeDomain = (value) => {
  if (!value) return '';
  return String(value).trim().toLowerCase().replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0];
};

const getOrCreateInstance = (userId) => {
  if (globalRank.instances.has(userId)) {
    return globalRank.instances.get(userId);
  }

  const checker = createRankChecker({
    puppeteer: getPuppeteer(),
    emit: async (type, payload) => {
      const active = globalRank.instances.get(userId);
      const domainId = active?.context?.domainId || null;
      const previous = await getSnapshot(userId, FEATURE_KEY);
      const logs = Array.isArray(previous.logs) ? previous.logs.slice(-119) : [];

      if (type === 'log') {
        logs.push(payload.message);
        await updateTrackedJob({ userId, featureKey: FEATURE_KEY, patch: { logs } });
        return;
      }

      if (type === 'status') {
        const next = {
          state: payload.state || 'idle',
          domainId: payload.domainId || domainId,
          total: payload.total || 0,
          count: payload.count || 0,
          keyword: payload.keyword || null,
          logs
        };
        await updateTrackedJob({ userId, featureKey: FEATURE_KEY, patch: next });
        if (['done', 'cancelled', 'error'].includes(String(payload.state || '').toLowerCase())) {
          await finishTrackedJob({
            userId,
            featureKey: FEATURE_KEY,
            state:
              String(payload.state || '').toLowerCase() === 'done'
                ? 'DONE'
                : String(payload.state || '').toLowerCase() === 'cancelled'
                  ? 'CANCELLED'
                  : 'ERROR',
            patch: next
          });
          globalRank.instances.delete(userId);
        }
        return;
      }

      if (type === 'item' && payload.keywordId) {
        await prisma.rankKeyword.update({
          where: { id: payload.keywordId },
          data: {
            rank: Number.isFinite(payload.rank) ? payload.rank : payload.rank ?? null,
            anchorText: payload.anchor_text || null,
            url: payload.url || null,
            status: payload.status || 'checking',
            lastCheckedAt: payload.last_checked_at ? new Date(payload.last_checked_at) : undefined
          }
        }).catch(() => {});
        return;
      }

      if (type === 'done') {
        const state = payload.cancelled ? 'CANCELLED' : 'DONE';
        await finishTrackedJob({ userId, featureKey: FEATURE_KEY, state, patch: { ...(await getSnapshot(userId, FEATURE_KEY)) } });
        globalRank.instances.delete(userId);
      }
    }
  });

  const instance = {
    checker,
    context: null
  };
  globalRank.instances.set(userId, instance);
  return instance;
};

const listDomains = async () => prisma.rankDomain.findMany({ orderBy: { createdAt: 'asc' } });

const createDomain = async ({ name, domain }) => {
  return prisma.rankDomain.create({
    data: {
      name,
      domain: normalizeDomain(domain)
    }
  });
};

const listKeywords = async (domainId) => prisma.rankKeyword.findMany({
  where: { domainId },
  orderBy: { createdAt: 'asc' }
});

const addKeywords = async (domainId, keywords) => {
  if (!keywords.length) return;
  await prisma.rankKeyword.createMany({
    data: keywords.map((keyword) => ({ domainId, keyword, status: 'queued' }))
  });
};

const startRankRun = async ({ userId, domainId, keywordIds, headful }) => {
  const domain = await prisma.rankDomain.findUnique({ where: { id: domainId } });
  if (!domain) throw new Error('Không tìm thấy domain.');
  const keywords = await prisma.rankKeyword.findMany({
    where: {
      domainId,
      ...(keywordIds?.length ? { id: { in: keywordIds } } : {})
    },
    orderBy: { createdAt: 'asc' }
  });

  if (!keywords.length) throw new Error('Chưa có từ khóa để quét.');

  await prisma.rankKeyword.updateMany({
    where: { id: { in: keywords.map((item) => item.id) } },
    data: { status: 'queued' }
  });

  const instance = getOrCreateInstance(userId);
  instance.context = { domainId };

  await startTrackedJob({
    userId,
    featureKey: FEATURE_KEY,
    payload: { domainId, keywordIds, headful },
    stop: () => instance.checker.stop(),
    initialSnapshot: {
      state: 'running',
      domainId,
      total: keywords.length,
      count: 0,
      keyword: null,
      logs: ['Khởi tạo tiến trình quét thứ hạng từ khóa.']
    }
  });

  await instance.checker.start({
    domainId,
    domain: domain.domain,
    keywords,
    headful: Boolean(headful),
    supabase: null
  });
};

const stopRankRun = async (userId) => {
  const instance = globalRank.instances.get(userId);
  if (!instance) return false;
  await instance.checker.stop();
  return true;
};

const getRankStatus = async (userId) => getSnapshot(userId, FEATURE_KEY);

export {
  FEATURE_KEY as RANK_FEATURE_KEY,
  listDomains,
  createDomain,
  listKeywords,
  addKeywords,
  startRankRun,
  stopRankRun,
  getRankStatus
};
