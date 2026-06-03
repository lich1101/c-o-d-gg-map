import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { RANK_FEATURE_KEY, startRankRun } from '../../../../lib/crawlers/rank-service.js';

const schema = z.object({
  domainId: z.string().min(1),
  keywordIds: z.array(z.string().min(1)).min(1),
  headful: z.boolean().optional().default(false)
});

export async function POST(request) {
  const auth = await requireFeatureApi(RANK_FEATURE_KEY);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => ({}));
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Dữ liệu chạy thứ hạng không hợp lệ.' }, { status: 400 });
  }

  try {
    await startRankRun({ userId: auth.user.id, ...parsed.data });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Không thể bắt đầu tiến trình.' }, { status: 409 });
  }
}
