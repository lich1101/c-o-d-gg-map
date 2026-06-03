'use client';

import { useEffect, useMemo, useState } from 'react';
import { FEATURE_KEYS, FEATURE_LABELS, USER_TOGGLABLE_FEATURES } from '../lib/permissions.js';

const emptyForm = {
  id: '',
  username: '',
  displayName: '',
  password: '',
  role: 'USER',
  isActive: true,
  featureAccess: Object.fromEntries(USER_TOGGLABLE_FEATURES.map((key) => [key, true]))
};

export function AdminUsersWorkspace() {
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const loadUsers = async () => {
    const res = await fetch('/api/users');
    const data = await res.json().catch(() => ({ items: [] }));
    if (res.ok) setUsers(data.items || []);
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const isEditing = Boolean(form.id);

  const submit = async () => {
    setSaving(true);
    setMessage('');
    const endpoint = isEditing ? `/api/users/${form.id}` : '/api/users';
    const method = isEditing ? 'PUT' : 'POST';
    const res = await fetch(endpoint, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: form.username,
        displayName: form.displayName,
        password: form.password,
        role: form.role,
        isActive: form.isActive,
        featureAccess: form.featureAccess
      })
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    setMessage(data.error || (res.ok ? 'Đã lưu người dùng.' : 'Không thể lưu người dùng.'));
    if (res.ok) {
      setForm(emptyForm);
      await loadUsers();
    }
  };

  const editUser = (user) => {
    setForm({
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      password: '',
      role: user.role,
      isActive: user.isActive,
      featureAccess: { ...emptyForm.featureAccess, ...(user.featureAccess || {}) }
    });
    setMessage('');
  };

  const removeUser = async (userId) => {
    if (!window.confirm('Xóa người dùng này?')) return;
    const res = await fetch(`/api/users/${userId}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    setMessage(data.error || (res.ok ? 'Đã xóa người dùng.' : 'Không thể xóa người dùng.'));
    if (res.ok) {
      await loadUsers();
      if (form.id === userId) setForm(emptyForm);
    }
  };

  return (
    <div className="page-stack">
      <section className="page-header-card">
        <div>
          <div className="hero-kicker">Admin only</div>
          <h1>Quản lý tài khoản người dùng</h1>
          <p>Admin tạo mới, chỉnh sửa, khóa tài khoản và bật/tắt từng chức năng cho role USER theo đúng nghiệp vụ.</p>
        </div>
        <div className="status-pod">
          <span>Tổng tài khoản</span>
          <strong>{users.length}</strong>
        </div>
      </section>

      <section className="card-grid card-grid-2 align-start">
        <div className="panel-card stack-gap">
          <div className="section-heading">{isEditing ? 'Sửa tài khoản' : 'Tạo tài khoản mới'}</div>
          <div className="inline-grid two-col">
            <label className="field-block">
              <span>Họ tên hiển thị</span>
              <input value={form.displayName} onChange={(event) => setForm((prev) => ({ ...prev, displayName: event.target.value }))} />
            </label>
            <label className="field-block">
              <span>Tài khoản</span>
              <input value={form.username} onChange={(event) => setForm((prev) => ({ ...prev, username: event.target.value }))} />
            </label>
          </div>
          <div className="inline-grid two-col">
            <label className="field-block">
              <span>Vai trò</span>
              <select value={form.role} onChange={(event) => setForm((prev) => ({ ...prev, role: event.target.value }))}>
                <option value="USER">USER</option>
                <option value="TEST">TEST</option>
                <option value="ADMIN">ADMIN</option>
              </select>
            </label>
            <label className="field-block">
              <span>Mật khẩu {isEditing ? '(để trống nếu giữ nguyên)' : ''}</span>
              <input type="password" value={form.password} onChange={(event) => setForm((prev) => ({ ...prev, password: event.target.value }))} />
            </label>
          </div>
          <label className="toggle-line">
            <input type="checkbox" checked={form.isActive} onChange={(event) => setForm((prev) => ({ ...prev, isActive: event.target.checked }))} />
            <span>Kích hoạt tài khoản</span>
          </label>
          <div className="permission-box">
            <div className="section-heading small">Phân quyền chức năng cho USER</div>
            {USER_TOGGLABLE_FEATURES.map((featureKey) => (
              <label key={featureKey} className="toggle-line muted-toggle">
                <input
                  type="checkbox"
                  checked={form.role !== 'USER' ? true : form.featureAccess[featureKey] !== false}
                  disabled={form.role !== 'USER'}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      featureAccess: {
                        ...prev.featureAccess,
                        [featureKey]: event.target.checked
                      }
                    }))
                  }
                />
                <span>{FEATURE_LABELS[featureKey]}</span>
              </label>
            ))}
            <div className="table-help">Role TEST hiển thị toàn bộ chức năng vận hành. Role ADMIN có toàn quyền quản trị.</div>
          </div>
          {message ? <div className="form-message">{message}</div> : null}
          <div className="inline-actions">
            <button type="button" className="btn btn-primary" onClick={submit} disabled={saving}>{saving ? 'Đang lưu...' : 'Lưu tài khoản'}</button>
            <button type="button" className="btn btn-ghost" onClick={() => setForm(emptyForm)}>Tạo mới</button>
          </div>
        </div>

        <div className="panel-card stack-gap">
          <div className="section-heading">Danh sách tài khoản</div>
          <div className="table-frame">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Người dùng</th>
                  <th>Vai trò</th>
                  <th>Trạng thái</th>
                  <th>Quyền</th>
                  <th>Tác vụ</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <div className="cell-stack">
                        <strong>{user.displayName}</strong>
                        <span>{user.username}</span>
                      </div>
                    </td>
                    <td>{user.role}</td>
                    <td>{user.isActive ? 'Đang hoạt động' : 'Đã khóa'}</td>
                    <td className="truncate-cell" title={JSON.stringify(user.featureAccess || {})}>
                      {user.role === 'USER'
                        ? USER_TOGGLABLE_FEATURES.filter((featureKey) => user.featureAccess?.[featureKey] !== false).map((featureKey) => FEATURE_LABELS[featureKey]).join(', ')
                        : 'Toàn bộ'}
                    </td>
                    <td>
                      <div className="row-actions">
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => editUser(user)}>Sửa</button>
                        <button type="button" className="btn btn-ghost btn-xs danger" onClick={() => removeUser(user.id)}>Xóa</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
