const $ = (id) => document.getElementById(id);

const keywordInput = $('keyword');
const limitInput = $('limit');
const limitModeSelect = $('limitMode');
const limitFieldWrap = $('limitFieldWrap');
const regionModeCenter = $('regionModeCenter');
const regionModePlace = $('regionModePlace');
const regionCenterWrap = $('regionCenterWrap');
const regionPlaceWrap = $('regionPlaceWrap');
const tabByPlace = $('tabByPlace');
const tabByCircle = $('tabByCircle');
const tabByDraw = $('tabByDraw');
const mapCenterControls = $('mapCenterControls');
const mapCenterNote = $('mapCenterNote');
const placeNameInput = $('placeNameInput');
const applyPlaceBtn = $('applyPlaceBtn');
const placeSearchResults = $('placeSearchResults');
const adminProvince = $('adminProvince');
const adminWard = $('adminWard');
const centerLatInput = $('centerLat');
const centerLngInput = $('centerLng');
const radiusInput = $('radiusKm');
const regionModeDraw = $('regionModeDraw');
const regionDrawWrap = $('regionDrawWrap');
const drawStartBtn = $('drawStartBtn');
const clearDrawBtn = $('clearDrawBtn');
const gridZoomInput = $('gridZoom');
const includeOutsidePointsInput = $('includeOutsidePoints');
const parallelTabsInput = $('parallelTabs');
const headfulInput = $('headful');
const captchaApiKeyInput = $('captchaApiKey');
const mapSelectorsInput = $('mapSelectorsInput');
const selectorConfigPath = $('selectorConfigPath');
const reloadSelectorsBtn = $('reloadSelectorsBtn');
const resetSelectorsBtn = $('resetSelectorsBtn');
const saveSelectorsBtn = $('saveSelectorsBtn');
const startBtn = $('startBtn');
const stopBtn = $('stopBtn');
const logoutBtn = $('logoutBtn');
const mapSearchInput = $('mapSearch');
const searchResults = $('searchResults');
const locateBtn = $('locateBtn');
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
let debugMode = true;
let tableRows = [];
let defaultMapSelectorsConfig = null;

const applyDebugMode = (enabled) => {
  debugMode = enabled;
  document.body.classList.toggle('debug-off', !enabled);
  if (headfulInput) {
    headfulInput.checked = enabled ? headfulInput.checked : false;
    headfulInput.disabled = !enabled;
  }
};

const loadConfig = async () => {
  try {
    const res = await fetch('/api/config');
    if (res.status === 401) { window.location.href = '/login'; return; }
    const data = await res.json().catch(() => ({}));
    applyDebugMode(data.debugMode !== false);
    if (selectorConfigPath && data.mapSelectorsConfigPath) selectorConfigPath.textContent = data.mapSelectorsConfigPath;
  } catch (_) {
    // Neu khong lay duoc config, giu nguyen che do mac dinh.
  }
};

const loadMapSelectorsConfig = async () => {
  if (!mapSelectorsInput) return;
  try {
    const res = await fetch('/api/map-selectors');
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    const data = await res.json().catch(() => ({}));
    defaultMapSelectorsConfig = data.defaults || null;
    if (selectorConfigPath && data.configPath) selectorConfigPath.textContent = data.configPath;
    mapSelectorsInput.value = JSON.stringify(data.selectors || {}, null, 2);
  } catch (_) {
    mapSelectorsInput.value = '{\n  "error": "Không tải được cấu hình selector"\n}';
  }
};

const DEFAULT_CENTER = { lat: 21.028511, lng: 105.804817 };
const CARTO_STYLE = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
let map;
let placeFeatures = [];
let centerMarker = null;
let markersBounds = null;
let userInteracted = false;
let searchTimer = null;
let activeSearchId = 0;
let currentBoundary = null;
let currentGridCells = [];
let gridCenterMarkers = [];
let drawControl = null;
let drawModeActive = false;
let drawLocked = false;
let drawSnapshot = null;
let drawControlAttached = false;
let lockedBoundary = null;
let mapHovering = false;

const parseNumber = (value) => {
  const num = Number.parseFloat(value);
  return Number.isFinite(num) ? num : null;
};

const haversineKm = (lat1, lon1, lat2, lon2) => {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

const escapeHtml = (value) => {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const comboSelects = new Map();

const createComboSelect = (selectEl, { searchable = false, searchPlaceholder = 'Tim...' } = {}) => {
  if (!selectEl) return null;
  if (comboSelects.has(selectEl)) return comboSelects.get(selectEl);

  const wrapper = document.createElement('div');
  wrapper.className = 'combo-select';
  selectEl.parentNode.insertBefore(wrapper, selectEl);
  wrapper.appendChild(selectEl);
  selectEl.classList.add('combo-native');

  const display = document.createElement('button');
  display.type = 'button';
  display.className = 'combo-display';
  display.setAttribute('aria-haspopup', 'listbox');
  display.setAttribute('aria-expanded', 'false');

  const displayText = document.createElement('span');
  displayText.className = 'combo-text';
  const displayChevron = document.createElement('span');
  displayChevron.className = 'combo-chevron';
  display.append(displayText, displayChevron);
  wrapper.appendChild(display);

  const dropdown = document.createElement('div');
  dropdown.className = 'combo-dropdown';

  let searchInput = null;
  if (searchable) {
    const searchWrap = document.createElement('div');
    searchWrap.className = 'combo-search-wrap';
    searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.className = 'combo-search';
    searchInput.placeholder = searchPlaceholder;
    searchWrap.appendChild(searchInput);
    dropdown.appendChild(searchWrap);
  }

  const optionsEl = document.createElement('div');
  optionsEl.className = 'combo-options';
  dropdown.appendChild(optionsEl);
  wrapper.appendChild(dropdown);

  const updateDisplay = () => {
    const selected = selectEl.options[selectEl.selectedIndex];
    const text = selected?.textContent?.trim() || '';
    displayText.textContent = text || '--';
  };

  const rebuildOptions = () => {
    const filter = searchInput ? searchInput.value.trim().toLowerCase() : '';
    const options = Array.from(selectEl.options || []);
    optionsEl.innerHTML = '';

    const matches = options.filter((opt) => {
      const text = (opt.textContent || '').toLowerCase();
      return !filter || text.includes(filter);
    });

    if (!matches.length) {
      const empty = document.createElement('div');
      empty.className = 'combo-empty';
      empty.textContent = 'Khong tim thay.';
      optionsEl.appendChild(empty);
      return;
    }

    matches.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'combo-option';
      btn.textContent = opt.textContent || '';
      if (opt.value === selectEl.value) btn.classList.add('selected');
      if (!opt.value) btn.classList.add('placeholder');
      if (opt.disabled) btn.disabled = true;
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        selectEl.value = opt.value;
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        updateDisplay();
        setOpen(false);
      });
      optionsEl.appendChild(btn);
    });
  };

  const setOpen = (open) => {
    if (open && selectEl.disabled) return;
    wrapper.classList.toggle('open', open);
    display.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      if (searchInput) {
        searchInput.value = '';
        requestAnimationFrame(() => searchInput.focus());
      }
      rebuildOptions();
    }
  };

  const updateDisabled = () => {
    wrapper.classList.toggle('is-disabled', selectEl.disabled);
    display.disabled = selectEl.disabled;
  };

  display.addEventListener('click', () => {
    if (selectEl.disabled) return;
    setOpen(!wrapper.classList.contains('open'));
  });

  if (searchInput) {
    searchInput.addEventListener('input', rebuildOptions);
  }

  selectEl.addEventListener('change', () => {
    updateDisplay();
    rebuildOptions();
  });

  document.addEventListener('click', (event) => {
    if (!wrapper.contains(event.target)) setOpen(false);
  });

  updateDisabled();
  updateDisplay();
  rebuildOptions();

  const api = {
    refresh: () => {
      updateDisabled();
      updateDisplay();
      rebuildOptions();
    },
    close: () => setOpen(false)
  };

  comboSelects.set(selectEl, api);
  return api;
};

