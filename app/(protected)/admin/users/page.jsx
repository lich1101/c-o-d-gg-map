import { redirect } from 'next/navigation';
import { requirePageUser } from '../../../../lib/auth.js';
import { canManageUsers } from '../../../../lib/permissions.js';
import { AdminUsersWorkspace } from '../../../../components/admin-users-workspace.jsx';

export default async function AdminUsersPage() {
  const user = await requirePageUser();
  if (!canManageUsers(user)) {
    redirect('/');
  }
  return <AdminUsersWorkspace user={user} />;
}
