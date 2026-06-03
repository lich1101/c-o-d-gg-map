import { NextResponse } from 'next/server';
import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { GETURL_FEATURE_KEY, listResults } from '../../../../lib/crawlers/get-url-service.js';

export async function GET(request) {
  const auth = await requireFeatureApi(GETURL_FEATURE_KEY);
  if (auth.error) return auth.error;
  const { searchParams } = new URL(request.url);
  const keyword = String(searchParams.get('keyword') || '').trim();
  const items = await listResults(auth.user.id, keyword);
  return NextResponse.json({ items });
}
