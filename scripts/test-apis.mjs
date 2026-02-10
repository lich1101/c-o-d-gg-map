#!/usr/bin/env node
/**
 * Test API trước khi áp dụng: login, provinces (chỉ VN), wards, place-boundary (OSM + cắt đất liền).
 *
 * Quy trình: 1) Chạy server (npm start). 2) Chạy test: npm run test:api. 3) Nếu pass mới áp dụng thay đổi.
 *
 * Cần .env: APP_USER, APP_PASS.
 */
import 'dotenv/config';

const BASE = process.env.API_BASE || 'http://localhost:3000';
const USER = process.env.APP_USER || 'admin';
const PASS = process.env.APP_PASS || '123456';

let passed = 0;
let failed = 0;

function ok(cond, msg) {
  if (cond) {
    passed++;
    console.log('  OK:', msg);
    return true;
  }
  failed++;
  console.log('  FAIL:', msg);
  return false;
}

function parseCookie(setCookie) {
  if (!setCookie) return null;
  const m = setCookie.match(/ggm_session=([^;]+)/);
  return m ? m[1] : null;
}

/** Lấy bounding box của polygon (min/max lng, min/max lat). */
function bboxOfGeometry(geom) {
  if (!geom?.coordinates) return null;
  let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
  const scan = (coords) => {
    if (Array.isArray(coords[0]) && typeof coords[0][0] === 'number') {
      coords.forEach(scan);
      return;
    }
    coords.forEach(([lng, lat]) => {
      if (Number.isFinite(lng)) { minLng = Math.min(minLng, lng); maxLng = Math.max(maxLng, lng); }
      if (Number.isFinite(lat)) { minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat); }
    });
  };
  if (geom.type === 'Polygon') scan(geom.coordinates);
  else if (geom.type === 'MultiPolygon') geom.coordinates.forEach(scan);
  if (minLng === Infinity) return null;
  return { minLng, maxLng, minLat, maxLat };
}

async function main() {
  console.log('Base URL:', BASE);
  try {
    const h = await fetch(BASE, { method: 'HEAD', signal: AbortSignal.timeout(3000) });
  } catch (e) {
    console.error('Không kết nối được server. Chạy "npm start" trước, sau đó chạy "npm run test:api".');
    process.exit(1);
  }
  console.log('');

  // --- Login ---
  console.log('1. Login');
  const loginRes = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: USER, password: PASS })
  });
  if (!ok(loginRes.ok, 'POST /api/login 200')) {
    console.log('    ', await loginRes.text());
    process.exit(1);
  }
  const cookie = parseCookie(loginRes.headers.get('set-cookie'));
  if (!ok(!!cookie, 'Cookie session có sau login')) process.exit(1);
  const headers = { Cookie: `ggm_session=${cookie}` };

  // --- Provinces: chỉ tỉnh VN, không có tỉnh nước ngoài ---
  let provinces = [];
  console.log('\n2. GET /api/vietnam-admin/provinces (chỉ tỉnh VN)');
  const provRes = await fetch(`${BASE}/api/vietnam-admin/provinces`, { headers });
  if (!ok(provRes.ok, 'provinces 200')) {
    console.log('    ', await provRes.text());
  } else {
    provinces = await provRes.json();
    const isArray = Array.isArray(provinces);
    ok(isArray, 'provinces là mảng');
    ok(!isArray || provinces.length >= 30, 'có ít nhất 30 tỉnh/thành (sau sát nhập còn 34)');
    const nonVN = (isArray && provinces.find((p) => /Amnat|Cambodia|Thailand|Laos\b|China/.test(p.name || '')));
    ok(!nonVN, 'không có tỉnh nước ngoài (Amnat, Thailand, ...)');
    if (nonVN) console.log('    Tìm thấy:', nonVN.name);
  }

  // --- Wards theo tỉnh (provinceCode=1 = Hà Nội) ---
  console.log('\n3. GET /api/vietnam-admin/wards?provinceCode=1');
  const wardRes = await fetch(`${BASE}/api/vietnam-admin/wards?provinceCode=1`, { headers });
  if (!ok(wardRes.ok, 'wards 200')) {
    console.log('    ', await wardRes.text());
  } else {
    const wards = await wardRes.json();
    ok(Array.isArray(wards) && wards.length > 100, 'wards Hà Nội > 100 phường/xã');
  }

  // --- Place-boundary: OSM cho một tỉnh, phải 200 và có polygon ---
  console.log('\n4. GET /api/place-boundary (OSM)');
  let testOsmId = null;
  if (Array.isArray(provinces) && provinces.length) {
    const ninhBinh = provinces.find((p) => (p.name || '').includes('Ninh Bình'));
    testOsmId = (ninhBinh || provinces[0]).osm_id || (ninhBinh || provinces[0]).code;
  }
  if (!testOsmId) testOsmId = 1582142;
  const boundaryRes = await fetch(
    `${BASE}/api/place-boundary?osmtype=R&osmid=${testOsmId}&prefer=osm`,
    { headers }
  );
  if (!ok(boundaryRes.ok, 'place-boundary 200')) {
    const text = await boundaryRes.text();
    console.log('    status:', boundaryRes.status);
    console.log('    body:', text.slice(0, 300));
  } else {
    const data = await boundaryRes.json();
    ok(data && (data.boundary !== undefined), 'có boundary trong response');
    const geom = data.boundary;
    const validType = geom && (geom.type === 'Polygon' || geom.type === 'MultiPolygon');
    ok(validType, 'boundary là Polygon hoặc MultiPolygon');
    const hasCoords = geom?.coordinates?.length > 0;
    ok(hasCoords, 'boundary có coordinates');
    if (geom && geom.coordinates) {
      const box = bboxOfGeometry(geom);
      if (box) {
        const maxLngEast = 109.5;
        ok(box.maxLng <= maxLngEast + 1, 'boundary không kéo quá xa ra biển (maxLng hợp lý)');
      }
    }
  }

  // --- Tổng kết ---
  console.log('\n---');
  console.log('Kết quả:', passed, 'passed,', failed, 'failed');
  if (failed > 0) process.exit(1);
  console.log('Tất cả test API đạt. Có thể áp dụng vào hệ thống.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
