import { NextResponse } from 'next/server';
import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { GETURL_FEATURE_KEY, stopGetUrlRun } from '../../../../lib/crawlers/get-url-service.js';

export async function POST() {
  const auth = await requireFeatureApi(GETURL_FEATURE_KEY);
  if (auth.error) return auth.error;
  await stopGetUrlRun(auth.user.id);
  return NextResponse.json({ ok: true });
}
