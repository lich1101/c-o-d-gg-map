import { NextResponse } from 'next/server';
import { requireSystemConfigEditApi, requireSystemConfigViewApi } from '../../../../lib/route-guards.js';
import { getDefaultMapSelectors, getMapSelectors, MAP_SELECTORS_CONFIG_PATH, saveMapSelectors } from '../../../../lib/runtime-config.js';

export async function GET() {
  const auth = await requireSystemConfigViewApi();
  if (auth.error) return auth.error;
  return NextResponse.json({
    selectors: getMapSelectors(),
    defaults: getDefaultMapSelectors(),
    configPath: MAP_SELECTORS_CONFIG_PATH
  });
}

export async function POST(request) {
  const auth = await requireSystemConfigEditApi();
  if (auth.error) return auth.error;
  try {
    const body = await request.json().catch(() => ({}));
    const incoming = body?.selectors && typeof body.selectors === 'object' ? body.selectors : body;
    const selectors = await saveMapSelectors(incoming || {});
    return NextResponse.json({ ok: true, selectors, configPath: MAP_SELECTORS_CONFIG_PATH });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Không thể lưu cấu hình selector.' }, { status: 400 });
  }
}
