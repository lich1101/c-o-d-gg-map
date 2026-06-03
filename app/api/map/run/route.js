import { NextResponse } from 'next/server';

import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { FEATURE_KEYS } from '../../../../lib/permissions.js';
import { startMapRun } from '../../../../lib/crawlers/map-service.js';

const parseFloatOrNull = (value) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const parseIntOrNull = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
};

export async function POST(request) {
  const auth = await requireFeatureApi(FEATURE_KEYS.mapCrawler);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => ({}));
  const keyword = String(body?.keyword || '').trim();
  const regionMode = String(body?.regionMode || 'center').trim();
  const placeName = String(body?.placeName || '').trim();
  const limit = parseIntOrNull(body?.limit) ?? 30;
  const gridZoom = parseIntOrNull(body?.gridZoom) ?? 17;
  const centerLat = parseFloatOrNull(body?.centerLat);
  const centerLng = parseFloatOrNull(body?.centerLng);
  const radiusKm = parseFloatOrNull(body?.radiusKm);
  const boundary =
    body?.boundary && (body.boundary.type === 'Polygon' || body.boundary.type === 'MultiPolygon') && body.boundary.coordinates
      ? body.boundary
      : null;

  if (!keyword) {
    return NextResponse.json({ error: 'Vui lòng nhập từ khóa địa điểm.' }, { status: 400 });
  }

  if (limit < 0) {
    return NextResponse.json({ error: 'Giới hạn kết quả không hợp lệ.' }, { status: 400 });
  }

  if (regionMode === 'draw' && !boundary) {
    return NextResponse.json({ error: 'Chưa có boundary để quét theo vùng vẽ.' }, { status: 400 });
  }

  if (regionMode === 'center' && (!Number.isFinite(centerLat) || !Number.isFinite(centerLng))) {
    return NextResponse.json({ error: 'Thiếu tọa độ tâm để quét theo bán kính.' }, { status: 400 });
  }

  if (regionMode === 'place' && !placeName) {
    return NextResponse.json(
      { error: 'Chế độ địa danh cần tên khu vực hoặc địa danh mục tiêu.' },
      { status: 400 }
    );
  }

  try {
    await startMapRun({
      userId: auth.user.id,
      keyword,
      placeName,
      regionMode,
      limit,
      headful: Boolean(body?.headful),
      boundary,
      centerLat,
      centerLng,
      radiusKm,
      gridZoom,
      includeOutsidePoints: Boolean(body?.includeOutsidePoints),
      clearPrevious: body?.clearPrevious !== false
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Không thể khởi động quét bản đồ.' }, { status: 400 });
  }
}
