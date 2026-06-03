import { NextResponse } from 'next/server';

import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { FEATURE_KEYS } from '../../../../lib/permissions.js';
import { stopMapRun } from '../../../../lib/crawlers/map-service.js';

export async function POST() {
  const auth = await requireFeatureApi(FEATURE_KEYS.mapCrawler);
  if (auth.error) return auth.error;

  const result = await stopMapRun(auth.user.id);
  if (!result.ok) {
    return NextResponse.json({ error: 'Không có tiến trình bản đồ đang chạy.' }, { status: 409 });
  }

  return NextResponse.json({
    ok: true,
    reconciled: Boolean(result.reconciled)
  });
}
