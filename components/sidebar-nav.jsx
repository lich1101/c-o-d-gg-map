'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function SidebarNav({ navItems, showUserManagement, showSystemConfig }) {
  const pathname = usePathname();

  const itemClass = (href) => `sidebar-link${pathname === href ? ' active' : ''}`;

  return (
    <>
      <div className="sidebar-group-label">Tác vụ</div>
      <nav className="sidebar-nav-list">
        {navItems.map((item) => (
          <Link key={item.href} href={item.href} className={itemClass(item.href)}>
            {item.label}
          </Link>
        ))}
      </nav>

      {(showUserManagement || showSystemConfig) && (
        <>
          <div className="sidebar-group-label">Quản trị</div>
          <nav className="sidebar-nav-list">
            {showUserManagement ? <Link href="/admin/users" className={itemClass('/admin/users')}>Quản lý tài khoản</Link> : null}
            {showSystemConfig ? <Link href="/admin/system" className={itemClass('/admin/system')}>Cấu hình hệ thống</Link> : null}
          </nav>
        </>
      )}
    </>
  );
}
