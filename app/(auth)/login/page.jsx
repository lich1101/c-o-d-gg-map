import { redirect } from 'next/navigation';
import { getCurrentUser } from '../../../lib/auth.js';
import { ensureAdminBootstrap } from '../../../lib/user-service.js';
import { LoginForm } from '../../../components/login-form.jsx';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  await ensureAdminBootstrap().catch(() => {});
  const user = await getCurrentUser();
  if (user) {
    redirect('/');
  }

  return (
    <main className="auth-screen">
      <div className="auth-card">
        <div className="auth-brand">GG Map SaaS</div>
        <h1>Đăng nhập hệ thống</h1>
        <p>Đăng nhập để sử dụng các màn hình crawler, cấu hình và quản trị người dùng.</p>
        <LoginForm />
      </div>
    </main>
  );
}
