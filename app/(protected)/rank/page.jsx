import { requireFeatureForPage } from '../../../lib/auth.js';
import { FEATURE_KEYS } from '../../../lib/permissions.js';
import { RankWorkspace } from '../../../components/rank-workspace.jsx';

export default async function RankPage() {
  const user = await requireFeatureForPage(FEATURE_KEYS.rankChecker);
  return <RankWorkspace user={user} />;
}
