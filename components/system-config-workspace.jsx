'use client';

import { useEffect, useState } from 'react';

export function SystemConfigWorkspace({ user }) {
  const [runtime, setRuntime] = useState(null);
  const [selectors, setSelectors] = useState('');
  const [defaults, setDefaults] = useState(null);
  const [configPath, setConfigPath] = useState('');
  const [message, setMessage] = useState('');
  const canEdit = user.role === 'ADMIN';

  const loadRuntime = async () => {
    const res = await fetch('/api/system/runtime');
    const data = await res.json().catch(() => ({}));
    if (res.ok) setRuntime(data.config);
  };

  const loadSelectors = async () => {
    const res = await fetch('/api/system/selectors');
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setSelectors(JSON.stringify(data.selectors || {}, null, 2));
      setDefaults(data.defaults || null);
      setConfigPath(data.configPath || '');
    }
  };

  useEffect(() => {
    loadRuntime();
    loadSelectors();
  }, []);

  const save = async () => {
    setMessage('');
    let parsed;
    try {
      parsed = JSON.parse(selectors);
    } catch (_error) {
      setMessage('JSON selector không hợp lệ.');
      return;
    }
    const res = await fetch('/api/system/selectors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed)
    });
    const data = await res.json().catch(() => ({}));
    setMessage(data.error || (res.ok ? 'Đã lưu cấu hình selector.' : 'Không thể lưu selector.'));
    if (res.ok) {
      setSelectors(JSON.stringify(data.selectors || {}, null, 2));
      setConfigPath(data.configPath || '');
    }
  };

  const reset = async () => {
    if (defaults) setSelectors(JSON.stringify(defaults, null, 2));
    const res = await fetch('/api/system/selectors/reset', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    setMessage(data.error || (res.ok ? 'Đã khôi phục cấu hình mặc định.' : 'Không thể khôi phục.'));
    if (res.ok) {
      setSelectors(JSON.stringify(data.selectors || {}, null, 2));
      setConfigPath(data.configPath || '');
    }
  };

  return (
    <div className="page-stack">
      <section className="page-header-card">
        <div>
          <div className="hero-kicker">System configuration</div>
          <h1>Cấu hình hệ thống và class target</h1>
          <p>Tách riêng màn hình kỹ thuật cho admin/test. Admin được sửa selector class, test được xem toàn bộ để rà DOM và hỗ trợ QA.</p>
        </div>
        <div className="status-pod">
          <span>Quyền hiện tại</span>
          <strong>{canEdit ? 'ADMIN - chỉnh sửa' : 'TEST - chỉ xem'}</strong>
        </div>
      </section>

      <section className="card-grid card-grid-2 align-start">
        <div className="panel-card stack-gap">
          <div className="section-heading">Thông số runtime</div>
          <div className="config-list">
            <div><strong>Database:</strong> {runtime?.databaseMode || 'mysql'}</div>
            <div><strong>Bản đồ nền mặc định:</strong> {runtime?.mapStyleUrl || '-'}</div>
            <div><strong>Debug mode:</strong> {String(runtime?.debugMode)}</div>
            <div><strong>Giới hạn tiến trình / user:</strong> {runtime?.crawlerDefaults?.maxParallelTabsPerUser || 1}</div>
            <div><strong>Timeout Maps:</strong> {runtime?.crawlerDefaults?.mapPageTimeoutMs || 0} ms</div>
            <div><strong>Chờ điều hướng Maps:</strong> {runtime?.crawlerDefaults?.mapNavSettleMs || 0} ms</div>
            <div><strong>Chờ panel Maps:</strong> {runtime?.crawlerDefaults?.mapPanelSettleMs || 0} ms</div>
            <div><strong>Chờ cuộn feed:</strong> {runtime?.crawlerDefaults?.mapScrollWaitMs || 0} ms</div>
            <div><strong>RANK_BASE_OFFSET:</strong> {runtime?.crawlerDefaults?.rankBaseOffset || 0}</div>
          </div>
          <div className="table-help">Tham số runtime đang đọc từ env/server. Màn hình này tách riêng để admin dễ kiểm soát phần kỹ thuật.</div>
        </div>

        <div className="panel-card stack-gap">
          <div className="section-heading">Cấu hình selector Google Maps</div>
          <div className="table-help">File hiện tại: {configPath || 'Chưa có đường dẫn'}</div>
          <textarea className="code-editor" rows={22} value={selectors} onChange={(event) => setSelectors(event.target.value)} readOnly={!canEdit} />
          {message ? <div className="form-message">{message}</div> : null}
          <div className="inline-actions">
            <button type="button" className="btn btn-ghost" onClick={loadSelectors}>Tải lại</button>
            <button type="button" className="btn btn-ghost" onClick={reset} disabled={!canEdit}>Mặc định</button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={!canEdit}>Lưu selector</button>
          </div>
        </div>
      </section>
    </div>
  );
}
