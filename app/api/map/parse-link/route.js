import { NextResponse } from 'next/server';
import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { FEATURE_KEYS } from '../../../../lib/permissions.js';
import { parseMapLink } from '../../../../lib/crawlers/map-tools.js';

export async function GET(request) {
  const auth = await requireFeatureApi(FEATURE_KEYS.mapCrawler);
  if (auth.error) return auth.error;

  const { searchParams } = new URL(request.url);
  const url = String(searchParams.get('url') || '').trim();
  if (!url) {
    return NextResponse.json({ error: 'Thiếu liên kết Google Maps.' }, { status: 400 });
  }

  try {
    const result = await parseMapLink(url);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Không thể phân tích liên kết.' }, { status: 400 });
  }
}
