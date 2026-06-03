import { NextResponse } from 'next/server';
import * as xlsx from 'xlsx';
import { prisma } from '../../../../lib/db.js';
import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { RANK_FEATURE_KEY } from '../../../../lib/crawlers/rank-service.js';

export async function GET(request) {
  const auth = await requireFeatureApi(RANK_FEATURE_KEY);
  if (auth.error) return auth.error;
  const { searchParams } = new URL(request.url);
  const domainId = String(searchParams.get('domainId') || '').trim();
  if (!domainId) {
    return NextResponse.json({ error: 'Thiếu domainId.' }, { status: 400 });
  }

  const items = await prisma.rankKeyword.findMany({
    where: { domainId },
    orderBy: { createdAt: 'asc' }
  });
  const rows = items.map((item) => ({
    'Từ khóa': item.keyword,
    'Thứ hạng': item.rank,
    'Anchor text': item.anchorText,
    URL: item.url,
    'Trạng thái': item.status,
    'Cập nhật': item.lastCheckedAt
  }));
  const sheet = xlsx.utils.json_to_sheet(rows);
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, sheet, 'rank');
  const buffer = xlsx.write(book, { type: 'buffer', bookType: 'xlsx' });
  return new NextResponse(buffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="rank-export.xlsx"'
    }
  });
}
