import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const CONFIG_DIR = path.join(ROOT_DIR, 'config');
const CONFIG_PATH = path.join(CONFIG_DIR, 'map-selectors.json');

const DEFAULT_MAP_SELECTORS = {
  feedItemLinks: ['div[role="feed"] a[href*="/maps/place/"]'],
  feedCardContainers: ['div[role="article"].Nv2PK', 'div[role="article"]'],
  feedCardTitle: ['.qBF1Pd', '.fontHeadlineSmall'],
  feedCardRatingValue: ['.MW4etd', '.e4rVHe .MW4etd'],
  feedCardMetaRows: ['.W4Efsd'],
  feedCardImages: ['img[src*="googleusercontent"]', 'img[src]'],
  feedCardReviewCount: ['.UY7F9', '.e4rVHe span', 'span[aria-label*="review"]', 'span[aria-label*="đánh giá"]'],
  placeTitle: ['h1.DUwDvf', 'h1.fontHeadlineLarge', 'h1[role="heading"]'],
  placeCategory: ['button[jsaction*="pane.rating.category"]', 'button.DkEaL', 'div.fontBodyMedium span:nth-child(1)'],
  placeRating: ['div.F7nice span[aria-hidden="true"]', 'span[aria-label*="sao"][aria-hidden="true"]', 'span[aria-label*="stars"][aria-hidden="true"]'],
  placeImages: [
    'button[jsaction*="pane.heroHeaderImage.click"] img[src]',
    'img[src*="googleusercontent"]',
    'img[src]'
  ],
  reviewChartButtons: ['button[jsaction*="pane.reviewChart"]'],
  reviewBlocks: ['div.F7nice'],
  reviewBadge: ['span[role="img"][aria-label*="review"]', 'span[role="img"][aria-label*="đánh giá"]'],
  reviewAria: ['[aria-label*="đánh giá"]', '[aria-label*="review"]', '[aria-label*="reviews"]'],
  reviewButtons: ['button[jsaction*="pane.review"]', 'button[jsaction*="pane.rating"]', 'button[jsaction*="pane.rating.moreReviews"]'],
  reviewNearRating: ['div.F7nice span', 'div.F7nice button', 'button[aria-label*="review"]', 'button[aria-label*="đánh giá"]'],
  addressDataItems: ['address'],
  addressButtons: ['button[data-item-id="address"]', 'button[aria-label*="Sao chép địa chỉ"]', 'button[aria-label*="Copy address"]'],
  websiteLinks: ['a[data-item-id="authority"]', 'a[data-item-id="website"]'],
  phoneLinks: ['a[href^="tel:"]'],
  phoneButtons: [
    'button[data-item-id="phone"]',
    'button[data-item-id^="phone"]',
    'button[aria-label*="Sao chép số điện thoại"]',
    'button[aria-label*="Copy phone number"]',
    'button[data-tooltip*="Sao chép số điện thoại"]',
    'button[data-tooltip*="Copy phone number"]',
    'button[aria-label*="Call"]',
    'button[aria-label*="Gọi"]'
  ],
  plusCodeDataItems: ['oloc'],
  openingHoursDataItems: ['oh'],
  panelReady: ['h1.DUwDvf', 'h1.fontHeadlineLarge', 'h1[role="heading"]', '[data-item-id="address"]'],
  mapSurface: ['div[role="feed"]', 'h1.DUwDvf', 'h1.fontHeadlineLarge', 'h1[role="heading"]', '[data-item-id="address"]']
};

const selectorKeys = Object.keys(DEFAULT_MAP_SELECTORS);

const normalizeSelectorList = (value, fallback) => {
  const source = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const cleaned = source
    .map((item) => String(item || '').trim())
    .filter(Boolean);
  return cleaned.length ? cleaned : [...fallback];
};

const normalizeConfig = (input = {}) => {
  const normalized = {};
  for (const key of selectorKeys) {
    normalized[key] = normalizeSelectorList(input[key], DEFAULT_MAP_SELECTORS[key]);
  }
  return normalized;
};

let cachedMapSelectors = null;

const ensureLoaded = () => {
  if (cachedMapSelectors) return cachedMapSelectors;
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
      cachedMapSelectors = normalizeConfig(JSON.parse(raw));
      return cachedMapSelectors;
    }
  } catch (_) {
    // ignore and fall back to defaults
  }
  cachedMapSelectors = normalizeConfig(DEFAULT_MAP_SELECTORS);
  return cachedMapSelectors;
};

const getMapSelectors = () => ensureLoaded();

const getDefaultMapSelectors = () => normalizeConfig(DEFAULT_MAP_SELECTORS);

const saveMapSelectors = async (input = {}) => {
  const normalized = normalizeConfig(input);
  await fs.promises.mkdir(CONFIG_DIR, { recursive: true });
  await fs.promises.writeFile(CONFIG_PATH, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
  cachedMapSelectors = normalized;
  return normalized;
};

const resetMapSelectors = async () => {
  const defaults = getDefaultMapSelectors();
  await saveMapSelectors(defaults);
  return defaults;
};

export {
  CONFIG_PATH as MAP_SELECTORS_CONFIG_PATH,
  DEFAULT_MAP_SELECTORS,
  getMapSelectors,
  getDefaultMapSelectors,
  saveMapSelectors,
  resetMapSelectors
};