const refreshComboSelect = (selectEl) => {
  comboSelects.get(selectEl)?.refresh();
};

const setStatus = ({ state, total = 0, count = 0 }) => {
  currentState = state;
  statusEl.textContent = state === 'running' ? 'Dang chay' : state === 'done' ? 'Hoan tat' : state === 'cancelled' ? 'Da dung' : 'Idle';
  totalEl.textContent = total === 0 ? '∞' : total;
  countEl.textContent = count || 0;

  const percent = total > 0 ? Math.min(100, Math.round((count / total) * 100)) : 0;
  progressBar.style.width = total === 0 ? `${Math.min(95, percent)}%` : `${percent}%`;

  stopBtn.disabled = state !== 'running';
  startBtn.disabled = state === 'running';

  const running = state === 'running';
  if (drawStartBtn) drawStartBtn.disabled = running;
  if (clearDrawBtn) clearDrawBtn.disabled = running;
  setDrawLocked(running);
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
  tableRows = [];
};

const addRow = (index, data) => {
  const rowData = {
    'Ten': data.name || '',
    'Danh muc': data.category || '',
    'Danh gia': data.rating || '',
    'So review': data.review_count || '',
    'Dia chi': data.address || '',
    'Dien thoai': data.phone || '',
    'Website': data.website || '',
    'Lat': data.lat || '',
    'Lng': data.lng || '',
    'Map URL': data.map_url || ''
  };
  tableRows.unshift(rowData);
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
    <td class="col-hidden">${mapUrl}</td>
  `;
  if (resultsBody.firstChild) {
    resultsBody.insertBefore(row, resultsBody.firstChild);
  } else {
    resultsBody.appendChild(row);
  }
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
  const baseUrl = CARTO_STYLE.replace(/\/[^/]*$/, '/');

  fetch(CARTO_STYLE)
    .then((r) => r.json())
    .then((style) => {
      if (style.sprite && !style.sprite.startsWith('http')) {
        style.sprite = baseUrl + style.sprite;
      }
      if (style.glyphs && !style.glyphs.startsWith('http')) {
        style.glyphs = baseUrl + style.glyphs;
      }
      if (style.layers) {
        const hideWaterLabel = (id) => {
          const lower = (id || '').toLowerCase();
          return lower.includes('watername_ocean') || lower.includes('watername_sea');
        };
        style.layers = style.layers.map((layer) => {
          if (layer.type === 'symbol' && hideWaterLabel(layer.id)) {
            return { ...layer, layout: { ...(layer.layout || {}), visibility: 'none' } };
          }
          return layer;
        });
      }
      return style;
    })
    .then((style) => {
      map = new maplibregl.Map({
        container: 'map',
        style,
        center: [DEFAULT_CENTER.lng, DEFAULT_CENTER.lat],
        zoom: 13
      });

      map.addControl(new maplibregl.NavigationControl(), 'top-right');
      if (map.isStyleLoaded()) ensurePlaceLayers();
      else map.once('load', ensurePlaceLayers);

      const canvas = map.getCanvas();
      canvas.addEventListener('mouseenter', () => {
        mapHovering = true;
        setDrawCursor(drawModeActive);
      });
      canvas.addEventListener('mouseleave', () => {
        mapHovering = false;
        setDrawCursor(false);
      });

      if (window.MapboxDraw) {
        if (!window.mapboxgl) window.mapboxgl = maplibregl;
        const drawStyles = [
          {
            id: 'gl-draw-polygon-fill',
            type: 'fill',
            filter: ['all', ['==', '$type', 'Polygon'], ['!=', 'mode', 'static']],
            paint: { 'fill-color': '#ff6a3d', 'fill-opacity': 0.12 }
          },
          {
            id: 'gl-draw-polygon-stroke-active',
            type: 'line',
            filter: ['all', ['==', '$type', 'Polygon'], ['!=', 'mode', 'static']],
            paint: { 'line-color': '#ff6a3d', 'line-width': 2 }
          },
          {
            id: 'gl-draw-polygon-fill-static',
            type: 'fill',
            filter: ['all', ['==', '$type', 'Polygon'], ['==', 'mode', 'static']],
            paint: { 'fill-color': '#ff6a3d', 'fill-opacity': 0.08 }
          },
          {
            id: 'gl-draw-polygon-stroke-static',
            type: 'line',
            filter: ['all', ['==', '$type', 'Polygon'], ['==', 'mode', 'static']],
            paint: { 'line-color': '#e85d34', 'line-width': 2 }
          },
          {
            id: 'gl-draw-line',
            type: 'line',
            filter: ['all', ['==', '$type', 'LineString'], ['!=', 'mode', 'static']],
            paint: { 'line-color': '#ff6a3d', 'line-width': 2 }
          },
          {
            id: 'gl-draw-point',
            type: 'circle',
            filter: ['all', ['==', '$type', 'Point'], ['!=', 'meta', 'midpoint'], ['!=', 'mode', 'static']],
            paint: {
              'circle-color': '#ff6a3d',
              'circle-radius': 5,
              'circle-stroke-color': '#fff',
              'circle-stroke-width': 2
            }
          },
          {
            id: 'gl-draw-polygon-midpoint',
            type: 'circle',
            filter: ['all', ['==', '$type', 'Point'], ['==', 'meta', 'midpoint']],
            paint: { 'circle-color': '#ff6a3d', 'circle-radius': 3 }
          }
        ];
        drawControl = new MapboxDraw({
          displayControlsDefault: false,
          controls: {},
          styles: drawStyles
        });
        map.addControl(drawControl, 'top-left');
        drawControlAttached = true;
        map.on('draw.create', syncDrawBoundary);
        map.on('draw.update', syncDrawBoundary);
        map.on('draw.delete', syncDrawBoundary);
        map.on('draw.modechange', (evt) => {
          const mode = evt?.mode || '';
          drawModeActive = mode === 'draw_polygon';
          setDrawCursor(drawModeActive);
          if (drawModeActive && regionModeDraw && !regionModeDraw.checked) {
            regionModeDraw.checked = true;
            regionModeCenter.checked = false;
            regionModePlace.checked = false;
            updateRegionModeVisibility();
          }
        });
        setDrawControlsVisible(false);
        setDrawLocked(currentState === 'running');
      }

      map.on('click', (event) => {
        if (regionModeDraw?.checked || drawModeActive) return;
        const { lng, lat } = event.lngLat;
        setCenter(lat, lng, { updateInputs: true, fly: true });
      });

      map.on('dragstart', () => {
        userInteracted = true;
      });

      map.on('zoomstart', () => {
        userInteracted = true;
      });
    })
    .catch((err) => {
      console.error('Load style that bai, dung style mac dinh.', err);
      map = new maplibregl.Map({
        container: 'map',
        style: CARTO_STYLE,
        center: [DEFAULT_CENTER.lng, DEFAULT_CENTER.lat],
        zoom: 13
      });
      map.addControl(new maplibregl.NavigationControl(), 'top-right');
      map.on('click', (event) => {
        const { lng, lat } = event.lngLat;
        setCenter(lat, lng, { updateInputs: true, fly: true });
      });
      map.on('dragstart', () => { userInteracted = true; });
      map.on('zoomstart', () => { userInteracted = true; });
    });
};

const setCenter = (lat, lng, { updateInputs = false, fly = false } = {}) => {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    clearCenter();
    return;
  }

  if (!centerMarker) {
    const el = document.createElement('div');
    el.className = 'center-marker-icon';
    el.innerHTML = '<div class="center-marker-inner"></div>';
    centerMarker = new maplibregl.Marker({ element: el, draggable: true })
      .setLngLat([lng, lat])
      .addTo(map);
    centerMarker.on('dragend', () => {
      const pos = centerMarker.getLngLat();
      setCenter(pos.lat, pos.lng, { updateInputs: true, fly: false });
    });
  } else {
    centerMarker.setLngLat([lng, lat]);
  }

  if (updateInputs) {
    centerLatInput.value = lat.toFixed(6);
    centerLngInput.value = lng.toFixed(6);
  }

  if (fly) {
    map.flyTo({ center: [lng, lat], essential: true });
  }

  updateRadiusCircle();
};

const clearCenter = () => {
  if (centerMarker) {
    centerMarker.remove();
    centerMarker = null;
  }
  if (map.getLayer('radius-circle-fill')) {
    map.removeLayer('radius-circle-fill');
    map.removeLayer('radius-circle-line');
    map.removeSource('radius-circle');
  }
};

const updateRadiusCircle = () => {
  if (!centerMarker) {
    if (map.getLayer('radius-circle-fill')) {
      map.removeLayer('radius-circle-fill');
      map.removeLayer('radius-circle-line');
      map.removeSource('radius-circle');
    }
    return;
  }

  const radiusKm = parseNumber(radiusInput.value);
  if (!radiusKm || radiusKm <= 0) {
    if (map.getLayer('radius-circle-fill')) {
      map.removeLayer('radius-circle-fill');
      map.removeLayer('radius-circle-line');
      map.removeSource('radius-circle');
    }
    return;
  }

  const { lng, lat } = centerMarker.getLngLat();
  const circle = turf.circle([lng, lat], radiusKm, { units: 'kilometers', steps: 64 });

  const addCircleLayers = () => {
    if (map.getSource('radius-circle')) {
      map.getSource('radius-circle').setData(circle);
    } else {
      map.addSource('radius-circle', { type: 'geojson', data: circle });
      map.addLayer({
        id: 'radius-circle-fill',
        type: 'fill',
        source: 'radius-circle',
        paint: { 'fill-color': '#ff6a3d', 'fill-opacity': 0.12 }
      });
      map.addLayer({
        id: 'radius-circle-line',
        type: 'line',
        source: 'radius-circle',
        paint: { 'line-color': '#e85d34', 'line-width': 2.5, 'line-dasharray': [2, 2] }
      });
    }
    fitMapToCircle();
  };

  if (map.isStyleLoaded()) {
    addCircleLayers();
  } else {
    map.once('load', addCircleLayers);
  }
};

const fitMapToCircle = () => {
  if (!map.getSource('radius-circle')) return;
  const radiusKm = parseNumber(radiusInput.value);
  if (!centerMarker || !radiusKm || radiusKm <= 0) return;
  const { lng, lat } = centerMarker.getLngLat();
  const circle = turf.circle([lng, lat], radiusKm, { units: 'kilometers', steps: 64 });
  const bbox = turf.bbox(circle);
  map.fitBounds([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], { padding: 40, maxZoom: 16 });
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
  placeFeatures = [];
  updatePlaceSource();
  markersBounds = null;
  userInteracted = false;
  clearGridLayers();
  gridCenterMarkers.forEach((m) => m.remove());
  gridCenterMarkers = [];
};

const fitResults = () => {
  if (!markersBounds) return;
  map.fitBounds(markersBounds, { padding: 30 });
};

const clearBoundaryLayer = () => {
  if (!map || !map.getSource) return;
  try {
    if (map.getLayer('region-boundary-fill')) {
      map.removeLayer('region-boundary-fill');
      map.removeLayer('region-boundary-line');
      map.removeSource('region-boundary');
    }
  } catch (_) {}
};

const clearLockedBoundaryLayer = () => {
  if (!map || !map.getSource) return;
  try {
    if (map.getLayer('region-boundary-locked-fill')) {
      map.removeLayer('region-boundary-locked-fill');
      map.removeLayer('region-boundary-locked-line');
      map.removeSource('region-boundary-locked');
    }
  } catch (_) {}
};

const clearGridLayers = () => {
  if (!map || !map.getSource) return;
  try {
    if (map.getLayer('grid-cells-line')) {
      map.removeLayer('grid-cells-line');
    }
    if (map.getLayer('grid-cells-label')) {
      map.removeLayer('grid-cells-label');
    }
    if (map.getSource('grid-cells')) {
      map.removeSource('grid-cells');
    }
  } catch (_) {}
};

const updatePlaceSource = () => {
  if (!map || !map.getSource) return;
  const source = map.getSource('places');
  if (!source) return;
  source.setData({
    type: 'FeatureCollection',
    features: placeFeatures
  });
};

const ensurePlaceLayers = () => {
  if (!map || !map.getSource || map.getSource('places')) return;
  map.addSource('places', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] }
  });

  map.addLayer({
    id: 'places-inside',
    type: 'circle',
    source: 'places',
    filter: ['==', ['get', 'inside'], true],
    paint: {
      'circle-color': '#2f8efb',
      'circle-radius': 6,
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2
    }
  });

  map.addLayer({
    id: 'places-outside',
    type: 'circle',
    source: 'places',
    filter: ['==', ['get', 'inside'], false],
    paint: {
      'circle-color': '#f04438',
      'circle-radius': 6,
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2
    }
  });

  const showPopup = (feature) => {
    if (!feature) return;
    const props = feature.properties || {};
    const name = escapeHtml(props.name || 'Dia diem');
    const address = escapeHtml(props.address || '');
    const category = escapeHtml(props.category || '');
    const rating = props.rating ? escapeHtml(props.rating) : '—';
    const popupContent = `
      <div class="map-popup">
        <div class="map-popup-title">${name}</div>
        ${category ? `<div class="map-popup-category">${category}</div>` : ''}
        ${address ? `<div class="map-popup-address">${address}</div>` : ''}
        ${rating !== '—' ? `<div class="map-popup-rating">★ ${rating}</div>` : ''}
      </div>
    `;
    new maplibregl.Popup({ offset: 12, closeButton: true })
      .setLngLat(feature.geometry.coordinates)
      .setHTML(popupContent)
      .setMaxWidth('280px')
      .addTo(map);
  };

  map.on('click', 'places-inside', (e) => {
    showPopup(e.features && e.features[0]);
  });
  map.on('click', 'places-outside', (e) => {
    showPopup(e.features && e.features[0]);
  });

  map.on('mouseenter', 'places-inside', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'places-inside', () => { map.getCanvas().style.cursor = ''; });
  map.on('mouseenter', 'places-outside', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'places-outside', () => { map.getCanvas().style.cursor = ''; });

  updatePlaceSource();
};

const addGridCenterMarker = ({ centerLat, centerLng, index }) => {
  if (!map || !Number.isFinite(centerLat) || !Number.isFinite(centerLng)) return;
  const el = document.createElement('div');
  el.className = 'grid-center-marker-icon';
  el.innerHTML = '<div class="grid-center-marker-dot"></div>';
  const marker = new maplibregl.Marker({ element: el })
    .setLngLat([centerLng, centerLat])
    .addTo(map);
  if (index != null) {
    marker.setPopup(
      new maplibregl.Popup({ offset: 8, closeButton: false }).setText(`O #${index}`)
    );
  }
  gridCenterMarkers.push(marker);
};

