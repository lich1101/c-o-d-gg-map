import { NextResponse } from 'next/server';
import { authenticateUser, createSessionForUser } from '../../../../lib/auth.js';
import { ensureAdminBootstrap } from '../../../../lib/user-service.js';

export async function POST(request) {
  await ensureAdminBootstrap().catch(() => {});
  const body = await request.json().catch(() => ({}));
  const username = String(body.username || '').trim();
  const password = String(body.password || '').trim();

  if (!username || !password) {
    return NextResponse.json({ error: 'Vui lòng nhập tài khoản và mật khẩu.' }, { status: 400 });
  }

  const user = await authenticateUser(username, password);
  if (!user) {
    return NextResponse.json({ error: 'Sai tài khoản hoặc mật khẩu.' }, { status: 401 });
  }

  await createSessionForUser(user.id);
  return NextResponse.json({ ok: true, user });
}
