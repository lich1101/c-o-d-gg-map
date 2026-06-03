import { buildFeatureAccess, canManageUsers, canViewSystemConfig, FEATURE_KEYS } from '../lib/permissions.js';
import { LogoutButton } from './logout-button.jsx';
import { SidebarNav } from './sidebar-nav.jsx';

const navItems = [
  { href: '/', label: 'Tổng quan', feature: FEATURE_KEYS.dashboard },
  { href: '/map', label: 'Tìm tọa độ Google', feature: FEATURE_KEYS.mapCrawler },
  { href: '/rank', label: 'Tìm thứ hạng từ khóa', feature: FEATURE_KEYS.rankChecker },
  { href: '/get-url', label: 'Get URL', feature: FEATURE_KEYS.getUrl }
];

export function AppShell({ user, children }) {
  const access = buildFeatureAccess(user);
  return (
    <div className="saas-shell">
      <aside className="saas-sidebar">
        <div className="sidebar-brand-block">
          <div className="brand-logo">GG</div>
          <div>
            <div className="brand-title">GG Map SaaS</div>
            <div className="brand-subtitle">Crawler workspace</div>
          </div>
        </div>

        <SidebarNav
          navItems={navItems.filter((item) => access[item.feature])}
          showUserManagement={canManageUsers(user)}
          showSystemConfig={canViewSystemConfig(user)}
        />

        <div className="sidebar-user-card">
          <div className="user-avatar">{user.displayName?.slice(0, 1) || user.username.slice(0, 1)}</div>
          <div>
            <div className="user-name">{user.displayName}</div>
            <div className="user-meta">{user.username} · {user.role}</div>
          </div>
        </div>

        <div className="sidebar-hint">
          Mỗi tài khoản chỉ được chạy 1 tiến trình tại một thời điểm trên toàn hệ thống.
        </div>

        <LogoutButton />
      </aside>

      <section className="saas-main">{children}</section>
    </div>
  );
}