const setGridLayers = (cells) => {
  if (!map || !map.addSource) return;
  clearGridLayers();
  currentGridCells = Array.isArray(cells) ? cells : [];
  if (!currentGridCells.length) return;

  const features = currentGridCells.map((c) => {
    const minLng = Number(c.minLng);
    const minLat = Number(c.minLat);
    const maxLng = Number(c.maxLng);
    const maxLat = Number(c.maxLat);
    if (!Number.isFinite(minLng) || !Number.isFinite(minLat) || !Number.isFinite(maxLng) || !Number.isFinite(maxLat)) {
      return null;
    }
    return {
      type: 'Feature',
      properties: { index: c.index },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [minLng, minLat],
          [maxLng, minLat],
          [maxLng, maxLat],
          [minLng, maxLat],
          [minLng, minLat]
        ]]
      }
    };
  }).filter(Boolean);

  if (!features.length) return;

  const fc = { type: 'FeatureCollection', features };

  const addLayers = () => {
    if (map.getSource('grid-cells')) {
      map.getSource('grid-cells').setData(fc);
    } else {
      map.addSource('grid-cells', { type: 'geojson', data: fc });
      map.addLayer({
        id: 'grid-cells-line',
        type: 'line',
        source: 'grid-cells',
        paint: {
          'line-color': '#ffb347',
          'line-width': 1,
          'line-opacity': 0.8
        }
      });
      map.addLayer({
        id: 'grid-cells-label',
        type: 'symbol',
        source: 'grid-cells',
        layout: {
          'text-field': ['get', 'index'],
          'text-size': 11
        },
        paint: {
          'text-color': '#d65f00',
          'text-halo-color': '#ffffff',
          'text-halo-width': 1
        }
      });
    }
    if (drawLocked && lockedBoundary?.coordinates) {
      setLockedBoundaryLayer(lockedBoundary);
    }
  };

  if (map.isStyleLoaded()) addLayers();
  else map.once('load', addLayers);
};

