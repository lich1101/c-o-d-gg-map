'use client';

import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from './ui/page-header.jsx';
import { LogPanel } from './ui/log-panel.jsx';
import { PanelCard } from './ui/panel-card.jsx';

const labelState = (value) => {
  const map = {
    running: 'Đang chạy',
    done: 'Hoàn tất',
    cancelled: 'Đã dừng',
    error: 'Lỗi',
    captcha: 'Cần CAPTCHA',
    idle: 'Nhàn rỗi'
  };
  return map[String(value || 'idle').toLowerCase()] || value || 'Nhàn rỗi';
};

export function GetUrlWorkspace() {
  const [keywordsText, setKeywordsText] = useState('');
  const [excludeText, setExcludeText] = useState('');
  const [topUrl, setTopUrl] = useState(50);
  const [status, setStatus] = useState({ state: 'idle', total: 0, count: 0, logs: [] });
  const [filterKeyword, setFilterKeyword] = useState('');
  const [results, setResults] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');

  const pages = useMemo(() => Math.max(1, Math.ceil(Number(topUrl || 0) / 10)), [topUrl]);
  const keywordOptions = useMemo(() => [''].concat([...new Set(results.map((item) => item.keyword))]), [results]);

  const loadStatus = async () => {
    const res = await fetch('/api/get-url/status');
    const data = await res.json().catch(() => ({ state: 'idle' }));
    if (res.ok) {
      setStatus(data);
    } else if (data.error) {
      setMessage(data.error);
    }
  };

  const loadResults = async (keyword = '') => {
    const url = keyword ? `/api/get-url/results?keyword=${encodeURIComponent(keyword)}` : '/api/get-url/results';
    const res = await fetch(url);
    const data = await res.json().catch(() => ({ items: [] }));
    if (res.ok) {
      setResults(data.items || []);
    } else if (data.error) {
      setMessage(data.error);
    }
  };

  useEffect(() => {
    loadStatus();
    loadResults();
  }, []);

  useEffect(() => {
    const timer = setInterval(async () => {
      await loadStatus();
      await loadResults(filterKeyword);
    }, 2000);
    return () => clearInterval(timer);
  }, [filterKeyword]);

  const startRun = async () => {
    const keywords = keywordsText.split('\n').map((item) => item.trim()).filter(Boolean);
    const excludeList = excludeText.split('\n').map((item) => item.trim()).filter(Boolean);
    if (!keywords.length) return;
    setSubmitting(true);
    const res = await fetch('/api/get-url/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keywords, excludeList, topUrl: Number(topUrl) })
    });
    const data = await res.json().catch(() => ({}));
    setSubmitting(false);
    setMessage(data.error || (res.ok ? 'Đã khởi động tiến trình Get URL.' : 'Không thể khởi động Get URL.'));
    await loadStatus();
  };

  const stopRun = async () => {
    const res = await fetch('/api/get-url/stop', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    setMessage(data.error || (res.ok ? 'Đã gửi yêu cầu dừng tiến trình.' : 'Không thể dừng tiến trình.'));
    await loadStatus();
  };

  const clearResults = async () => {
    const res = await fetch('/api/get-url/clear', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    setMessage(data.error || (res.ok ? 'Đã làm mới bảng kết quả Get URL.' : 'Không thể làm mới kết quả.'));
    await loadResults(filterKeyword);
  };

  const exportExcel = () => {
    const suffix = filterKeyword ? `?keyword=${encodeURIComponent(filterKeyword)}` : '';
    window.location.href = `/api/get-url/export${suffix}`;
  };

  return (
    <div className="page-stack">
      <PageHeader
        kicker="Utility module"
        title="Get URL"
        description="Quét Google Search theo từng từ khóa, giữ kết quả theo tài khoản và lọc/xuất Excel ngay trên hệ thống."
        statusLabel={labelState(status.state)}
        statusValue={`${status.count || 0}/${status.total || 0}`}
      />

      <section className="card-grid card-grid-2">
        <PanelCard title="1. Cấu hình đầu vào">
          <label className="field-block">
            <span>Từ khóa (mỗi dòng 1 từ)</span>
            <textarea rows={8} value={keywordsText} onChange={(event) => setKeywordsText(event.target.value)} placeholder={'từ khóa 1\ntừ khóa 2'} />
          </label>
          <label className="field-block">
            <span>Loại trừ URL</span>
            <textarea rows={5} value={excludeText} onChange={(event) => setExcludeText(event.target.value)} placeholder={'example.com\nhttps://example.com/path'} />
          </label>
          <div className="inline-grid two-col">
            <label className="field-block">
              <span>Top URL</span>
              <input type="number" min="1" max="500" value={topUrl} onChange={(event) => setTopUrl(event.target.value)} />
            </label>
            <label className="field-block">
              <span>Số trang tự động</span>
              <input value={pages} readOnly />
            </label>
          </div>
          <div className="inline-actions">
            <button type="button" className="btn btn-primary" onClick={startRun} disabled={submitting}>Bắt đầu</button>
            <button type="button" className="btn btn-ghost" onClick={stopRun}>Dừng</button>
            <button type="button" className="btn btn-ghost" onClick={clearResults}>Làm mới</button>
          </div>
          {message ? <div className="form-message">{message}</div> : null}
        </PanelCard>

        <PanelCard title="2. Nhật ký tiến trình">
          <LogPanel lines={(status.logs || []).slice(-14)} />
          <div className="tip-list">
            <div>Khi gặp CAPTCHA, hệ thống chuyển trạng thái sang chờ giải rồi mới quét tiếp đúng trang đang dừng.</div>
            <div>Vì giới hạn 1 tiến trình / tài khoản, người dùng khác vẫn có thể chạy trên tài khoản riêng của họ.</div>
          </div>
        </PanelCard>
      </section>

      <section className="panel-card stack-gap">
        <div className="toolbar-row">
          <div>
            <div className="section-heading">3. Bảng kết quả</div>
            <div className="table-help">Kết quả được lưu trong database theo user. Chỉ xóa khi bạn bấm làm mới.</div>
          </div>
          <div className="toolbar-actions">
            <select value={filterKeyword} onChange={(event) => setFilterKeyword(event.target.value)}>
              {keywordOptions.map((item) => (
                <option key={item || 'all'} value={item}>{item || 'Tất cả từ khóa'}</option>
              ))}
            </select>
            <button type="button" className="btn btn-ghost" onClick={exportExcel}>Xuất Excel</button>
          </div>
        </div>
        <div className="table-frame">
          <table className="data-table">
            <thead>
              <tr>
                <th>Từ khóa</th>
                <th>URL</th>
                <th>Số ký tự</th>
                <th>Anchor text</th>
              </tr>
            </thead>
            <tbody>
              {results.map((item) => (
                <tr key={item.id}>
                  <td>{item.keyword}</td>
                  <td className="truncate-cell" title={item.url}>{item.url}</td>
                  <td>{item.charCount}</td>
                  <td className="truncate-cell" title={item.anchorText}>{item.anchorText}</td>
                </tr>
              ))}
              {!results.length ? (
                <tr>
                  <td colSpan={4} className="empty-row">Chưa có kết quả Get URL.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
