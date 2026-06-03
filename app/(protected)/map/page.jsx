import { requireFeatureForPage } from '../../../lib/auth.js';
import { FEATURE_KEYS } from '../../../lib/permissions.js';
import { runtimeConfig } from '../../../lib/runtime-config.js';
import { MapWorkspace } from '../../../components/map-workspace.jsx';

export default async function MapPage() {
  const user = await requireFeatureForPage(FEATURE_KEYS.mapCrawler);
  return <MapWorkspace user={user} runtimeConfig={runtimeConfig()} />;
}