const setBoundaryLayer = (boundary, { fit = true } = {}) => {
  if (!boundary?.coordinates || !map?.addSource) return;
  if (map.getLayer && map.getLayer('region-boundary-fill')) {
    clearBoundaryLayer();
  }
  const geojson = { type: 'Feature', properties: {}, geometry: boundary };
  const addLayer = () => {
    if (map.getSource('region-boundary')) {
      map.getSource('region-boundary').setData(geojson);
    } else {
      map.addSource('region-boundary', { type: 'geojson', data: geojson });
    }
    const labelLayer = map.getLayer('grid-cells-label') ? 'grid-cells-label' : undefined;
    if (!map.getLayer('region-boundary-fill')) {
      map.addLayer({
        id: 'region-boundary-fill',
        type: 'fill',
        source: 'region-boundary',
        paint: { 'fill-color': '#ff6a3d', 'fill-opacity': 0.15 }
      }, labelLayer);
    }
    if (!map.getLayer('region-boundary-line')) {
      map.addLayer({
        id: 'region-boundary-line',
        type: 'line',
        source: 'region-boundary',
        paint: { 'line-color': '#e85d34', 'line-width': 2.5 }
      }, labelLayer);
    }
    if (labelLayer) {
      try {
        map.moveLayer('region-boundary-fill', labelLayer);
        map.moveLayer('region-boundary-line', labelLayer);
      } catch (_) {}
    }
    if (fit) {
      const bbox = turf.bbox(geojson);
      map.fitBounds([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], { padding: 50, maxZoom: 14 });
    }
  };
  if (map.isStyleLoaded()) addLayer();
  else map.once('load', addLayer);
};

