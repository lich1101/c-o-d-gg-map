import { NextResponse } from 'next/server';
import { requireSystemConfigEditApi } from '../../../../../lib/route-guards.js';
import { MAP_SELECTORS_CONFIG_PATH, resetMapSelectors } from '../../../../../lib/runtime-config.js';

export async function POST() {
  const auth = await requireSystemConfigEditApi();
  if (auth.error) return auth.error;
  const selectors = await resetMapSelectors();
  return NextResponse.json({ ok: true, selectors, configPath: MAP_SELECTORS_CONFIG_PATH });
}
