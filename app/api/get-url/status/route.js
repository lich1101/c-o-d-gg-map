import { NextResponse } from 'next/server';
import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { GETURL_FEATURE_KEY, getGetUrlStatus } from '../../../../lib/crawlers/get-url-service.js';

export async function GET() {
  const auth = await requireFeatureApi(GETURL_FEATURE_KEY);
  if (auth.error) return auth.error;
  const snapshot = await getGetUrlStatus(auth.user.id);
  return NextResponse.json(snapshot);
}
