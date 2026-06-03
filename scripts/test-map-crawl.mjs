#!/usr/bin/env node
import 'dotenv/config';

const BASE = process.env.API_BASE || 'http://127.0.0.1:3000';
const USER = process.env.APP_USER || 'admin';
const PASS = process.env.APP_PASS || '123456';
const POLL_MS = Number.parseInt(process.env.MAP_TEST_POLL_MS || '3000', 10);
const TIMEOUT_MS = Number.parseInt(process.env.MAP_TEST_TIMEOUT_MS || '180000', 10);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const parseSessionCookie = (setCookie) => {
  if (!setCookie) return null;
  const match = setCookie.match(/ggm_saas_session=([^;]+)/);
  return match?.[1] || null;
};

async function api(path, init = {}, cookie = null) {
  const headers = new Headers(init.headers || {});
  if (cookie) headers.set('Cookie', `ggm_saas_session=${cookie}`);
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (_) {
    data = text;
  }
  return { res, data };
}

async function main() {
  console.log('Base URL:', BASE);

  const login = await api('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: USER, password: PASS })
  });

  if (!login.res.ok) {
    throw new Error(`Đăng nhập thất bại: ${JSON.stringify(login.data)}`);
  }

  const cookie = parseSessionCookie(login.res.headers.get('set-cookie'));
  if (!cookie) throw new Error('Không lấy được session cookie sau khi đăng nhập.');

  await api('/api/map/stop', { method: 'POST' }, cookie).catch(() => {});
  await sleep(1000);

  const payload = {
    keyword: 'quán nướng',
    regionMode: 'center',
    limit: 5,
    headful: false,
    centerLat: 21.028511,
    centerLng: 105.804817,
    radiusKm: 1.5,
    gridZoom: 17,
    includeOutsidePoints: false,
    clearPrevious: true
  };

  const start = await api(
    '/api/map/run',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    },
    cookie
  );

  if (!start.res.ok) {
    throw new Error(`Không khởi động được crawl map: ${JSON.stringify(start.data)}`);
  }

  console.log('Đã khởi động crawl map. Bắt đầu poll trạng thái...');
  const deadline = Date.now() + TIMEOUT_MS;

  for (;;) {
    const status = await api('/api/map/status', {}, cookie);
    const snapshot = status.data || {};
    console.log(`[status] state=${snapshot.state} count=${snapshot.count || 0}/${snapshot.total || 0}`);
    const recentLogs = Array.isArray(snapshot.logs) ? snapshot.logs.slice(-5) : [];
    for (const line of recentLogs) {
      console.log('  log:', line);
    }

    if (snapshot.state === 'done') {
      const results = await api('/api/map/results', {}, cookie);
      const items = results.data?.items || [];
      if (!items.length) {
        throw new Error('Crawl kết thúc nhưng không có dữ liệu nào được lưu.');
      }
      console.log(`PASS: crawl hoàn tất với ${items.length} kết quả.`);
      return;
    }

    if (snapshot.state === 'error') {
      throw new Error(`Crawl báo lỗi: ${snapshot.error || 'Không xác định'}`);
    }

    if (snapshot.state === 'cancelled') {
      throw new Error('Crawl bị hủy giữa chừng.');
    }

    if (Date.now() > deadline) {
      throw new Error('Hết thời gian chờ mà crawl chưa hoàn tất.');
    }

    await sleep(POLL_MS);
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
