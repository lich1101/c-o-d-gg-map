const $ = (id) => document.getElementById(id);

const keywordInput = $('keyword');
const limitInput = $('limit');
const centerLatInput = $('centerLat');
const centerLngInput = $('centerLng');
const radiusInput = $('radiusKm');
const headfulInput = $('headful');
const captchaApiKeyInput = $('captchaApiKey');
const startBtn = $('startBtn');
const stopBtn = $('stopBtn');
const logoutBtn = $('logoutBtn');
const mapSearchInput = $('mapSearch');
const searchResults = $('searchResults');
const locateBtn = $('locateBtn');
const fitBtn = $('fitBtn');
const clearCenterBtn = $('clearCenterBtn');
const mapLinkInput = $('mapLinkInput');
const applyMapLinkBtn = $('applyMapLinkBtn');
const exportXlsx = $('exportXlsx');
const exportCsv = $('exportCsv');
const statusEl = $('status');
const progressBar = $('progressBar');
const countEl = $('count');
const totalEl = $('total');
const logStream = $('logStream');
const resultsBody = $('resultsBody');

let currentState = 'idle';

const DEFAULT_CENTER = { lat: 21.028511, lng: 105.804817 };
let map;
let markersLayer;
let centerMarker = null;
let radiusCircle = null;
let markersBounds = null;
let userInteracted = false;
let searchTimer = null;
let activeSearchId = 0;

const parseNumber = (value) => {
  const num = Number.parseFloat(value);
  return Number.isFinite(num) ? num : null;
};

const escapeHtml = (value) => {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const setStatus = ({ state, total = 0, count = 0 }) => {
  currentState = state;
  statusEl.textContent = state === 'running' ? 'Dang chay' : state === 'done' ? 'Hoan tat' : state === 'cancelled' ? 'Da dung' : 'Idle';
  totalEl.textContent = total || 0;
  countEl.textContent = count || 0;

  const percent = total > 0 ? Math.min(100, Math.round((count / total) * 100)) : 0;
  progressBar.style.width = `${percent}%`;

  stopBtn.disabled = state !== 'running';
  startBtn.disabled = state === 'running';
};

const appendLog = (message) => {
  const time = new Date().toLocaleTimeString();
  const line = document.createElement('div');
  line.textContent = `[${time}] ${message}`;
  logStream.appendChild(line);
  logStream.scrollTop = logStream.scrollHeight;
};

const clearTable = () => {
  resultsBody.innerHTML = '';
};

const addRow = (index, data) => {
  const name = escapeHtml(data.name || '');
  const category = escapeHtml(data.category || '');
  const rating = escapeHtml(data.rating || '');
  const reviewCount = escapeHtml(data.review_count || '');
  const address = escapeHtml(data.address || '');
  const phone = escapeHtml(data.phone || '');
  const website = escapeHtml(data.website || '');
  const lat = escapeHtml(data.lat || '');
  const lng = escapeHtml(data.lng || '');
  const mapUrl = escapeHtml(data.map_url || '');

  const row = document.createElement('tr');
  row.innerHTML = `
    <td>${index}</td>
    <td><span class="truncate" title="${name}">${name}</span></td>
    <td><span class="truncate" title="${category}">${category}</span></td>
    <td>${rating}</td>
    <td>${reviewCount}</td>
    <td><span class="truncate" title="${address}">${address}</span></td>
    <td><span class="truncate" title="${phone}">${phone}</span></td>
    <td><span class="truncate" title="${website}">${website}</span></td>
    <td>${lat}</td>
    <td>${lng}</td>
    <td>${mapUrl ? `<a href="${mapUrl}" target="_blank" rel="noopener">Mo</a>` : ''}</td>
  `;
  resultsBody.appendChild(row);
};

const disableExports = () => {
  exportXlsx.disabled = true;
  exportCsv.disabled = true;
};

const enableExports = () => {
  exportXlsx.disabled = false;
  exportCsv.disabled = false;
};

const initMap = () => {
  map = L.map('map', {
    zoomControl: true,
    scrollWheelZoom: true,
    zoomAnimation: true,
    fadeAnimation: true,
    markerZoomAnimation: true
  }).setView([DEFAULT_CENTER.lat, DEFAULT_CENTER.lng], 13);

  L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap, &copy; CARTO'
  }).addTo(map);

  markersLayer = L.layerGroup().addTo(map);

  map.on('click', (event) => {
    const { lat, lng } = event.latlng;
    setCenter(lat, lng, { updateInputs: true, fly: true });
  });

  map.on('dragstart', () => {
    userInteracted = true;
  });

  map.on('zoomstart', () => {
    userInteracted = true;
  });
};

