const $ = (id) => document.getElementById(id);

const keywordsEl = $('geturlKeywords');
const excludeEl = $('geturlExclude');
const topEl = $('geturlTop');
const pagesEl = $('geturlPages');
const startBtn = $('geturlStartBtn');
const stopBtn = $('geturlStopBtn');
const clearBtn = $('geturlClearBtn');
const statusEl = $('geturlStatus');
const progressEl = $('geturlProgress');
const countEl = $('geturlCount');
const totalEl = $('geturlTotal');
const logEl = $('geturlLog');
const resultsBody = $('geturlResults');
const logoutBtn = $('logoutBtn');
const filterEl = $('geturlFilter');
const resultCountEl = $('geturlResultCount');
const exportBtn = $('geturlExport');

let tableRows = [];
const sessionKey = 'ggm_geturl_results';

const escapeHtml = (value) => {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const renderTruncate = (value) => {
  const safe = escapeHtml(value || '');
  return `<span class="truncate" title="${safe}">${safe}</span>`;
};

const renderUrlIcon = (url) => {
  if (!url) return '';
  const safe = escapeHtml(url);
  return `
    <a class="url-icon" href="${safe}" target="_blank" rel="noopener" title="${safe}" aria-label="Mở URL">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M14 3h7v7h-2V6.41l-9.29 9.3-1.42-1.42 9.3-9.29H14V3z"></path>
        <path d="M5 5h6v2H7v10h10v-4h2v6H5V5z"></path>
      </svg>
    </a>
  `;
};

const appendLog = (message) => {
  if (!logEl) return;
  const line = document.createElement('div');
  line.className = 'log-line';
  const stamp = new Date().toLocaleTimeString('vi-VN', { hour12: false });
  line.textContent = `[${stamp}] ${message}`;
  logEl.appendChild(line);
  logEl.scrollTop = logEl.scrollHeight;
};

const getStatusMeta = (state) => {
  const s = String(state || 'idle').toLowerCase();
  if (s === 'running' || s === 'checking') return { label: 'Đang quét', cls: 'running' };
  if (s === 'captcha') return { label: 'Cần CAPTCHA', cls: 'captcha' };
  if (s === 'done') return { label: 'Hoàn tất', cls: 'done' };
  if (s === 'error') return { label: 'Lỗi', cls: 'error' };
  if (s === 'cancelled') return { label: 'Đã dừng', cls: 'cancelled' };
  return { label: 'Chờ', cls: 'idle' };
};

const setStatus = ({ state, total, count, keyword }) => {
  if (statusEl) {
    const meta = getStatusMeta(state);
    statusEl.textContent = meta.label;
    statusEl.className = `status-value status-badge ${meta.cls}`;
  }
  if (totalEl) totalEl.textContent = total ?? 0;
  if (countEl) countEl.textContent = count ?? 0;
  if (progressEl) {
    const pct = total ? Math.min(100, Math.round((count / total) * 100)) : 0;
    progressEl.style.width = `${pct}%`;
  }
  if (keyword) appendLog(`Đang quét: ${keyword}`);
};

const updatePages = () => {
  const top = Number.parseInt(topEl?.value || '0', 10) || 0;
  const pages = top > 0 ? Math.ceil(top / 10) : 0;
  if (pagesEl) pagesEl.value = pages;
};

const renderRows = (rows) => {
  if (!resultsBody) return;
  resultsBody.innerHTML = '';
  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 3;
    td.className = 'table-empty';
    td.textContent = 'Chưa có dữ liệu.';
    tr.appendChild(td);
    resultsBody.appendChild(tr);
    if (resultCountEl) resultCountEl.textContent = '0 kết quả';
    return;
  }
  rows.forEach((row) => {
    const tr = document.createElement('tr');
    tr.dataset.keyword = String(row.keyword || '').toLowerCase();
    tr.innerHTML = `
      <td class="cell-url">
        ${renderTruncate(row.url)}
        ${renderUrlIcon(row.url)}
      </td>
      <td class="col-center">${row.char_count ?? ''}</td>
      <td>${renderTruncate(row.anchor_text || '')}</td>
    `;
    resultsBody.appendChild(tr);
  });
  applyFilter();
};

const appendRow = (row) => {
  tableRows.push(row);
  saveSession();
  if (!resultsBody) return;
  if (tableRows.length === 1) renderRows(tableRows);
  else {
    const tr = document.createElement('tr');
    tr.dataset.keyword = String(row.keyword || '').toLowerCase();
    tr.innerHTML = `
      <td class="cell-url">
        ${renderTruncate(row.url)}
        ${renderUrlIcon(row.url)}
      </td>
      <td class="col-center">${row.char_count ?? ''}</td>
      <td>${renderTruncate(row.anchor_text || '')}</td>
    `;
    resultsBody.appendChild(tr);
    applyFilter();
  }
};

const saveSession = () => {
  try {
    sessionStorage.setItem(sessionKey, JSON.stringify(tableRows));
  } catch (_) {
    // ignore
  }
};

