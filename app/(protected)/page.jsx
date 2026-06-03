import { DashboardHome } from '../../components/dashboard-home.jsx';
import { requirePageUser } from '../../lib/auth.js';

export default async function DashboardPage() {
  const user = await requirePageUser();
  return <DashboardHome user={user} />;
}