const setCenter = (lat, lng, { updateInputs = false, fly = false } = {}) => {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    clearCenter();
    return;
  }

  if (!centerMarker) {
    const centerIcon = L.divIcon({
      className: 'center-marker-icon',
      html: '<div class="center-marker-inner"></div>',
      iconSize: [24, 24],
      iconAnchor: [12, 12]
    });
    centerMarker = L.marker([lat, lng], { draggable: true, icon: centerIcon }).addTo(map);
    centerMarker.on('dragend', (event) => {
      const pos = event.target.getLatLng();
      setCenter(pos.lat, pos.lng, { updateInputs: true, fly: false });
    });
  } else {
    centerMarker.setLatLng([lat, lng]);
  }

  if (updateInputs) {
    centerLatInput.value = lat.toFixed(6);
    centerLngInput.value = lng.toFixed(6);
  }

  if (fly) {
    map.panTo([lat, lng]);
  }

  updateRadiusCircle();
};

const clearCenter = () => {
  if (centerMarker) {
    map.removeLayer(centerMarker);
    centerMarker = null;
  }
  if (radiusCircle) {
    map.removeLayer(radiusCircle);
    radiusCircle = null;
  }
};

const updateRadiusCircle = () => {
  if (!centerMarker) {
    if (radiusCircle) {
      map.removeLayer(radiusCircle);
      radiusCircle = null;
    }
    return;
  }

  const radiusKm = parseNumber(radiusInput.value);
  if (!radiusKm || radiusKm <= 0) {
    if (radiusCircle) {
      map.removeLayer(radiusCircle);
      radiusCircle = null;
    }
    return;
  }

  const { lat, lng } = centerMarker.getLatLng();
  const radiusMeters = radiusKm * 1000;

  if (!radiusCircle) {
    radiusCircle = L.circle([lat, lng], {
      radius: radiusMeters,
      color: '#e85d34',
      fillColor: '#ff6a3d',
      fillOpacity: 0.12,
      weight: 2.5,
      dashArray: '6, 6'
    }).addTo(map);
  } else {
    radiusCircle.setLatLng([lat, lng]);
    radiusCircle.setRadius(radiusMeters);
  }

  fitMapToCircle();
};

const fitMapToCircle = () => {
  if (!radiusCircle) return;
  const bounds = radiusCircle.getBounds();
  if (!bounds.isValid()) return;
  map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
};

const syncCenterFromInputs = () => {
  const lat = parseNumber(centerLatInput.value);
  const lng = parseNumber(centerLngInput.value);

  if (lat === null || lng === null) {
    clearCenter();
    return;
  }

  setCenter(lat, lng, { updateInputs: false, fly: true });
};

const resetMapMarkers = () => {
  markersLayer.clearLayers();
  markersBounds = null;
  userInteracted = false;
};

const fitResults = () => {
  if (!markersBounds) return;
  map.fitBounds(markersBounds, { padding: [30, 30] });
};

const addPlaceMarker = (data) => {
  const lat = parseNumber(data.lat);
  const lng = parseNumber(data.lng);
  if (lat === null || lng === null) return;

  const placeIcon = L.divIcon({
    className: 'place-marker-icon',
    html: '<div class="place-marker-dot"></div>',
    iconSize: [14, 14],
    iconAnchor: [7, 7]
  });
  const marker = L.marker([lat, lng], { icon: placeIcon }).addTo(markersLayer);

  const name = escapeHtml(data.name || 'Dia diem');
  const address = escapeHtml(data.address || '');
  const category = escapeHtml(data.category || '');
  const rating = data.rating ? escapeHtml(data.rating) : '—';
  const popupContent = `
    <div class="map-popup">
      <div class="map-popup-title">${name}</div>
      ${category ? `<div class="map-popup-category">${category}</div>` : ''}
      ${address ? `<div class="map-popup-address">${address}</div>` : ''}
      ${rating !== '—' ? `<div class="map-popup-rating">★ ${rating}</div>` : ''}
    </div>
  `;
  marker.bindPopup(popupContent, {
    minWidth: 220,
    maxWidth: 280,
    className: 'custom-popup'
  });

  if (!markersBounds) {
    markersBounds = L.latLngBounds([[lat, lng]]);
  } else {
    markersBounds.extend([lat, lng]);
  }

  if (!userInteracted && !centerMarker) {
    const sw = markersBounds.getSouthWest();
    const ne = markersBounds.getNorthEast();
    const singlePoint = sw.lat === ne.lat && sw.lng === ne.lng;
    if (singlePoint) {
      map.setView([lat, lng], 15);
    } else {
      map.fitBounds(markersBounds, { padding: [30, 30] });
    }
  }
};

