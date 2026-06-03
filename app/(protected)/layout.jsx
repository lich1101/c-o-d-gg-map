import { AppShell } from '../../components/app-shell.jsx';
import { requirePageUser } from '../../lib/auth.js';
import { ensureAdminBootstrap } from '../../lib/user-service.js';

export const dynamic = 'force-dynamic';

export default async function ProtectedLayout({ children }) {
  await ensureAdminBootstrap().catch(() => {});
  const user = await requirePageUser();
  return <AppShell user={user}>{children}</AppShell>;
}
