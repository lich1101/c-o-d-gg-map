import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireFeatureApi } from '../../../../../../lib/route-guards.js';
import { RANK_FEATURE_KEY, addKeywords, listKeywords } from '../../../../../../lib/crawlers/rank-service.js';

const schema = z.object({
  keywords: z.array(z.string().min(1)).min(1)
});

export async function GET(_request, { params }) {
  const auth = await requireFeatureApi(RANK_FEATURE_KEY);
  if (auth.error) return auth.error;
  const items = await listKeywords(params.id);
  return NextResponse.json({ items });
}

export async function POST(request, { params }) {
  const auth = await requireFeatureApi(RANK_FEATURE_KEY);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => ({}));
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Danh sách từ khóa không hợp lệ.' }, { status: 400 });
  }

  await addKeywords(
    params.id,
    parsed.data.keywords.map((item) => item.trim()).filter(Boolean)
  );
  return NextResponse.json({ ok: true });
}
