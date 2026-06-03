const $ = (id) => document.getElementById(id);

const domainListEl = $('domainList');
const domainNameInput = $('domainNameInput');
const domainValueInput = $('domainValueInput');
const addDomainBtn = $('addDomainBtn');
const keywordBulk = $('keywordBulk');
const addKeywordBtn = $('addKeywordBtn');
const startRankBtn = $('startRankBtn');
const stopRankBtn = $('stopRankBtn');
const rankStatus = $('rankStatus');
const rankProgress = $('rankProgress');
const rankCount = $('rankCount');
const rankTotal = $('rankTotal');
const rankLog = $('rankLog');
const keywordTableBody = $('keywordTableBody');
const rankNotice = $('rankNotice');
const logoutBtn = $('logoutBtn');
const selectAllKeywords = $('selectAllKeywords');
const rankFilter = $('rankFilter');
const rankExport = $('rankExport');
const rankResultCount = $('rankResultCount');

let domains = [];
let activeDomainId = null;
let keywordsById = new Map();
let selectedKeywordIds = new Set();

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
  if (!rankLog) return;
  const line = document.createElement('div');
  line.className = 'log-line';
  const stamp = new Date().toLocaleTimeString('vi-VN', { hour12: false });
  line.textContent = `[${stamp}] ${message}`;
  rankLog.appendChild(line);
  rankLog.scrollTop = rankLog.scrollHeight;
};

const getStatusMeta = (state) => {
  const s = String(state || 'idle').toLowerCase();
  if (s === 'running' || s === 'checking') return { label: 'Đang quét', cls: 'running' };
  if (s === 'captcha') return { label: 'Cần CAPTCHA', cls: 'captcha' };
  if (s === 'done' || s === 'found') return { label: 'Hoàn tất', cls: 'done' };
  if (s === 'error') return { label: 'Lỗi', cls: 'error' };
  if (s === 'cancelled') return { label: 'Đã dừng', cls: 'cancelled' };
  return { label: 'Chờ', cls: 'idle' };
};

const setStatus = ({ state, total, count, keyword }) => {
  if (rankStatus) {
    const meta = getStatusMeta(state);
    rankStatus.textContent = meta.label;
    rankStatus.className = `status-value status-badge ${meta.cls}`;
  }
  if (rankTotal) rankTotal.textContent = total ?? 0;
  if (rankCount) rankCount.textContent = count ?? 0;
  if (rankProgress) {
    const pct = total ? Math.min(100, Math.round((count / total) * 100)) : 0;
    rankProgress.style.width = `${pct}%`;
  }
  if (keyword) {
    appendLog(`Đang quét: ${keyword}`);
  }
};

const formatDate = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('vi-VN');
};

const renderDomains = () => {
  if (!domainListEl) return;
  domainListEl.innerHTML = '';
  if (!domains.length) {
    const empty = document.createElement('div');
    empty.className = 'domain-empty';
    empty.textContent = 'Chưa có domain. Hãy thêm domain mới.';
    domainListEl.appendChild(empty);
    return;
  }

  domains.forEach((domain) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'domain-item';
    if (domain.id === activeDomainId) btn.classList.add('active');

    const name = document.createElement('div');
    name.className = 'domain-name';
    name.textContent = domain.name;

    const host = document.createElement('div');
    host.className = 'domain-host';
    host.textContent = domain.domain;

    btn.append(name, host);
    btn.addEventListener('click', () => {
      activeDomainId = domain.id;
      renderDomains();
      loadKeywords(activeDomainId);
    });
    domainListEl.appendChild(btn);
  });
};

const renderKeywords = (items) => {
  keywordsById = new Map();
  if (!keywordTableBody) return;
  keywordTableBody.innerHTML = '';

  if (!items.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 7;
    cell.className = 'table-empty';
    cell.textContent = 'Chưa có từ khóa nào.';
    row.appendChild(cell);
    keywordTableBody.appendChild(row);
    if (selectAllKeywords) {
      selectAllKeywords.checked = false;
      selectAllKeywords.indeterminate = false;
      selectAllKeywords.disabled = true;
    }
    if (rankResultCount) rankResultCount.textContent = '0 kết quả';
    return;
  }

  if (selectAllKeywords) selectAllKeywords.disabled = false;
  const nextSelected = new Set();
  items.forEach((item) => {
    keywordsById.set(item.id, item);
    if (selectedKeywordIds.has(item.id)) {
      nextSelected.add(item.id);
    }
    const row = document.createElement('tr');
    row.dataset.id = item.id;
    row.dataset.keyword = String(item.keyword || '').toLowerCase();
    row.innerHTML = `
      <td class="col-select"><input type="checkbox" class="keyword-check" data-id="${item.id}" /></td>
      <td>${renderTruncate(item.keyword)}</td>
      <td>${item.rank ?? ''}</td>
      <td>${renderTruncate(item.anchor_text || '')}</td>
      <td class="cell-url">${renderUrlIcon(item.url)}</td>
      <td><span class="status-pill ${escapeHtml(item.status || 'idle')}">${escapeHtml(item.status || 'idle')}</span></td>
      <td>${formatDate(item.last_checked_at)}</td>
    `;
    keywordTableBody.appendChild(row);
  });
  selectedKeywordIds = nextSelected;
  const checks = keywordTableBody.querySelectorAll('.keyword-check');
  checks.forEach((input) => {
    const id = input.getAttribute('data-id');
    if (selectedKeywordIds.has(id)) input.checked = true;
    input.addEventListener('change', () => {
      if (input.checked) {
        selectedKeywordIds.add(id);
      } else {
        selectedKeywordIds.delete(id);
      }
      updateSelectAllState();
    });
  });
  updateSelectAllState();
  applyRankFilter();
};