const clearSearchResults = () => {
  searchResults.innerHTML = '';
  searchResults.classList.remove('active');
};

let lastSearchItems = [];

const applySearchResult = (item) => {
  if (!item) return;
  const lat = Number.parseFloat(item.lat);
  const lng = Number.parseFloat(item.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  setCenter(lat, lng, { updateInputs: true, fly: true });
  map.setView([lat, lng], 15);
  mapSearchInput.value = item.display_name || '';
  clearSearchResults();
};

const renderSearchResults = (items) => {
  lastSearchItems = items;
  searchResults.innerHTML = '';

  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'search-empty';
    empty.textContent = 'Khong tim thay ket qua.';
    searchResults.appendChild(empty);
    searchResults.classList.add('active');
    return;
  }

  items.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'search-item';
    row.textContent = item.display_name || 'Khong ro ten';
    row.addEventListener('click', () => applySearchResult(item));
    searchResults.appendChild(row);
  });
  searchResults.classList.add('active');
};

const runSearch = async (query) => {
  const searchId = ++activeSearchId;
  appendLog('Dang tim tren Google Maps...');

  const res = await fetch(`/api/google-maps-search?q=${encodeURIComponent(query)}`);

  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }

  if (!res.ok) {
    clearSearchResults();
    const data = await res.json().catch(() => ({}));
    appendLog(data.error || 'Khong tim thay ket qua.');
    return;
  }

  const data = await res.json().catch(() => ({ results: [] }));
  if (searchId !== activeSearchId) return;
  const items = Array.isArray(data.results) ? data.results : [];
  if (items.length) {
    appendLog(`Tim thay ${items.length} dia diem tren Google Maps.`);
  }
  renderSearchResults(items);
};

let centerInputTimer = null;
centerLatInput.addEventListener('input', () => {
  clearTimeout(centerInputTimer);
  centerInputTimer = setTimeout(syncCenterFromInputs, 300);
});
centerLngInput.addEventListener('input', () => {
  clearTimeout(centerInputTimer);
  centerInputTimer = setTimeout(syncCenterFromInputs, 300);
});
radiusInput.addEventListener('input', () => {
  updateRadiusCircle();
});
radiusInput.addEventListener('change', () => {
  updateRadiusCircle();
});

mapSearchInput.addEventListener('input', () => {
  const query = mapSearchInput.value.trim();
  clearTimeout(searchTimer);
  if (query.length < 2) {
    clearSearchResults();
    return;
  }
  searchTimer = setTimeout(() => runSearch(query), 400);
});

mapSearchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && lastSearchItems.length) {
    event.preventDefault();
    applySearchResult(lastSearchItems[0]);
  }
  if (event.key === 'Escape') {
    clearSearchResults();
  }
});

document.addEventListener('click', (event) => {
  if (event.target === mapSearchInput) return;
  if (searchResults.contains(event.target)) return;
  clearSearchResults();
});

locateBtn.addEventListener('click', () => {
  if (!navigator.geolocation) {
    appendLog('Trinh duyet khong ho tro dinh vi.');
    return;
  }

  const originalText = locateBtn.textContent;
  locateBtn.disabled = true;
  locateBtn.textContent = 'Dang dinh vi...';

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude, longitude } = pos.coords;
      setCenter(latitude, longitude, { updateInputs: true, fly: true });
      map.setView([latitude, longitude], 15);
      locateBtn.disabled = false;
      locateBtn.textContent = originalText;
      appendLog('Da lay vi tri hien tai.');
    },
    (err) => {
      locateBtn.disabled = false;
      locateBtn.textContent = originalText;
      appendLog(`Khong the lay vi tri: ${err.message || 'Khong xac dinh'}.`);
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
  );
});

