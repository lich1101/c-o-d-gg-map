import Link from 'next/link';
import { buildFeatureAccess, canManageUsers, canViewSystemConfig, FEATURE_KEYS } from '../lib/permissions.js';

const cards = [
  {
    href: '/map',
    title: 'Tìm tọa độ Google',
    description: 'Luồng quét bản đồ theo từng bước: từ khóa, vùng quét, cấu hình chạy và bảng dữ liệu.',
    feature: FEATURE_KEYS.mapCrawler
  },
  {
    href: '/rank',
    title: 'Tìm thứ hạng từ khóa',
    description: 'Theo dõi domain, chọn từ khóa cần quét và kiểm tra thứ hạng theo từng người dùng.',
    feature: FEATURE_KEYS.rankChecker
  },
  {
    href: '/get-url',
    title: 'Get URL',
    description: 'Lấy danh sách URL theo bộ từ khóa, lưu kết quả theo tài khoản và xuất Excel.',
    feature: FEATURE_KEYS.getUrl
  }
];

export function DashboardHome({ user }) {
  const access = buildFeatureAccess(user);
  return (
    <div className="page-stack">
      <section className="hero-card">
        <div>
          <div className="hero-kicker">Không gian làm việc theo vai trò</div>
          <h1>Hệ thống SaaS crawler và quản trị người dùng</h1>
          <p>
            Phân quyền theo vai trò, khóa/mở từng chức năng cho người dùng và đảm bảo mỗi tài khoản chỉ chạy một tiến trình tại một thời điểm.
          </p>
        </div>
        <div className="hero-metrics">
          <div className="metric-card"><strong>{user.role}</strong><span>Vai trò hiện tại</span></div>
          <div className="metric-card"><strong>1 tiến trình</strong><span>Giới hạn chạy đồng thời / tài khoản</span></div>
          <div className="metric-card"><strong>{Object.values(access).filter(Boolean).length}</strong><span>Chức năng đang mở</span></div>
        </div>
      </section>

      <section className="card-grid card-grid-3">
        {cards.filter((item) => access[item.feature]).map((item) => (
          <Link key={item.href} href={item.href} className="module-card">
            <div className="module-card-tag">Module</div>
            <h2>{item.title}</h2>
            <p>{item.description}</p>
            <span className="module-card-link">Mở màn hình</span>
          </Link>
        ))}
      </section>

      <section className="workflow-board">
        <div className="section-heading">Luồng nghiệp vụ chuẩn</div>
        <div className="workflow-list">
          <div className="workflow-item"><strong>1.</strong><span>Admin tạo tài khoản, gán role và bật/tắt đúng chức năng người dùng được phép dùng.</span></div>
          <div className="workflow-item"><strong>2.</strong><span>Người dùng đăng nhập, chỉ nhìn thấy đúng những màn hình đã được cấp quyền.</span></div>
          <div className="workflow-item"><strong>3.</strong><span>Mỗi tài khoản chỉ chạy được 1 tiến trình tại một thời điểm để tránh trùng tab, trùng dữ liệu và rối vận hành.</span></div>
          <div className="workflow-item"><strong>4.</strong><span>Kết quả được lưu lại theo hệ thống SaaS, không còn là tool rời rạc theo session trình duyệt.</span></div>
        </div>
      </section>

      {(canManageUsers(user) || canViewSystemConfig(user)) && (
        <section className="card-grid card-grid-2">
          {canManageUsers(user) ? (
            <Link href="/admin/users" className="admin-card">
              <h2>Quản lý tài khoản</h2>
              <p>Thêm, sửa, xóa tài khoản; bật/tắt quyền sử dụng từng chức năng cho role USER.</p>
            </Link>
          ) : null}
          {canViewSystemConfig(user) ? (
            <Link href="/admin/system" className="admin-card">
              <h2>Cấu hình hệ thống</h2>
              <p>Quản lý selector Google Maps, xem thông số runtime và tách riêng màn hình cấu hình kỹ thuật.</p>
            </Link>
          ) : null}
        </section>
      )}
    </div>
  );
}
