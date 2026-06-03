import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAP_SELECTORS_CONFIG_PATH,
  getDefaultMapSelectors,
  getMapSelectors,
  resetMapSelectors,
  saveMapSelectors
} from '../src/server/map-selector-config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const supportsHeadfulCrawler = () => {
  const explicit = String(process.env.CRAWLER_HEADFUL_SUPPORTED || '').trim().toLowerCase();
  if (explicit === 'true') return true;
  if (explicit === 'false') return false;
  if (process.platform === 'darwin' || process.platform === 'win32') return true;
  return Boolean(process.env.DISPLAY);
};

const runtimeConfig = () => ({
  debugMode: String(process.env.DEBUG_MODE || '').trim().toLowerCase() === 'true',
  mapSelectorsConfigPath: MAP_SELECTORS_CONFIG_PATH,
  databaseMode: 'mysql',
  mapStyleUrl: process.env.NEXT_PUBLIC_MAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/liberty',
  crawlerCapabilities: {
    supportsHeadful: supportsHeadfulCrawler()
  },
  crawlerDefaults: {
    maxParallelTabsPerUser: 1,
    mapPageTimeoutMs: Number.parseInt(process.env.MAP_PAGE_TIMEOUT_MS || '45000', 10) || 45000,
    mapNavSettleMs: Number.parseInt(process.env.MAP_NAV_SETTLE_MS || '900', 10) || 900,
    mapPanelSettleMs: Number.parseInt(process.env.MAP_PANEL_SETTLE_MS || '450', 10) || 450,
    mapScrollWaitMs: Number.parseInt(process.env.MAP_SCROLL_WAIT_MS || '180', 10) || 180,
    rankBaseOffset: Number.parseInt(process.env.RANK_BASE_OFFSET || '0', 10) || 0
  },
  rootDir: ROOT_DIR
});

export {
  runtimeConfig,
  supportsHeadfulCrawler,
  MAP_SELECTORS_CONFIG_PATH,
  getDefaultMapSelectors,
  getMapSelectors,
  resetMapSelectors,
  saveMapSelectors
};
