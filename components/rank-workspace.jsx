'use client';

import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from './ui/page-header.jsx';
import { LogPanel } from './ui/log-panel.jsx';
import { PanelCard } from './ui/panel-card.jsx';

const normalizeStatusLabel = (value) => {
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

export function RankWorkspace() {
  const [domains, setDomains] = useState([]);
  const [selectedDomainId, setSelectedDomainId] = useState('');
  const [keywords, setKeywords] = useState([]);
  const [keywordText, setKeywordText] = useState('');
  const [domainName, setDomainName] = useState('');
  const [domainValue, setDomainValue] = useState('');
  const [selectedKeywordIds, setSelectedKeywordIds] = useState([]);
  const [filter, setFilter] = useState('');
  const [status, setStatus] = useState({ state: 'idle', total: 0, count: 0, logs: [] });
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');

  const loadDomains = async () => {
    const res = await fetch('/api/rank/domains');
    const data = await res.json().catch(() => ({ items: [] }));
    if (res.ok) {
      setDomains(data.items || []);
      if (!selectedDomainId && data.items?.[0]?.id) {
        setSelectedDomainId(data.items[0].id);
      }
    } else if (data.error) {
      setMessage(data.error);
    }
  };

  const loadKeywords = async (domainId) => {
    if (!domainId) return;
    const res = await fetch(`/api/rank/domains/${domainId}/keywords`);
    const data = await res.json().catch(() => ({ items: [] }));
    if (res.ok) {
      setKeywords(data.items || []);
      setSelectedKeywordIds((prev) => prev.filter((id) => (data.items || []).some((item) => item.id === id)));
    } else if (data.error) {
      setMessage(data.error);
    }
  };

  const loadStatus = async () => {
    const res = await fetch('/api/rank/status');
    const data = await res.json().catch(() => ({ state: 'idle' }));
    if (res.ok) {
      setStatus((prev) => ({ ...prev, ...data }));
    } else if (data.error) {
      setMessage(data.error);
    }
  };

  useEffect(() => {
    loadDomains();
    loadStatus();
  }, []);

  useEffect(() => {
    if (selectedDomainId) {
      loadKeywords(selectedDomainId);
    }
  }, [selectedDomainId]);

  useEffect(() => {
    const timer = setInterval(async () => {
      await loadStatus();
      if (selectedDomainId) {
        await loadKeywords(selectedDomainId);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [selectedDomainId]);

  const filteredKeywords = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return keywords;
    return keywords.filter((item) =>
      [item.keyword, item.anchorText, item.url, item.status].some((value) => String(value || '').toLowerCase().includes(q))
    );
  }, [keywords, filter]);

  const addDomain = async () => {
    setSubmitting(true);
    const res = await fetch('/api/rank/domains', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: domainName, domain: domainValue })
    });
    setSubmitting(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMessage(data.error || 'Không thể thêm domain.');
      return;
    }
    setMessage('Đã thêm domain.');
    setDomainName('');
    setDomainValue('');
    await loadDomains();
  };

  const addKeywords = async () => {
    const items = keywordText.split('\n').map((item) => item.trim()).filter(Boolean);
    if (!selectedDomainId || !items.length) return;
    setSubmitting(true);
    const res = await fetch(`/api/rank/domains/${selectedDomainId}/keywords`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keywords: items })
    });
    setSubmitting(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMessage(data.error || 'Không thể thêm từ khóa.');
      return;
    }
    setMessage('Đã thêm từ khóa.');
    setKeywordText('');
    await loadKeywords(selectedDomainId);
  };

  const startRun = async () => {
    if (!selectedDomainId || !selectedKeywordIds.length) return;
    setSubmitting(true);
    const res = await fetch('/api/rank/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domainId: selectedDomainId, keywordIds: selectedKeywordIds, headful: false })
    });
    const data = await res.json().catch(() => ({}));
    setSubmitting(false);
    setMessage(data.error || (res.ok ? 'Đã khởi động tiến trình quét thứ hạng.' : 'Không thể khởi động tiến trình.'));
    await loadStatus();
  };

  const stopRun = async () => {
    const res = await fetch('/api/rank/stop', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    setMessage(data.error || (res.ok ? 'Đã gửi yêu cầu dừng tiến trình.' : 'Không thể dừng tiến trình.'));
    await loadStatus();
  };

  const exportExcel = () => {
    if (!selectedDomainId) return;
    window.location.href = `/api/rank/export?domainId=${selectedDomainId}`;
  };

  const toggleKeyword = (keywordId) => {
    setSelectedKeywordIds((prev) => (prev.includes(keywordId) ? prev.filter((id) => id !== keywordId) : [...prev, keywordId]));
  };

  const selectAll = (checked) => {
    setSelectedKeywordIds(checked ? filteredKeywords.map((item) => item.id) : []);
  };

  return (
    <div className="page-stack">
      <PageHeader
        kicker="SEO module"
        title="Tìm thứ hạng từ khóa"
        description="Chọn domain, chọn đúng bộ từ khóa cần quét và theo dõi tiến trình theo tài khoản đang đăng nhập."
        statusLabel={normalizeStatusLabel(status.state)}
        statusValue={`${status.count || 0}/${status.total || 0}`}
      />

      <section className="card-grid card-grid-2">
        <PanelCard title="1. Domain cần kiểm tra">
          <div className="domain-stack">
            {domains.map((item) => (
              <button
                type="button"
                key={item.id}
                className={`select-card ${selectedDomainId === item.id ? 'active' : ''}`}
                onClick={() => setSelectedDomainId(item.id)}
              >
                <strong>{item.name}</strong>
                <span>{item.domain}</span>
              </button>
            ))}
          </div>
          <div className="inline-grid two-col">
            <label className="field-block">
              <span>Tên hiển thị</span>
              <input value={domainName} onChange={(event) => setDomainName(event.target.value)} placeholder="Ví dụ: Domain chính" />
            </label>
            <label className="field-block">
              <span>Domain</span>
              <input value={domainValue} onChange={(event) => setDomainValue(event.target.value)} placeholder="example.com" />
            </label>
          </div>
          <button type="button" className="btn btn-primary" onClick={addDomain} disabled={submitting}>Thêm domain</button>
        </PanelCard>

        <PanelCard title="2. Từ khóa và tiến trình">
          <label className="field-block">
            <span>Thêm từ khóa (mỗi dòng 1 từ)</span>
            <textarea rows={6} value={keywordText} onChange={(event) => setKeywordText(event.target.value)} placeholder={'từ khóa 1\ntừ khóa 2'} />
          </label>
          <div className="inline-actions">
            <button type="button" className="btn btn-primary" onClick={addKeywords} disabled={submitting || !selectedDomainId}>Thêm từ khóa</button>
            <button type="button" className="btn btn-ghost" onClick={startRun} disabled={submitting || !selectedKeywordIds.length}>Bắt đầu</button>
            <button type="button" className="btn btn-ghost" onClick={stopRun}>Dừng</button>
          </div>
          {message ? <div className="form-message">{message}</div> : null}
          <LogPanel lines={(status.logs || []).slice(-8)} heightClass="" />
        </PanelCard>
      </section>

      <section className="panel-card stack-gap">
        <div className="toolbar-row">
          <div>
            <div className="section-heading">3. Bảng từ khóa</div>
            <div className="table-help">Chỉ những từ khóa được tích chọn mới được phép chạy.</div>
          </div>
          <div className="toolbar-actions">
            <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Lọc từ khóa, URL, trạng thái..." />
            <button type="button" className="btn btn-ghost" onClick={exportExcel}>Xuất Excel</button>
          </div>
        </div>
        <div className="table-frame">
          <table className="data-table">
            <thead>
              <tr>
                <th><input type="checkbox" checked={filteredKeywords.length > 0 && filteredKeywords.every((item) => selectedKeywordIds.includes(item.id))} onChange={(event) => selectAll(event.target.checked)} /></th>
                <th>Từ khóa</th>
                <th>Thứ hạng</th>
                <th>Anchor text</th>
                <th>URL</th>
                <th>Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {filteredKeywords.map((item) => (
                <tr key={item.id}>
                  <td><input type="checkbox" checked={selectedKeywordIds.includes(item.id)} onChange={() => toggleKeyword(item.id)} /></td>
                  <td>{item.keyword}</td>
                  <td>{item.rank ?? '-'}</td>
                  <td className="truncate-cell" title={item.anchorText || ''}>{item.anchorText || '-'}</td>
                  <td className="truncate-cell" title={item.url || ''}>{item.url || '-'}</td>
                  <td>{item.status}</td>
                </tr>
              ))}
              {!filteredKeywords.length ? (
                <tr>
                  <td colSpan={6} className="empty-row">Chưa có dữ liệu từ khóa.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
