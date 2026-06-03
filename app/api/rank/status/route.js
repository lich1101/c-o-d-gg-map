import { NextResponse } from 'next/server';
import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { RANK_FEATURE_KEY, getRankStatus } from '../../../../lib/crawlers/rank-service.js';

export async function GET() {
  const auth = await requireFeatureApi(RANK_FEATURE_KEY);
  if (auth.error) return auth.error;
  const snapshot = await getRankStatus(auth.user.id);
  return NextResponse.json(snapshot);
}