const updateKeywordRow = (payload) => {
  if (!payload?.keywordId) return;
  const row = keywordTableBody?.querySelector(`tr[data-id="${payload.keywordId}"]`);
  if (!row) return;
  const cells = row.querySelectorAll('td');
  if (cells.length < 7) return;
  if (payload.keyword) {
    cells[1].innerHTML = renderTruncate(payload.keyword);
    row.dataset.keyword = String(payload.keyword || '').toLowerCase();
  }
  cells[2].textContent = payload.rank ?? '';
  cells[3].innerHTML = renderTruncate(payload.anchor_text || '');
  cells[4].innerHTML = renderUrlIcon(payload.url);
  cells[5].innerHTML = `<span class="status-pill ${escapeHtml(payload.status || 'idle')}">${escapeHtml(payload.status || 'idle')}</span>`;
  cells[6].textContent = formatDate(payload.last_checked_at);
  applyRankFilter();
};

const updateSelectAllState = () => {
  if (!selectAllKeywords) return;
  const total = keywordTableBody?.querySelectorAll('.keyword-check').length || 0;
  const selected = selectedKeywordIds.size;
  selectAllKeywords.checked = total > 0 && selected === total;
  selectAllKeywords.indeterminate = selected > 0 && selected < total;
};

const applyRankFilter = () => {
  const q = String(rankFilter?.value || '').trim().toLowerCase();
  const rows = keywordTableBody?.querySelectorAll('tr') || [];
  let visibleCount = 0;
  rows.forEach((row) => {
    if (!row.dataset.id) return;
    const keyword = row.dataset.keyword || '';
    if (!q || keyword.includes(q)) {
      row.style.display = '';
      visibleCount += 1;
    } else {
      row.style.display = 'none';
    }
  });
  if (rankResultCount) rankResultCount.textContent = `${visibleCount} kết quả`;
};

const exportRank = async () => {
  const q = String(rankFilter?.value || '').trim().toLowerCase();
  const rows = Array.from(keywordsById.values()).filter((item) => {
    if (!q) return true;
    return String(item.keyword || '').toLowerCase().includes(q);
  }).map((item) => ({
    keyword: item.keyword || '',
    rank: item.rank ?? '',
    anchor_text: item.anchor_text || '',
    url: item.url || '',
    status: item.status || '',
    last_checked_at: item.last_checked_at || ''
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
  const filename = match ? match[1] : 'rank.xlsx';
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

const loadConfig = async () => {
  try {
    const res = await fetch('/api/config');
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (rankNotice) {
      if (data.supabaseEnabled === false) {
        rankNotice.textContent = 'Cần cấu hình SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY để dùng chức năng này.';
      } else {
        rankNotice.textContent = '';
      }
    }
  } catch (_) {
    // ignore
  }
};

const loadDomains = async () => {
  try {
    const res = await fetch('/api/rank/domains');
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      appendLog(data.error || 'Không thể tải domain.');
      return;
    }
    const data = await res.json().catch(() => ({}));
    domains = Array.isArray(data.items) ? data.items : [];
    if (!activeDomainId && domains.length) {
      activeDomainId = domains[0].id;
    }
    renderDomains();
    if (activeDomainId) {
      loadKeywords(activeDomainId);
    }
  } catch (_) {
    appendLog('Không thể kết nối server.');
  }
};

const loadStatus = async () => {
  try {
    const res = await fetch('/api/rank/status');
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    setStatus({
      state: data.state || 'idle',
      total: data.total ?? 0,
      count: data.count ?? 0
    });
    if (data.state === 'running') {
      startRankBtn.disabled = true;
      stopRankBtn.disabled = false;
    }
  } catch (_) {
    // ignore
  }
};

const loadKeywords = async (domainId) => {
  if (!domainId) return;
  try {
    const res = await fetch(`/api/rank/domains/${encodeURIComponent(domainId)}/keywords`);
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      appendLog(data.error || 'Không thể tải từ khóa.');
      return;
    }
    const data = await res.json().catch(() => ({}));
    renderKeywords(Array.isArray(data.items) ? data.items : []);
  } catch (_) {
    appendLog('Không thể kết nối server.');
  }
};

addDomainBtn?.addEventListener('click', async () => {
  const name = domainNameInput?.value.trim();
  const domain = domainValueInput?.value.trim();
  if (!name || !domain) {
    appendLog('Nhập đầy đủ tên và domain.');
    return;
  }
  const res = await fetch('/api/rank/domains', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, domain })
  });
  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    appendLog(data.error || 'Không thể thêm domain.');
    return;
  }
  domainNameInput.value = '';
  domainValueInput.value = '';
  await loadDomains();
});

