import { NextResponse } from 'next/server';
import xlsx from 'xlsx';

import { requireFeatureApi } from '../../../../lib/route-guards.js';
import { FEATURE_KEYS } from '../../../../lib/permissions.js';
import { listMapResults } from '../../../../lib/crawlers/map-service.js';

export async function GET(request) {
  const auth = await requireFeatureApi(FEATURE_KEYS.mapCrawler);
  if (auth.error) return auth.error;

  const items = await listMapResults(auth.user.id);
  if (!items.length) {
    return NextResponse.json({ error: 'Chưa có dữ liệu bản đồ để xuất.' }, { status: 404 });
  }

  const { searchParams } = new URL(request.url);
  const format = String(searchParams.get('format') || 'xlsx').toLowerCase();

  const rows = items.map((item) => ({
    'Từ khóa': item.keyword,
    'Tên': item.name,
    'Ảnh': item.imageUrl || '',
    'Danh mục': item.category || '',
    'Đánh giá': item.rating || '',
    'Số review': item.reviewCount || '',
    'Địa chỉ': item.address || '',
    'Điện thoại': item.phone || '',
    'Website': item.website || '',
    'Plus code': item.plusCode || '',
    'Giờ mở cửa': item.openingHours || '',
    'Lat': item.lat ?? '',
    'Lng': item.lng ?? '',
    'Trong vùng': item.insideRegion ? 'Có' : 'Ngoài vùng',
    'Map URL': item.mapUrl || ''
  }));

  const worksheet = xlsx.utils.json_to_sheet(rows);
  const workbook = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(workbook, worksheet, 'map-results');

  if (format === 'csv') {
    const csv = xlsx.utils.sheet_to_csv(worksheet);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="map-results.csv"'
      }
    });
  }

  const buffer = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  return new NextResponse(buffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="map-results.xlsx"'
    }
  });
}