const loadSession = () => {
  try {
    const raw = sessionStorage.getItem(sessionKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
};

const loadResults = async () => {
  try {
    const res = await fetch('/api/get-url/results');
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    const data = await res.json().catch(() => ({}));
    const serverRows = Array.isArray(data.items) ? data.items : [];
    if (serverRows.length) {
      tableRows = serverRows;
      saveSession();
    } else if (!tableRows.length) {
      tableRows = loadSession();
    }
    renderRows(tableRows);
  } catch (_) {
    appendLog('Không thể tải dữ liệu cũ.');
  }
};

const updateFilterOptions = () => {
  if (!filterEl) return;
  const current = filterEl.value || '';
  const keywords = Array.from(new Set(tableRows.map((r) => String(r.keyword || '').trim()).filter(Boolean)));
  filterEl.innerHTML = '';
  const allOpt = document.createElement('option');
  allOpt.value = '';
  allOpt.textContent = 'Tất cả';
  filterEl.appendChild(allOpt);
  keywords.forEach((kw) => {
    const opt = document.createElement('option');
    opt.value = kw;
    opt.textContent = kw;
    filterEl.appendChild(opt);
  });
  filterEl.value = keywords.includes(current) ? current : '';
};

const getFilteredRows = () => {
  const value = String(filterEl?.value || '');
  if (!value) return tableRows;
  return tableRows.filter((row) => String(row.keyword || '') === value);
};

const applyFilter = () => {
  updateFilterOptions();
  const value = String(filterEl?.value || '').toLowerCase();
  const rows = resultsBody?.querySelectorAll('tr') || [];
  rows.forEach((row) => {
    const keyword = row.dataset.keyword || '';
    if (!value || keyword === value) {
      row.style.display = '';
    } else {
      row.style.display = 'none';
    }
  });
  if (resultCountEl) {
    const count = getFilteredRows().length;
    resultCountEl.textContent = `${count} kết quả`;
  }
};

const exportGetUrl = async () => {
  const value = String(filterEl?.value || '');
  const rows = tableRows.filter((row) => {
    if (!value) return true;
    return String(row.keyword || '') === value;
  }).map((row) => ({
    url: row.url || '',
    char_count: row.char_count ?? '',
    anchor_text: row.anchor_text || ''
  }));
  if (!rows.length) {
    appendLog('Không có dữ liệu để xuất.');
    return;
  }
  const res = await fetch('/api/export-table?format=xlsx', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rows })
  });
  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    appendLog(data.error || 'Không thể xuất file.');
    return;
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename=\"?([^\";]+)\"?/i);
  const filename = match ? match[1] : 'get-url.xlsx';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 0);
};

const loadStatus = async () => {
  try {
    const res = await fetch('/api/get-url/status');
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    setStatus({ state: data.state || 'idle', total: data.total ?? 0, count: data.count ?? 0 });
    if (data.state === 'running') {
      startBtn.disabled = true;
      stopBtn.disabled = false;
    }
  } catch (_) {
    // ignore
  }
};

startBtn?.addEventListener('click', async () => {
  const keywords = (keywordsEl?.value || '')
    .split('\n')
    .map((k) => k.trim())
    .filter(Boolean);
  if (!keywords.length) {
    appendLog('Nhập từ khóa để quét.');
    return;
  }
  const excludes = (excludeEl?.value || '')
    .split('\n')
    .map((k) => k.trim())
    .filter(Boolean);
  const topUrl = Number.parseInt(topEl?.value || '0', 10) || 0;
  if (!topUrl) {
    appendLog('Top URL không hợp lệ.');
    return;
  }

  startBtn.disabled = true;
  stopBtn.disabled = false;
  const res = await fetch('/api/get-url/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      keywords,
      excludeList: excludes,
      topUrl
    })
  });
  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    appendLog(data.error || 'Không thể bắt đầu.');
    startBtn.disabled = false;
    stopBtn.disabled = true;
  }
});

stopBtn?.addEventListener('click', async () => {
  await fetch('/api/get-url/stop', { method: 'POST' });
  stopBtn.disabled = true;
  startBtn.disabled = false;
});

clearBtn?.addEventListener('click', async () => {
  await fetch('/api/get-url/clear', { method: 'POST' });
  tableRows = [];
  saveSession();
  renderRows(tableRows);
});

logoutBtn?.addEventListener('click', async () => {
  await fetch('/api/logout', { method: 'POST' });
  window.location.href = '/login';
});

const stream = new EventSource('/api/stream');

stream.addEventListener('geturl_status', (event) => {
  const data = JSON.parse(event.data || '{}');
  setStatus({
    state: data.state || 'idle',
    total: data.total ?? 0,
    count: data.count ?? 0,
    keyword: data.keyword
  });
});

stream.addEventListener('geturl_log', (event) => {
  const data = JSON.parse(event.data || '{}');
  if (data.message) appendLog(data.message);
});

stream.addEventListener('geturl_item', (event) => {
  const data = JSON.parse(event.data || '{}');
  appendRow(data);
});

stream.addEventListener('geturl_done', (event) => {
  const data = JSON.parse(event.data || '{}');
  appendLog(data.cancelled ? 'Tiến trình đã dừng.' : 'Hoàn tất quet URL.');
  startBtn.disabled = false;
  stopBtn.disabled = true;
});

stream.addEventListener('geturl_captcha', (event) => {
  const data = JSON.parse(event.data || '{}');
  appendLog(`Phát hiện CAPTCHA: ${data.keyword || ''} (start ${data.start}).`);
});

stream.onerror = () => {
  appendLog('Mất kết nối tới server.');
};

updatePages();
tableRows = loadSession();
renderRows(tableRows);
loadResults();
loadStatus();

[topEl, keywordsEl].forEach((el) => {
  if (el) el.addEventListener('input', updatePages);
});

filterEl?.addEventListener('change', applyFilter);
exportBtn?.addEventListener('click', exportGetUrl);
