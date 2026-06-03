import 'server-only';

import { prisma } from './db.js';

const globalJobs = globalThis.__ggmJobs || {
  activeByUser: new Map(),
  snapshots: new Map()
};

globalThis.__ggmJobs = globalJobs;

const snapshotKey = (userId, featureKey) => `${userId}:${featureKey}`;

const MAX_SNAPSHOT_LOGS = 120;

const trimSnapshotForStore = (snapshot) => {
  if (!snapshot || typeof snapshot !== 'object') return snapshot;
  const next = { ...snapshot };
  if (Array.isArray(next.logs)) {
    next.logs = next.logs.slice(-MAX_SNAPSHOT_LOGS);
  }
  return next;
};

const crawlJobLatestSelect = {
  id: true,
  state: true,
  payload: true,
  snapshot: true,
  createdAt: true
};

const closeStaleDbJobs = async (userId) => {
  const staleRows = await prisma.crawlJob.findMany({
    where: {
      userId,
      state: {
        in: ['RUNNING', 'CAPTCHA']
      }
    },
    select: {
      id: true,
      featureKey: true,
      snapshot: true
    }
  });

  if (!staleRows.length) return null;

  const reason = 'Tiến trình cũ đã bị đóng do hệ thống khởi động lại hoặc worker không còn hoạt động.';
  for (const row of staleRows) {
    const snapshot = row.snapshot && typeof row.snapshot === 'object' ? row.snapshot : {};
    const logs = Array.isArray(snapshot.logs) ? snapshot.logs.slice(-149) : [];
    logs.push(reason);
    const nextSnapshot = {
      ...snapshot,
      state: 'error',
      error: reason,
      logs,
      updatedAt: Date.now()
    };

    await prisma.crawlJob.update({
      where: { id: row.id },
      data: {
        state: 'ERROR',
        finishedAt: new Date(),
        error: reason,
        snapshot: nextSnapshot
      }
    }).catch(() => {});

    globalJobs.snapshots.set(snapshotKey(userId, row.featureKey), nextSnapshot);
  }

  return reason;
};

const ensureUserIdle = async (userId) => {
  if (globalJobs.activeByUser.has(userId)) {
    throw new Error('Tài khoản này đang có một tiến trình chạy. Mỗi người dùng chỉ được chạy 1 tab / 1 tiến trình cùng lúc.');
  }

  const dbActive = await prisma.crawlJob.findFirst({
    where: {
      userId,
      state: {
        in: ['RUNNING', 'CAPTCHA']
      }
    },
    select: { id: true }
  });

  if (dbActive) {
    await closeStaleDbJobs(userId);
  }
};

const startTrackedJob = async ({ userId, featureKey, payload, stop, initialSnapshot = {} }) => {
  await ensureUserIdle(userId);
  const jobRow = await prisma.crawlJob.create({
    data: {
      userId,
      featureKey,
      state: 'RUNNING',
      startedAt: new Date(),
      payload,
      snapshot: initialSnapshot
    }
  });

  globalJobs.activeByUser.set(userId, {
    userId,
    featureKey,
    jobId: jobRow.id,
    stop
  });
  globalJobs.snapshots.set(snapshotKey(userId, featureKey), {
    state: 'running',
    updatedAt: Date.now(),
    ...initialSnapshot
  });

  return jobRow;
};

const updateTrackedJob = async ({ userId, featureKey, patch = {}, persistState }) => {
  const key = snapshotKey(userId, featureKey);
  const prev = globalJobs.snapshots.get(key) || {};
  const next = trimSnapshotForStore({
    ...prev,
    ...patch,
    updatedAt: Date.now()
  });
  globalJobs.snapshots.set(key, next);

  const active = globalJobs.activeByUser.get(userId);
  const jobId = active?.jobId;
  if (jobId) {
    await prisma.crawlJob.update({
      where: { id: jobId },
      data: {
        state: persistState || undefined,
        snapshot: next,
        finishedAt:
          persistState && ['DONE', 'CANCELLED', 'ERROR'].includes(persistState)
            ? new Date()
            : undefined,
        error: typeof patch.error === 'string' ? patch.error : undefined
      }
    }).catch(() => {});
  }

  return next;
};

const finishTrackedJob = async ({ userId, featureKey, state, patch = {} }) => {
  const active = globalJobs.activeByUser.get(userId);
  if (active) {
    globalJobs.activeByUser.delete(userId);
  }
  await updateTrackedJob({ userId, featureKey, patch: { ...patch, state: state.toLowerCase() }, persistState: state });
};

const stopActiveJob = async (userId) => {
  const active = globalJobs.activeByUser.get(userId);
  if (!active?.stop) return false;
  await active.stop();
  return true;
};

const ACTIVE_JOB_STATES = new Set(['running', 'queued', 'captcha']);

const getSnapshot = async (userId, featureKey) => {
  const key = snapshotKey(userId, featureKey);
  const memory = globalJobs.snapshots.get(key);
  if (memory) {
    return memory;
  }

  const row = await prisma.crawlJob.findFirst({
    where: { userId, featureKey },
    orderBy: { createdAt: 'desc' },
    select: crawlJobLatestSelect
  });

  const snapshot =
    row?.snapshot && typeof row.snapshot === 'object' ? trimSnapshotForStore(row.snapshot) : { state: 'idle' };
  const state = String(snapshot.state || 'idle').toLowerCase();

  if (!ACTIVE_JOB_STATES.has(state)) {
    globalJobs.snapshots.set(key, snapshot);
    return snapshot;
  }

  if (snapshot.runConfig) {
    globalJobs.snapshots.set(key, snapshot);
    return snapshot;
  }

  const payload = row?.payload && typeof row.payload === 'object' ? row.payload : null;
  if (payload) {
    const withConfig = { ...snapshot, runConfig: payload };
    globalJobs.snapshots.set(key, withConfig);
    return withConfig;
  }

  const activeRow = await prisma.crawlJob.findFirst({
    where: {
      userId,
      featureKey,
      state: { in: ['RUNNING', 'CAPTCHA'] }
    },
    select: { payload: true }
  });
  if (activeRow?.payload && typeof activeRow.payload === 'object') {
    const withConfig = { ...snapshot, runConfig: activeRow.payload };
    globalJobs.snapshots.set(key, withConfig);
    return withConfig;
  }

  globalJobs.snapshots.set(key, snapshot);
  return snapshot;
};

export {
  ensureUserIdle,
  closeStaleDbJobs,
  startTrackedJob,
  updateTrackedJob,
  finishTrackedJob,
  stopActiveJob,
  getSnapshot
};
