import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminApi } from '../../../lib/route-guards.js';
import { createUser, listUsers } from '../../../lib/user-service.js';

const createSchema = z.object({
  username: z.string().min(3),
  displayName: z.string().min(2),
  password: z.string().min(6),
  role: z.enum(['ADMIN', 'TEST', 'USER']).default('USER'),
  featureAccess: z.record(z.boolean()).optional()
});

export async function GET() {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;
  const users = await listUsers();
  return NextResponse.json({ items: users });
}

export async function POST(request) {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => ({}));
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Dữ liệu tạo người dùng không hợp lệ.' }, { status: 400 });
  }

  try {
    const user = await createUser(parsed.data);
    return NextResponse.json({ item: user });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Không thể tạo người dùng.' }, { status: 400 });
  }
}
