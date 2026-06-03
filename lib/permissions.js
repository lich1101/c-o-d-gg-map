export const FEATURE_KEYS = {
  dashboard: 'dashboard',
  mapCrawler: 'mapCrawler',
  rankChecker: 'rankChecker',
  getUrl: 'getUrl',
  userManagement: 'userManagement',
  systemConfig: 'systemConfig'
};

export const FEATURE_LABELS = {
  [FEATURE_KEYS.dashboard]: 'Tổng quan',
  [FEATURE_KEYS.mapCrawler]: 'Tìm tọa độ Google',
  [FEATURE_KEYS.rankChecker]: 'Tìm thứ hạng từ khóa',
  [FEATURE_KEYS.getUrl]: 'Get URL',
  [FEATURE_KEYS.userManagement]: 'Quản lý người dùng',
  [FEATURE_KEYS.systemConfig]: 'Cấu hình hệ thống'
};

export const USER_TOGGLABLE_FEATURES = [
  FEATURE_KEYS.mapCrawler,
  FEATURE_KEYS.rankChecker,
  FEATURE_KEYS.getUrl
];

export const DEFAULT_USER_FEATURE_ACCESS = {
  [FEATURE_KEYS.dashboard]: true,
  [FEATURE_KEYS.mapCrawler]: true,
  [FEATURE_KEYS.rankChecker]: true,
  [FEATURE_KEYS.getUrl]: true,
  [FEATURE_KEYS.userManagement]: false,
  [FEATURE_KEYS.systemConfig]: false
};

export const buildFeatureAccess = (user) => {
  if (!user) return { ...DEFAULT_USER_FEATURE_ACCESS };

  if (user.role === 'ADMIN') {
    return Object.fromEntries(Object.keys(FEATURE_LABELS).map((key) => [key, true]));
  }

  if (user.role === 'TEST') {
    return {
      ...DEFAULT_USER_FEATURE_ACCESS,
      [FEATURE_KEYS.systemConfig]: true,
      [FEATURE_KEYS.userManagement]: false
    };
  }

  const custom = user.featureAccess && typeof user.featureAccess === 'object' ? user.featureAccess : {};
  return {
    ...DEFAULT_USER_FEATURE_ACCESS,
    ...custom,
    [FEATURE_KEYS.userManagement]: false,
    [FEATURE_KEYS.systemConfig]: false
  };
};

export const canAccessFeature = (user, featureKey) => {
  const access = buildFeatureAccess(user);
  return Boolean(access[featureKey]);
};

export const canManageUsers = (user) => user?.role === 'ADMIN';
export const canEditSystemConfig = (user) => user?.role === 'ADMIN';
export const canViewSystemConfig = (user) => user?.role === 'ADMIN' || user?.role === 'TEST';
