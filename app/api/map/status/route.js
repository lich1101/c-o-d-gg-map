import { NextResponse } from 'next/server';

import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { FEATURE_KEYS } from '../../../../lib/permissions.js';
import { getMapStatus } from '../../../../lib/crawlers/map-service.js';

export async function GET() {
  const auth = await requireFeatureApi(FEATURE_KEYS.mapCrawler);
  if (auth.error) return auth.error;

  const snapshot = await getMapStatus(auth.user.id);
  return NextResponse.json(snapshot || { state: 'idle', count: 0, total: 0, logs: [] });
}
