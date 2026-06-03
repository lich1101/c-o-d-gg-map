import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { RANK_FEATURE_KEY, createDomain, listDomains } from '../../../../lib/crawlers/rank-service.js';

const schema = z.object({
  name: z.string().min(2),
  domain: z.string().min(3)
});

export async function GET() {
  const auth = await requireFeatureApi(RANK_FEATURE_KEY);
  if (auth.error) return auth.error;
  const items = await listDomains();
  return NextResponse.json({ items });
}

export async function POST(request) {
  const auth = await requireFeatureApi(RANK_FEATURE_KEY);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => ({}));
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Thông tin domain không hợp lệ.' }, { status: 400 });
  }
  try {
    const item = await createDomain(parsed.data);
    return NextResponse.json({ item });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Không thể tạo domain.' }, { status: 400 });
  }
}
