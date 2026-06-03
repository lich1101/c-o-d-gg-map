import { NextResponse } from 'next/server';
import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { FEATURE_KEYS } from '../../../../lib/permissions.js';
import { searchGoogleMaps } from '../../../../lib/crawlers/map-tools.js';

export async function GET(request) {
  const auth = await requireFeatureApi(FEATURE_KEYS.mapCrawler);
  if (auth.error) return auth.error;

  const { searchParams } = new URL(request.url);
  const query = String(searchParams.get('q') || '').trim();
  if (!query) {
    return NextResponse.json({ error: 'Thiếu từ khóa tìm kiếm.' }, { status: 400 });
  }

  try {
    const items = await searchGoogleMaps(query);
    return NextResponse.json({ items });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Không thể tìm trên Google Maps.' }, { status: 500 });
  }
}