const ensureBoundaryLayer = () => {
  if (drawLocked && lockedBoundary?.coordinates) {
    setLockedBoundaryLayer(lockedBoundary);
    return;
  }
  const preferDraw = Boolean(regionModeDraw?.checked);
  const geometry = resolveStoredBoundary({ preferDraw });
  if (!geometry?.coordinates) return;
  currentBoundary = geometry;
  setBoundaryLayer(geometry, { fit: false });
};

const setLockedBoundaryLayer = (boundary) => {
  if (!boundary?.coordinates || !map?.addSource) return;
  const geojson = { type: 'Feature', properties: {}, geometry: boundary };
  const addLayer = () => {
    if (map.getSource('region-boundary-locked')) {
      map.getSource('region-boundary-locked').setData(geojson);
    } else {
      map.addSource('region-boundary-locked', { type: 'geojson', data: geojson });
    }
    const labelLayer = map.getLayer('grid-cells-label') ? 'grid-cells-label' : undefined;
    if (!map.getLayer('region-boundary-locked-fill')) {
      map.addLayer({
        id: 'region-boundary-locked-fill',
        type: 'fill',
        source: 'region-boundary-locked',
        paint: { 'fill-color': '#ff6a3d', 'fill-opacity': 0.15 }
      }, labelLayer);
    }
    if (!map.getLayer('region-boundary-locked-line')) {
      map.addLayer({
        id: 'region-boundary-locked-line',
        type: 'line',
        source: 'region-boundary-locked',
        paint: { 'line-color': '#e85d34', 'line-width': 2.5 }
      }, labelLayer);
    }
    if (labelLayer) {
      try {
        map.moveLayer('region-boundary-locked-fill', labelLayer);
        map.moveLayer('region-boundary-locked-line', labelLayer);
      } catch (_) {}
    }
  };
  if (map.isStyleLoaded()) addLayer();
  else map.once('load', addLayer);
};

const setDrawControlsVisible = (visible) => {
  const ctrl = document.querySelector('.mapboxgl-ctrl-top-left');
  if (ctrl) ctrl.style.display = visible ? 'block' : 'none';
};

const setDrawCursor = (active) => {
  if (map && map.getCanvas) {
    map.getCanvas().style.cursor = active && mapHovering ? 'crosshair' : '';
  }
};

const setDrawLocked = (locked) => {
  if (!drawControl || !map) {
    drawLocked = locked;
    return;
  }
  if (locked) {
    // Luu bien gioi hien tai de hien thi trong luc quet.
    const geometry = resolveStoredBoundary({ preferDraw: true });
    if (geometry?.coordinates) {
      currentBoundary = geometry;
      lockedBoundary = geometry;
    }
  }
  drawLocked = locked;
  if (locked) {
    drawModeActive = false;
    try {
      drawSnapshot = drawControl.getAll();
    } catch (_) {}
    if (drawControlAttached) {
      try {
        map.removeControl(drawControl);
      } catch (_) {}
      drawControlAttached = false;
    }
    setDrawControlsVisible(false);
    setDrawCursor(false);
    if (lockedBoundary?.coordinates) {
      setLockedBoundaryLayer(lockedBoundary);
    } else if (currentBoundary) {
      setBoundaryLayer(currentBoundary, { fit: false });
    }
  } else {
    lockedBoundary = null;
    clearLockedBoundaryLayer();
    if (regionModeDraw?.checked) {
      clearBoundaryLayer();
    }
    if (!drawControlAttached) {
      try {
        map.addControl(drawControl, 'top-left');
      } catch (_) {}
      drawControlAttached = true;
    }
    if (drawSnapshot?.features?.length) {
      try {
        drawControl.set(drawSnapshot);
      } catch (_) {}
    }
    setDrawControlsVisible(Boolean(regionModeDraw?.checked));
  }
};

const extractBoundaryFromFeatures = (features) => {
  const feature = features?.find((f) => f?.geometry?.type === 'Polygon' || f?.geometry?.type === 'MultiPolygon');
  if (feature?.geometry?.coordinates) return feature.geometry;
  return null;
};

const readDrawBoundary = () => {
  if (!drawControl) return null;
  const data = drawControl.getAll();
  return extractBoundaryFromFeatures(data?.features);
};

const resolveStoredBoundary = ({ preferDraw = false } = {}) => {
  const drawGeometry = readDrawBoundary();
  if (preferDraw && drawGeometry?.coordinates) return drawGeometry;
  if (currentBoundary?.coordinates) return currentBoundary;
  const snap = extractBoundaryFromFeatures(drawSnapshot?.features);
  if (snap?.coordinates) return snap;
  if (!preferDraw && drawGeometry?.coordinates) return drawGeometry;
  return null;
};

const applyDrawBoundary = () => {
  const geometry = resolveStoredBoundary({ preferDraw: true });
  if (geometry) {
    currentBoundary = geometry;
    if (!drawLocked) {
      clearBoundaryLayer();
    }
    if (map.getLayer('radius-circle-fill')) {
      map.removeLayer('radius-circle-fill');
      map.removeLayer('radius-circle-line');
    }
  } else {
    currentBoundary = null;
    if (!drawLocked) {
      clearBoundaryLayer();
    }
  }
};

const syncDrawBoundary = () => {
  if (drawLocked) return;
  applyDrawBoundary();
};

const clearDrawSelection = () => {
  if (drawControl) {
    try {
      drawControl.deleteAll();
    } catch (_) {}
  }
  currentBoundary = null;
  clearBoundaryLayer();
};

