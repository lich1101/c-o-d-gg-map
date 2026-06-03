import { NextResponse } from 'next/server';

import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { FEATURE_KEYS } from '../../../../lib/permissions.js';
import { clearMapResults } from '../../../../lib/crawlers/map-service.js';

export async function POST() {
  const auth = await requireFeatureApi(FEATURE_KEYS.mapCrawler);
  if (auth.error) return auth.error;

  await clearMapResults(auth.user.id);
  return NextResponse.json({ ok: true });
}
