import { redirect } from 'next/navigation';
import { requirePageUser } from '../../../../lib/auth.js';
import { canViewSystemConfig } from '../../../../lib/permissions.js';
import { SystemConfigWorkspace } from '../../../../components/system-config-workspace.jsx';

export default async function AdminSystemPage() {
  const user = await requirePageUser();
  if (!canViewSystemConfig(user)) {
    redirect('/');
  }
  return <SystemConfigWorkspace user={user} />;
}