addKeywordBtn?.addEventListener('click', async () => {
  if (!activeDomainId) {
    appendLog('Hãy chọn domain trước.');
    return;
  }
  const lines = (keywordBulk?.value || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) {
    appendLog('Danh sách từ khóa trống.');
    return;
  }
  const res = await fetch(`/api/rank/domains/${encodeURIComponent(activeDomainId)}/keywords`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keywords: lines })
  });
  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    appendLog(data.error || 'Không thể thêm từ khóa.');
    return;
  }
  keywordBulk.value = '';
  await loadKeywords(activeDomainId);
});

startRankBtn?.addEventListener('click', async () => {
  if (!activeDomainId) {
    appendLog('Hãy chọn domain trước.');
    return;
  }
  if (!selectedKeywordIds.size) {
    appendLog('Hãy chọn ít nhất 1 từ khóa để quét.');
    return;
  }
  startRankBtn.disabled = true;
  stopRankBtn.disabled = false;
  const res = await fetch('/api/rank/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      domainId: activeDomainId,
      headful: false,
      keywordIds: Array.from(selectedKeywordIds)
    })
  });
  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    appendLog(data.error || 'Không thể bắt đầu.');
    startRankBtn.disabled = false;
    stopRankBtn.disabled = true;
  }
});

stopRankBtn?.addEventListener('click', async () => {
  await fetch('/api/rank/stop', { method: 'POST' });
  stopRankBtn.disabled = true;
  startRankBtn.disabled = false;
});

logoutBtn?.addEventListener('click', async () => {
  await fetch('/api/logout', { method: 'POST' });
  window.location.href = '/login';
});

const stream = new EventSource('/api/stream');

stream.addEventListener('rank_status', (event) => {
  const data = JSON.parse(event.data || '{}');
  setStatus({
    state: data.state || 'idle',
    total: data.total ?? 0,
    count: data.count ?? 0,
    keyword: data.keyword
  });
});

stream.addEventListener('rank_log', (event) => {
  const data = JSON.parse(event.data || '{}');
  if (data.message) appendLog(data.message);
});

stream.addEventListener('rank_item', (event) => {
  const data = JSON.parse(event.data || '{}');
  updateKeywordRow(data);
});

stream.addEventListener('rank_done', (event) => {
  const data = JSON.parse(event.data || '{}');
  if (data.cancelled) {
    appendLog('Tiến trình đã dừng.');
  } else {
    appendLog('Hoàn tất quet tu khoa.');
  }
  startRankBtn.disabled = false;
  stopRankBtn.disabled = true;
  if (activeDomainId) loadKeywords(activeDomainId);
});

stream.addEventListener('rank_captcha', (event) => {
  const data = JSON.parse(event.data || '{}');
  appendLog(`Phát hiện CAPTCHA: ${data.keyword || ''} (start ${data.start}). Hãy giải trên cửa sổ trình duyệt.`);
});

stream.onerror = () => {
  appendLog('Mất kết nối tới server.');
};

loadConfig();
loadDomains();
loadStatus();

selectAllKeywords?.addEventListener('change', () => {
  const checks = keywordTableBody?.querySelectorAll('.keyword-check') || [];
  selectedKeywordIds = new Set();
  checks.forEach((input) => {
    input.checked = selectAllKeywords.checked;
    const id = input.getAttribute('data-id');
    if (selectAllKeywords.checked && id) {
      selectedKeywordIds.add(id);
    }
  });
  updateSelectAllState();
});

rankFilter?.addEventListener('input', applyRankFilter);
rankExport?.addEventListener('click', exportRank);
