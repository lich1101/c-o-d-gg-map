import 'server-only';

import { prisma } from '../db.js';
import { startTrackedJob, updateTrackedJob, finishTrackedJob, getSnapshot } from '../jobs.js';
import { getPuppeteer } from './browser.js';
import { createGetUrlChecker } from '../../src/server/get-url/checker.js';

const globalGetUrl = globalThis.__ggmGetUrlService || {
  instances: new Map(),
  stores: new Map()
};
globalThis.__ggmGetUrlService = globalGetUrl;

const FEATURE_KEY = 'getUrl';

const getStore = (userId) => {
  if (!globalGetUrl.stores.has(userId)) {
    globalGetUrl.stores.set(userId, []);
  }
  return globalGetUrl.stores.get(userId);
};

const getOrCreateInstance = (userId) => {
  if (globalGetUrl.instances.has(userId)) {
    return globalGetUrl.instances.get(userId);
  }

  const checker = createGetUrlChecker({
    puppeteer: getPuppeteer(),
    emit: async (type, payload) => {
      const previous = await getSnapshot(userId, FEATURE_KEY);
      const logs = Array.isArray(previous.logs) ? previous.logs.slice(-119) : [];

      if (type === 'log') {
        logs.push(payload.message);
        await updateTrackedJob({ userId, featureKey: FEATURE_KEY, patch: { logs } });
        return;
      }

      if (type === 'item') {
        await prisma.getUrlResult.create({
          data: {
            userId,
            keyword: payload.keyword,
            url: payload.url,
            anchorText: payload.anchor_text,
            charCount: payload.char_count
          }
        }).catch(() => {});
        return;
      }

      if (type === 'status') {
        const next = {
          state: payload.state || 'idle',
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
          globalGetUrl.instances.delete(userId);
          globalGetUrl.stores.delete(userId);
        }
        return;
      }

      if (type === 'done') {
        const state = payload.cancelled ? 'CANCELLED' : 'DONE';
        await finishTrackedJob({ userId, featureKey: FEATURE_KEY, state, patch: { ...(await getSnapshot(userId, FEATURE_KEY)) } });
        globalGetUrl.instances.delete(userId);
        globalGetUrl.stores.delete(userId);
      }
    },
    store: {
      get() {
        return getStore(userId);
      },
      append(_sessionId, item) {
        getStore(userId).push(item);
      },
      clear() {
        globalGetUrl.stores.set(userId, []);
      }
    }
  });

  const instance = { checker };
  globalGetUrl.instances.set(userId, instance);
  return instance;
};

const clearResults = async (userId) => {
  await prisma.getUrlResult.deleteMany({ where: { userId } });
  globalGetUrl.stores.set(userId, []);
};

const listResults = async (userId, keyword = '') => prisma.getUrlResult.findMany({
  where: {
    userId,
    ...(keyword ? { keyword } : {})
  },
  orderBy: { createdAt: 'asc' }
});

const startGetUrlRun = async ({ userId, keywords, excludeList, topUrl }) => {
  const instance = getOrCreateInstance(userId);

  await startTrackedJob({
    userId,
    featureKey: FEATURE_KEY,
    payload: { keywords, excludeList, topUrl },
    stop: () => instance.checker.stop(),
    initialSnapshot: {
      state: 'running',
      total: keywords.length,
      count: 0,
      keyword: null,
      logs: ['Khởi tạo tiến trình Get URL.']
    }
  });

  await instance.checker.start({
    keywords,
    excludeList,
    topUrl,
    sessionId: userId
  });
};

const stopGetUrlRun = async (userId) => {
  const instance = globalGetUrl.instances.get(userId);
  if (!instance) return false;
  await instance.checker.stop();
  return true;
};

const getGetUrlStatus = async (userId) => getSnapshot(userId, FEATURE_KEY);

export {
  FEATURE_KEY as GETURL_FEATURE_KEY,
  clearResults,
  listResults,
  startGetUrlRun,
  stopGetUrlRun,
  getGetUrlStatus
};
