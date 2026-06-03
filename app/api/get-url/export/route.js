import { NextResponse } from 'next/server';
import * as xlsx from 'xlsx';
import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { GETURL_FEATURE_KEY, listResults } from '../../../../lib/crawlers/get-url-service.js';

export async function GET(request) {
  const auth = await requireFeatureApi(GETURL_FEATURE_KEY);
  if (auth.error) return auth.error;
  const { searchParams } = new URL(request.url);
  const keyword = String(searchParams.get('keyword') || '').trim();
  const items = await listResults(auth.user.id, keyword);
  const rows = items.map((item) => ({
    'Từ khóa': item.keyword,
    URL: item.url,
    'Số ký tự': item.charCount,
    'Anchor text': item.anchorText,
    'Thời gian': item.createdAt
  }));
  const sheet = xlsx.utils.json_to_sheet(rows);
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, sheet, 'get-url');
  const buffer = xlsx.write(book, { type: 'buffer', bookType: 'xlsx' });
  return new NextResponse(buffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="get-url-export.xlsx"'
    }
  });
}
