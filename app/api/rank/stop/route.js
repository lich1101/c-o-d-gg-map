import { NextResponse } from 'next/server';
import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { RANK_FEATURE_KEY, stopRankRun } from '../../../../lib/crawlers/rank-service.js';

export async function POST() {
  const auth = await requireFeatureApi(RANK_FEATURE_KEY);
  if (auth.error) return auth.error;
  await stopRankRun(auth.user.id);
  return NextResponse.json({ ok: true });
}