const addPlaceMarker = (data) => {
  let lat = parseNumber(data.lat);
  let lng = parseNumber(data.lng);

  // Neu backend khong tra lat/lng nhung co map_url thi thu bat lai tu URL (fallback).
  if ((lat === null || lng === null) && data.map_url) {
    try {
      const url = String(data.map_url);
      let m = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
      if (!m) {
        m = url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
      }
      if (m) {
        lat = Number.parseFloat(m[1]);
        lng = Number.parseFloat(m[2]);
      }
    } catch (_) {
      // ignore, se bo qua marker neu khong bat duoc
    }
  }

  if (lat === null || lng === null) return;

  if (drawLocked && lockedBoundary?.coordinates && !map.getLayer('region-boundary-locked-line')) {
    setLockedBoundaryLayer(lockedBoundary);
  }

  const inside = data && data.inside === false ? false : true;
  placeFeatures.push({
    type: 'Feature',
    properties: {
      inside,
      name: data.name || 'Dia diem',
      address: data.address || '',
      category: data.category || '',
      rating: data.rating || ''
    },
    geometry: {
      type: 'Point',
      coordinates: [lng, lat]
    }
  });
  updatePlaceSource();

  if (!markersBounds) {
    markersBounds = [[lng, lat], [lng, lat]];
  } else {
    markersBounds[0][0] = Math.min(markersBounds[0][0], lng);
    markersBounds[0][1] = Math.min(markersBounds[0][1], lat);
    markersBounds[1][0] = Math.max(markersBounds[1][0], lng);
    markersBounds[1][1] = Math.max(markersBounds[1][1], lat);
  }
  if (!userInteracted && !centerMarker) {
    const singlePoint = markersBounds[0][0] === markersBounds[1][0] && markersBounds[0][1] === markersBounds[1][1];
    if (singlePoint) {
      map.flyTo({ center: [lng, lat], zoom: 15, essential: true });
    } else {
      map.fitBounds(markersBounds, { padding: 30 });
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
  map.flyTo({ center: [lng, lat], zoom: 15, essential: true });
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

locateBtn?.addEventListener('click', () => {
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
      map.flyTo({ center: [longitude, latitude], zoom: 15, essential: true });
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

// Removed locate button UI for simpler map controls.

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
  map.flyTo({ center: [lng, lat], zoom: 15, essential: true });
  appendLog(`Da ap dung toa do tu link: ${lat.toFixed(6)}, ${lng.toFixed(6)}`);
};

applyMapLinkBtn?.addEventListener('click', applyMapLink);
mapLinkInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    applyMapLink();
  }
});

clearDrawBtn?.addEventListener('click', () => {
  if (drawLocked) {
    appendLog('Dang quet, khong the xoa vung ve.');
    return;
  }
  clearDrawSelection();
});

drawStartBtn?.addEventListener('click', () => {
  if (drawLocked) {
    appendLog('Dang quet, tam khoa chinh sua vung ve.');
    return;
  }
  if (!drawControl) return;
  try {
    drawControl.changeMode('draw_polygon');
    drawModeActive = true;
    setDrawCursor(true);
  } catch (_) {}
});

const updateLimitFieldVisibility = () => {
  const unlimited = limitModeSelect?.value === 'unlimited';
  limitFieldWrap.style.display = unlimited ? 'none' : '';
};
limitModeSelect?.addEventListener('change', updateLimitFieldVisibility);
updateLimitFieldVisibility();

const updateRegionModeVisibility = () => {
  const byPlace = regionModePlace.checked;
  const byDraw = regionModeDraw?.checked;
  regionCenterWrap.style.display = byPlace || byDraw ? 'none' : 'grid';
  regionPlaceWrap.style.display = byPlace ? 'grid' : 'none';
  if (regionDrawWrap) regionDrawWrap.style.display = byDraw ? 'grid' : 'none';
  if (tabByPlace) tabByPlace.classList.toggle('active', byPlace);
  if (tabByPlace) tabByPlace.setAttribute('aria-selected', byPlace ? 'true' : 'false');
  if (tabByCircle) tabByCircle.classList.toggle('active', !byPlace && !byDraw);
  if (tabByCircle) tabByCircle.setAttribute('aria-selected', !byPlace && !byDraw ? 'true' : 'false');
  if (tabByDraw) tabByDraw.classList.toggle('active', byDraw);
  if (tabByDraw) tabByDraw.setAttribute('aria-selected', byDraw ? 'true' : 'false');
  if (mapCenterControls) mapCenterControls.style.display = byPlace ? 'none' : 'flex';
  if (mapCenterNote) mapCenterNote.style.display = byPlace || byDraw ? 'none' : 'block';
  document.body.classList.toggle('draw-mode', Boolean(byDraw));
  setDrawControlsVisible(Boolean(byDraw) && !drawLocked);
  setDrawCursor(Boolean(byDraw) && !drawLocked);
  if (byDraw) {
    if (map && map.getLayer && map.getLayer('radius-circle-fill')) {
      map.removeLayer('radius-circle-fill');
      map.removeLayer('radius-circle-line');
    }
  } else {
    drawModeActive = false;
    setDrawCursor(false);
  }
};

tabByPlace.addEventListener('click', () => {
  regionModePlace.checked = true;
  regionModeCenter.checked = false;
  if (regionModeDraw) regionModeDraw.checked = false;
  updateRegionModeVisibility();
  updateRegionPlaceProvinces();
});
tabByCircle.addEventListener('click', () => {
  regionModeCenter.checked = true;
  regionModePlace.checked = false;
  if (regionModeDraw) regionModeDraw.checked = false;
  updateRegionModeVisibility();
});
tabByDraw?.addEventListener('click', () => {
  if (regionModeDraw) regionModeDraw.checked = true;
  regionModeCenter.checked = false;
  regionModePlace.checked = false;
  updateRegionModeVisibility();
});

updateRegionModeVisibility();
updateRegionPlaceProvinces();

function optionValue(item) {
  return String(item.code != null ? item.code : item.name || '');
}

const adminProvinceWrap = $('adminProvinceWrap');
const adminWardWrap = $('adminWardWrap');

createComboSelect(gridZoomInput, { searchable: false });
createComboSelect(limitModeSelect, { searchable: false });
createComboSelect(adminProvince, { searchable: true, searchPlaceholder: 'Tim tinh/thanh...' });
createComboSelect(adminWard, { searchable: true, searchPlaceholder: 'Tim phuong/xa...' });

let provinceOptions = [];
let wardOptions = [];

const loadProvinces = async () => {
  if (provincesLoaded) return;
  adminProvince.disabled = true;
  adminProvinceWrap?.classList.add('loading');
  adminProvince.innerHTML = '<option value="">Dang tai...</option>';
  refreshComboSelect(adminProvince);
  try {
    const res = await fetch('/api/vietnam-admin/provinces');
    if (res.status === 401) { window.location.href = '/login'; return; }
    const list = await res.json().catch(() => []);
    provinceOptions = Array.isArray(list) ? list : [];
    adminProvince.innerHTML = '<option value="">-- Chon tinh/thanh --</option>';
    provinceOptions.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = optionValue(p);
      opt.textContent = p.name || '';
      adminProvince.appendChild(opt);
    });
    provincesLoaded = true;
    adminProvince.disabled = list.length === 0;
    if (list.length === 0) adminProvince.innerHTML = '<option value="">Khong co du lieu</option>';
  } catch (_) {
    adminProvince.innerHTML = '<option value="">Loi tai danh sach</option>';
  }
  adminProvinceWrap?.classList.remove('loading');
  refreshComboSelect(adminProvince);
};

