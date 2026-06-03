import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminApi } from '../../../../lib/route-guards.js';
import { deleteUser, updateUser } from '../../../../lib/user-service.js';

const updateSchema = z.object({
  username: z.string().min(3).optional(),
  displayName: z.string().min(2).optional(),
  password: z.string().min(6).optional().or(z.literal('')),
  role: z.enum(['ADMIN', 'TEST', 'USER']).optional(),
  isActive: z.boolean().optional(),
  featureAccess: z.record(z.boolean()).optional()
});

export async function PUT(request, { params }) {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => ({}));
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Dữ liệu cập nhật không hợp lệ.' }, { status: 400 });
  }

  try {
    const item = await updateUser(params.id, parsed.data);
    return NextResponse.json({ item });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Không thể cập nhật người dùng.' }, { status: 400 });
  }
}

export async function DELETE(_request, { params }) {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;
  try {
    await deleteUser(params.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Không thể xóa người dùng.' }, { status: 400 });
  }
}
