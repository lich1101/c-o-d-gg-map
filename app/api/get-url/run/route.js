import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { GETURL_FEATURE_KEY, startGetUrlRun } from '../../../../lib/crawlers/get-url-service.js';

const schema = z.object({
  keywords: z.array(z.string().min(1)).min(1),
  excludeList: z.array(z.string()).optional().default([]),
  topUrl: z.number().int().positive().max(500)
});

export async function POST(request) {
  const auth = await requireFeatureApi(GETURL_FEATURE_KEY);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => ({}));
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Dữ liệu Get URL không hợp lệ.' }, { status: 400 });
  }

  try {
    await startGetUrlRun({ userId: auth.user.id, ...parsed.data });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Không thể bắt đầu tiến trình Get URL.' }, { status: 409 });
  }
}