fitBtn.addEventListener('click', () => {
  fitResults();
});

clearCenterBtn.addEventListener('click', () => {
  centerLatInput.value = '';
  centerLngInput.value = '';
  mapLinkInput.value = '';
  clearCenter();
  updateRadiusCircle();
});

const applyMapLink = async () => {
  const link = mapLinkInput.value.trim();
  if (!link) return;

  const url = `/api/parse-map-link?url=${encodeURIComponent(link)}`;
  const res = await fetch(url);

  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    appendLog(data.error || 'Khong the lay toa do tu link.');
    return;
  }

  const lat = Number(data.lat);
  const lng = Number(data.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    appendLog('Khong tim thay toa do hop le trong link.');
    return;
  }

  centerLatInput.value = lat.toFixed(6);
  centerLngInput.value = lng.toFixed(6);
  setCenter(lat, lng, { updateInputs: false, fly: true });
  map.setView([lat, lng], 15);
  appendLog(`Da ap dung toa do tu link: ${lat.toFixed(6)}, ${lng.toFixed(6)}`);
};

applyMapLinkBtn?.addEventListener('click', applyMapLink);
mapLinkInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    applyMapLink();
  }
});

startBtn.addEventListener('click', async () => {
  const keyword = keywordInput.value.trim();
  const limit = Number.parseInt(limitInput.value, 10);
  const centerLat = centerLatInput.value.trim();
  const centerLng = centerLngInput.value.trim();
  const radiusKm = radiusInput.value.trim();

  if (!keyword || !Number.isFinite(limit) || limit <= 0) {
    appendLog('Vui long nhap tu khoa va so luong hop le.');
    return;
  }

  clearTable();
  logStream.innerHTML = '';
  resetMapMarkers();
  disableExports();
  setStatus({ state: 'running', total: limit, count: 0 });

  const res = await fetch('/api/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      keyword,
      limit,
      headful: headfulInput.checked,
      captchaApiKey: captchaApiKeyInput?.value?.trim() || null,
      centerLat: centerLat ? Number(centerLat) : null,
      centerLng: centerLng ? Number(centerLng) : null,
      radiusKm: radiusKm ? Number(radiusKm) : null
    })
  });

  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    appendLog(data.error || 'Khong the bat dau.');
    setStatus({ state: 'idle', total: 0, count: 0 });
  }
});

stopBtn.addEventListener('click', async () => {
  if (currentState !== 'running') return;
  await fetch('/api/stop', { method: 'POST' });
});

logoutBtn?.addEventListener('click', async () => {
  await fetch('/api/logout', { method: 'POST' });
  window.location.href = '/login';
});

exportXlsx.addEventListener('click', () => {
  window.location.href = '/api/export?format=xlsx';
});

exportCsv.addEventListener('click', () => {
  window.location.href = '/api/export?format=csv';
});

const stream = new EventSource('/api/stream');

stream.addEventListener('status', (event) => {
  const data = JSON.parse(event.data || '{}');
  setStatus(data);
});

stream.addEventListener('log', (event) => {
  const data = JSON.parse(event.data || '{}');
  if (data.message) appendLog(data.message);
});

stream.addEventListener('item', (event) => {
  const data = JSON.parse(event.data || '{}');
  addRow(data.index, data.data || {});
  addPlaceMarker(data.data || {});
});

stream.addEventListener('done', (event) => {
  const data = JSON.parse(event.data || '{}');
  if (data.cancelled) {
    appendLog('Tien trinh da dung.');
  } else if (data.empty) {
    appendLog('Khong co du lieu de xuat.');
  } else {
    appendLog('Hoan tat. Ban co the tai file Excel/CSV.');
    enableExports();
  }
  setStatus({ state: data.cancelled ? 'cancelled' : 'done', total: Number(totalEl.textContent) || 0, count: Number(countEl.textContent) || 0 });
});

stream.addEventListener('joberror', (event) => {
  const data = JSON.parse(event.data || '{}');
  appendLog(data.message || 'Co loi xay ra.');
  setStatus({ state: 'idle', total: 0, count: 0 });
});

stream.onerror = () => {
  appendLog('Mat ket noi toi server.');
};

initMap();