const loadWards = async (provinceCode) => {
  adminWard.disabled = true;
  adminWardWrap?.classList.add('loading');
  adminWard.innerHTML = '<option value="">Dang tai...</option>';
  refreshComboSelect(adminWard);
  const provinceName = adminProvince.options[adminProvince.selectedIndex]?.textContent?.trim() || '';
  if (!provinceCode || !provinceName || provinceName.startsWith('--')) {
    adminWardWrap?.classList.remove('loading');
    adminWard.innerHTML = '<option value="">-- Chon tinh truoc --</option>';
    refreshComboSelect(adminWard);
    return;
  }
  try {
    const res = await fetch(`/api/vietnam-admin/wards?provinceName=${encodeURIComponent(provinceName)}`);
    if (res.status === 401) { window.location.href = '/login'; return; }
    const list = await res.json().catch(() => []);
    wardOptions = Array.isArray(list) ? list : [];
    adminWard.innerHTML = '<option value="">-- Chon phuong/xa (tuy chon) --</option>';
    wardOptions.forEach((w) => {
      const opt = document.createElement('option');
      opt.value = optionValue(w);
      opt.textContent = w.name || '';
      adminWard.appendChild(opt);
    });
    adminWard.disabled = list.length === 0;
    if (list.length === 0) adminWard.innerHTML = '<option value="">Khong co phuong/xa</option>';
  } catch (_) {
    adminWard.innerHTML = '<option value="">Loi tai danh sach</option>';
  }
  adminWardWrap?.classList.remove('loading');
  refreshComboSelect(adminWard);
};

let provincesLoaded = false;
let lastPlaceResults = [];

function updateRegionPlaceProvinces() {
  if (regionModePlace.checked && regionPlaceWrap.style.display !== 'none') loadProvinces();
}
adminProvince.addEventListener('change', () => {
  loadWards(adminProvince.value);
});

/** Chỉ gán text vào ô địa danh khi user chọn từ dropdown; không vẽ. */
const applyPlaceResult = (item) => {
  if (!item) return;
  placeNameInput.value = item.display_name || '';
  placeSearchResults.innerHTML = '';
  placeSearchResults.classList.remove('active');
};

const runPlaceSearch = async () => {
  const query = placeNameInput.value.trim();
  if (!query) {
    placeSearchResults.innerHTML = '';
    placeSearchResults.classList.remove('active');
    return;
  }
  placeSearchResults.innerHTML = '<div class="search-empty">Dang tim...</div>';
  placeSearchResults.classList.add('active');
  const res = await fetch(`/api/geocode?q=${encodeURIComponent(query)}`);
  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }
  const data = await res.json().catch(() => ({ results: [] }));
  const items = Array.isArray(data.results) ? data.results : [];
  lastPlaceResults = items;
  placeSearchResults.innerHTML = '';
  if (!items.length) {
    placeSearchResults.innerHTML = '<div class="search-empty">Khong tim thay.</div>';
    placeSearchResults.classList.add('active');
    return;
  }
  items.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'search-item';
    row.textContent = item.display_name || `${item.lat}, ${item.lon}`;
    row.addEventListener('click', () => applyPlaceResult(item));
    placeSearchResults.appendChild(row);
  });
  placeSearchResults.classList.add('active');
};

const onLayVungClick = async () => {
  const provinceOpt = adminProvince.options[adminProvince.selectedIndex];
  const wardOpt = adminWard.options[adminWard.selectedIndex];
  const provinceName = provinceOpt && provinceOpt.value ? provinceOpt.text.trim() : '';
  const wardName = wardOpt && wardOpt.value ? wardOpt.text.trim() : '';
  if (!provinceName) {
    appendLog('Vui long chon Tinh/Thanh truoc khi bam Lay vung.');
    return;
  }

  // Đóng dropdown gợi ý địa danh (nếu đang mở)
  placeSearchResults.innerHTML = '';
  placeSearchResults.classList.remove('active');

  const params = new URLSearchParams();
  params.set('provinceName', provinceName);
  if (wardName) params.set('wardName', wardName);

  const prevStatus = statusEl.textContent;
  statusEl.textContent = 'Dang lay bien gioi...';
  placeNameInput.disabled = true;
  applyPlaceBtn.disabled = true;
  adminProvince.disabled = true;
  adminWard.disabled = true;

  const res = await fetch(`/api/gadm-boundary?${params.toString()}`);

  placeNameInput.disabled = false;
  applyPlaceBtn.disabled = false;
  adminProvince.disabled = false;
  adminWard.disabled = false;
  statusEl.textContent = prevStatus;

  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    appendLog(data.error || 'Khong lay duoc bien gioi tu GADM.');
    currentBoundary = null;
    clearBoundaryLayer();
    return;
  }

  const boundary = data.boundary || null;
  if (!boundary || !boundary.coordinates) {
    appendLog('Khong co polygon hop le cho vung da chon.');
    currentBoundary = null;
    clearBoundaryLayer();
    return;
  }

  currentBoundary = boundary;
  clearCenter();
  if (map.getLayer('radius-circle-fill')) {
    map.removeLayer('radius-circle-fill');
    map.removeLayer('radius-circle-line');
    map.removeSource('radius-circle');
  }
  setBoundaryLayer(boundary);
  centerLatInput.value = '';
  centerLngInput.value = '';
  radiusInput.value = '';
  appendLog(`Da dat vung: ${data.display_name || `${wardName ? `${wardName}, ` : ''}${provinceName}`} (GADM level ${data.level || (wardName ? 3 : 1)}).`);
};

let placeSearchTimer = null;
placeNameInput.addEventListener('input', () => {
  clearTimeout(placeSearchTimer);
  const query = placeNameInput.value.trim();
  if (query.length < 2) {
    placeSearchResults.innerHTML = '';
    placeSearchResults.classList.remove('active');
    return;
  }
  placeSearchTimer = setTimeout(runPlaceSearch, 350);
});
placeNameInput.addEventListener('focus', () => {
  if (lastPlaceResults.length && placeNameInput.value.trim().length >= 2) {
    runPlaceSearch();
  }
});

