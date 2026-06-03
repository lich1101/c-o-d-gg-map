import { requireFeatureForPage } from '../../../lib/auth.js';
import { FEATURE_KEYS } from '../../../lib/permissions.js';
import { GetUrlWorkspace } from '../../../components/get-url-workspace.jsx';

export default async function GetUrlPage() {
  const user = await requireFeatureForPage(FEATURE_KEYS.getUrl);
  return <GetUrlWorkspace user={user} />;
}