applyPlaceBtn.addEventListener('click', onLayVungClick);
placeNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    onLayVungClick();
  }
  if (e.key === 'Escape') {
    placeSearchResults.innerHTML = '';
    placeSearchResults.classList.remove('active');
  }
});

document.addEventListener('click', (event) => {
  if (event.target === placeNameInput) return;
  if (placeSearchResults.contains(event.target)) return;
  if (event.target === applyPlaceBtn) return;
  placeSearchResults.classList.remove('active');
});

startBtn.addEventListener('click', async () => {
  const keyword = keywordInput.value.trim();
  const unlimited = limitModeSelect?.value === 'unlimited';
  const limit = unlimited ? 0 : Number.parseInt(limitInput.value, 10);
  const centerLat = centerLatInput.value.trim();
  const centerLng = centerLngInput.value.trim();
  const radiusKm = radiusInput.value.trim();

  if (regionModeDraw?.checked) {
    ensureBoundaryLayer();
  }

  if (!keyword) {
    appendLog('Vui long nhap tu khoa.');
    return;
  }
  if (!unlimited && (!Number.isFinite(limit) || limit <= 0)) {
    appendLog('Vui long nhap so luong hop le hoac chon Khong gioi han.');
    return;
  }
  if (regionModeDraw?.checked && !currentBoundary) {
    appendLog('Vui long ve vung tren ban do truoc khi bat dau.');
    return;
  }

  clearTable();
  logStream.innerHTML = '';
  resetMapMarkers();
  disableExports();
  setStatus({ state: 'running', total: unlimited ? 0 : limit, count: 0 });

  const useBoundary = (regionModePlace.checked || regionModeDraw?.checked) && currentBoundary;
  const res = await fetch('/api/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      keyword,
      limit: unlimited ? 0 : limit,
      headful: debugMode ? headfulInput.checked : false,
      captchaApiKey: captchaApiKeyInput?.value?.trim() || null,
      gridZoom: gridZoomInput ? Number.parseInt(gridZoomInput.value, 10) : null,
      boundary: useBoundary ? currentBoundary : null,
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
  exportTable('xlsx');
});

exportCsv.addEventListener('click', () => {
  exportTable('csv');
});

const exportTable = async (format) => {
  if (!tableRows.length) {
    appendLog('Khong co du lieu de xuat.');
    return;
  }
  const res = await fetch(`/api/export-table?format=${encodeURIComponent(format)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rows: tableRows })
  });
  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    appendLog(data.error || 'Khong the xuat file.');
    return;
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename=\"?([^\";]+)\"?/i);
  const filename = match ? match[1] : `places.${format === 'csv' ? 'csv' : 'xlsx'}`;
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

reloadSelectorsBtn?.addEventListener('click', async () => {
  await loadMapSelectorsConfig();
  appendLog('Đã tải lại cấu hình selector hiện tại.');
});

resetSelectorsBtn?.addEventListener('click', async () => {
  if (!mapSelectorsInput) return;
  if (defaultMapSelectorsConfig) {
    mapSelectorsInput.value = JSON.stringify(defaultMapSelectorsConfig, null, 2);
  } else {
    const res = await fetch('/api/map-selectors/reset', { method: 'POST' });
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      appendLog(data.error || 'Không thể khôi phục selector mặc định.');
      return;
    }
    defaultMapSelectorsConfig = data.selectors || null;
    mapSelectorsInput.value = JSON.stringify(data.selectors || {}, null, 2);
  }
  appendLog('Đã nạp selector mặc định vào ô cấu hình. Nhấn "Lưu cấu hình" để áp dụng.');
});

saveSelectorsBtn?.addEventListener('click', async () => {
  if (!mapSelectorsInput) return;
  let payload;
  try {
    payload = JSON.parse(mapSelectorsInput.value || '{}');
  } catch (err) {
    appendLog(`JSON selector không hợp lệ: ${err.message}`);
    return;
  }

  const res = await fetch('/api/map-selectors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ selectors: payload })
  });
  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    appendLog(data.error || 'Không thể lưu cấu hình selector.');
    return;
  }
  mapSelectorsInput.value = JSON.stringify(data.selectors || {}, null, 2);
  if (selectorConfigPath && data.configPath) selectorConfigPath.textContent = data.configPath;
  appendLog('Đã lưu cấu hình selector Google Maps.');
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
  const payload = JSON.parse(event.data || '{}');
  const rowIndex = payload.index;
  const record = payload.data || {};

  // Luon ve marker (xanh/doi mau tuy theo inside)
  addPlaceMarker(record);
  const includeOutside = includeOutsidePointsInput?.checked;

  // Mac dinh: chi them vao bang neu trong vung (inside !== false).
  // Neu checkbox duoc bat, ca diem ngoai vung (inside === false) cung se vao bang.
  const shouldAddToTable = record.inside !== false || includeOutside;
  if (!shouldAddToTable) return;

  if (rowIndex != null && record.inside !== false) {
    // Diem trong vung: uu tien dung chi so do backend gui xuong.
    addRow(rowIndex, record);
  } else {
    // Diem ngoai vung hoac khong co index: danh STT theo so dong hien co + 1.
    const currentRows = resultsBody?.children?.length || 0;
    addRow(currentRows + 1, record);
  }
});

// Nhan grid o (hinh chu nhat) tu backend de ve len ban do va biet co bao nhieu o.
stream.addEventListener('grid', (event) => {
  const data = JSON.parse(event.data || '{}');
  const cells = Array.isArray(data.cells) ? data.cells : [];
  setGridLayers(cells);
  if (currentBoundary) {
    ensureBoundaryLayer();
  }
  if (cells.length) {
    const zoom = Number.isFinite(data.zoom) ? data.zoom : (gridZoomInput ? Number.parseInt(gridZoomInput.value, 10) : 18);
    appendLog(`Luoi o quet: ${cells.length} o (zoom ${zoom}).`);
  }
});

// Hien thi tam tung o khi tab bat dau truy cap URL search.
stream.addEventListener('cellstart', (event) => {
  const data = JSON.parse(event.data || '{}');
  const lat = Number.parseFloat(data.centerLat);
  const lng = Number.parseFloat(data.centerLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  addGridCenterMarker({ centerLat: lat, centerLng: lng, index: data.cellIndex });
});

stream.addEventListener('done', (event) => {
  const data = JSON.parse(event.data || '{}');
  if (data.cancelled) {
    appendLog('Tien trinh da dung.');
    if (tableRows.length) enableExports();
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

loadConfig();
loadMapSelectorsConfig();
initMap();
