'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

const DEFAULT_CENTER = { lat: 21.028511, lng: 105.804817 };
const DEFAULT_MAP_STYLE =
  process.env.NEXT_PUBLIC_MAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/liberty';

const parseNumber = (value) => {
  const num = Number.parseFloat(value);
  return Number.isFinite(num) ? num : null;
};

const buildCirclePolygon = (centerLat, centerLng, radiusKm, steps = 64) => {
  const points = [];
  const earthRadiusKm = 6371;
  const latRad = (centerLat * Math.PI) / 180;

  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * 2 * Math.PI;
    const dx = radiusKm * Math.cos(angle);
    const dy = radiusKm * Math.sin(angle);
    const dLat = (dy / earthRadiusKm) * (180 / Math.PI);
    const dLng = (dx / (earthRadiusKm * Math.cos(latRad))) * (180 / Math.PI);
    points.push([centerLng + dLng, centerLat + dLat]);
  }

  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [points]
    }
  };
};

const toFeatureCollection = (results = []) => ({
  type: 'FeatureCollection',
  features: results
    .filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lng))
    .map((item) => ({
      type: 'Feature',
      properties: {
        id: item.id,
        name: item.name || 'Địa điểm',
        address: item.address || '',
        category: item.category || '',
        rating: item.rating || '',
        inside: item.insideRegion !== false
      },
      geometry: {
        type: 'Point',
        coordinates: [item.lng, item.lat]
      }
    }))
});

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const isMapUsable = (map) => {
  if (!map) return false;
  try {
    return typeof map.getSource === 'function' && Boolean(map.getStyle?.());
  } catch (_) {
    return false;
  }
};

const formatGeolocationError = (err) => {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    const { protocol, hostname, port } = window.location;
    const portSuffix = port ? `:${port}` : '';
    return `Định vị bị chặn vì trang đang mở qua ${protocol}//${hostname}${portSuffix} (không phải HTTPS hoặc localhost). Hãy mở https://localhost${portSuffix} hoặc bật HTTPS rồi thử lại.`;
  }

  const code = err?.code;
  if (code === 1) {
    return 'Trình duyệt đã từ chối quyền vị trí. Bấm biểu tượng ổ khóa trên thanh địa chỉ → Cho phép vị trí, hoặc bật Dịch vụ vị trí cho trình duyệt trong Cài đặt hệ thống.';
  }
  if (code === 2) {
    return 'Không xác định được vị trí. Kiểm tra GPS / Dịch vụ vị trí (macOS: Cài đặt → Quyền riêng tư → Dịch vụ vị trí) rồi thử lại.';
  }
  if (code === 3) {
    return 'Hết thời gian chờ định vị. Thử lại hoặc tắt chế độ tiết kiệm pin / VPN rồi thử lại.';
  }

  const message = String(err?.message || '').trim();
  if (/secure origins/i.test(message)) {
    return 'Trình duyệt chỉ cho định vị trên HTTPS hoặc localhost. Hãy mở https://localhost:3000 thay vì địa chỉ IP http.';
  }

  return message ? `Không thể lấy vị trí: ${message}.` : 'Không thể lấy vị trí. Vui lòng thử lại.';
};

const toGridFeatureCollection = (gridProgress) => {
  if (!gridProgress?.cells?.length) {
    return { type: 'FeatureCollection', features: [] };
  }
  const completed = new Set(gridProgress.completedCellIndices || []);
  const active = gridProgress.activeCellIndex;
  return {
    type: 'FeatureCollection',
    features: gridProgress.cells
      .map((cell) => {
        const minLng = Number(cell.minLng);
        const minLat = Number(cell.minLat);
        const maxLng = Number(cell.maxLng);
        const maxLat = Number(cell.maxLat);
        if (!Number.isFinite(minLng) || !Number.isFinite(minLat) || !Number.isFinite(maxLng) || !Number.isFinite(maxLat)) {
          return null;
        }
        const status =
          cell.index === active ? 'active' : completed.has(cell.index) ? 'done' : 'pending';
        return {
          type: 'Feature',
          properties: { index: String(cell.index), status },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [minLng, minLat],
                [maxLng, minLat],
                [maxLng, maxLat],
                [minLng, maxLat],
                [minLng, minLat]
              ]
            ]
          }
        };
      })
      .filter(Boolean)
  };
};

export function MapInteractivePanel({
  regionMode,
  centerLat,
  centerLng,
  radiusKm,
  boundary,
  results,
  gridProgress = null,
  interactionLocked = false,
  onCenterChange,
  onBoundaryChange
}) {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const maplibreRef = useRef(null);
  const drawRef = useRef(null);
  const centerMarkerRef = useRef(null);
  const activeCellMarkerRef = useRef(null);
  const boundaryDrawSignatureRef = useRef('');
  const gridLayersReadyRef = useRef(false);
  const [gridLayersReady, setGridLayersReady] = useState(false);
  const regionModeRef = useRef(regionMode);
  const onCenterChangeRef = useRef(onCenterChange);
  const onBoundaryChangeRef = useRef(onBoundaryChange);
  const [mapReady, setMapReady] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locateMessage, setLocateMessage] = useState('');

  const numericCenter = useMemo(
    () => ({
      lat: parseNumber(centerLat),
      lng: parseNumber(centerLng)
    }),
    [centerLat, centerLng]
  );

  const interactionHint = useMemo(() => {
    if (gridProgress?.totalCells > 1) {
      const active = gridProgress.activeCellIndex;
      const done = gridProgress.completedCellIndices?.length || 0;
      return active
        ? `Đang quét ô ${active}/${gridProgress.totalCells}. Ô xanh lá = đã xong, ô cam đậm = đang chạy.`
        : `Lưới ${gridProgress.totalCells} ô (zoom ${gridProgress.zoom || '-'}). Đã hoàn thành ${done} ô.`;
    }
    if (regionMode === 'draw') {
      return 'Dùng nút “Bắt đầu vẽ vùng” rồi khoanh polygon trực tiếp trên bản đồ. Tâm và bán kính sẽ không còn tác dụng ở chế độ này.';
    }
    if (regionMode === 'place') {
      return 'Có thể click bản đồ hoặc kéo marker để gán tâm ưu tiên cho Google Maps. Bước này là phụ trợ, không bắt buộc.';
    }
    return 'Click lên bản đồ để đặt tâm, kéo marker để chỉnh tâm và quan sát vòng bán kính đang áp dụng.';
  }, [gridProgress, regionMode]);

  useEffect(() => {
    regionModeRef.current = regionMode;
    onCenterChangeRef.current = onCenterChange;
    onBoundaryChangeRef.current = onBoundaryChange;
  }, [regionMode, onCenterChange, onBoundaryChange]);

  useEffect(() => {
    let disposed = false;

    const init = async () => {
      const maplibregl = (await import('maplibre-gl')).default;
      const DrawModule = await import('@mapbox/mapbox-gl-draw');
      const MapboxDraw = DrawModule.default || DrawModule;
      if (typeof window !== 'undefined' && !window.mapboxgl) {
        window.mapboxgl = maplibregl;
      }

      if (disposed || !mapContainerRef.current) return;

      maplibreRef.current = maplibregl;

      const style = await fetch(DEFAULT_MAP_STYLE)
        .then((response) => response.json())
        .then((styleJson) => {
          const baseUrl = DEFAULT_MAP_STYLE.replace(/\/style\.json$/, '');
          if (styleJson.sprite && !styleJson.sprite.startsWith('http')) {
            styleJson.sprite = `${baseUrl}${styleJson.sprite}`;
          }
          if (styleJson.glyphs && !styleJson.glyphs.startsWith('http')) {
            styleJson.glyphs = `${baseUrl}${styleJson.glyphs}`;
          }
          return styleJson;
        })
        .catch(() => DEFAULT_MAP_STYLE);

      const map = new maplibregl.Map({
        container: mapContainerRef.current,
        style,
        center: [
          Number.isFinite(numericCenter.lng) ? numericCenter.lng : DEFAULT_CENTER.lng,
          Number.isFinite(numericCenter.lat) ? numericCenter.lat : DEFAULT_CENTER.lat
        ],
        zoom: 13
      });

      mapRef.current = map;
      map.addControl(new maplibregl.NavigationControl(), 'top-right');

      const draw = new MapboxDraw({
        displayControlsDefault: false,
        controls: {},
        styles: [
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
          }
        ]
      });

      drawRef.current = draw;

      map.on('load', () => {
        if (disposed) return;
        map.addControl(draw, 'top-left');

        map.addSource('radius-circle', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] }
        });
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

        map.addSource('boundary-source', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] }
        });
        map.addLayer({
          id: 'boundary-fill',
          type: 'fill',
          source: 'boundary-source',
          paint: { 'fill-color': '#ff6a3d', 'fill-opacity': 0.15 }
        });
        map.addLayer({
          id: 'boundary-line',
          type: 'line',
          source: 'boundary-source',
          paint: { 'line-color': '#e85d34', 'line-width': 2.5 }
        });

        map.addSource('places', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] }
        });

        map.addSource('grid-cells', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] }
        });
        map.addLayer({
          id: 'grid-cells-fill',
          type: 'fill',
          source: 'grid-cells',
          paint: {
            'fill-color': [
              'match',
              ['get', 'status'],
              'active',
              'rgba(255, 106, 61, 0.34)',
              'done',
              'rgba(56, 198, 92, 0.24)',
              'rgba(255, 179, 71, 0.1)'
            ]
          }
        });
        map.addLayer({
          id: 'grid-cells-line',
          type: 'line',
          source: 'grid-cells',
          paint: {
            'line-color': [
              'match',
              ['get', 'status'],
              'active',
              '#e85d34',
              'done',
              '#2f9e44',
              '#ffb347'
            ],
            'line-width': ['match', ['get', 'status'], 'active', 2.5, 'done', 1.8, 1],
            'line-opacity': 0.9
          }
        });
        map.addLayer({
          id: 'grid-cells-label',
          type: 'symbol',
          source: 'grid-cells',
          layout: {
            'text-field': ['get', 'index'],
            'text-size': 12
          },
          paint: {
            'text-color': [
              'match',
              ['get', 'status'],
              'active',
              '#c2410c',
              'done',
              '#2b8a3e',
              '#d65f00'
            ],
            'text-halo-color': '#ffffff',
            'text-halo-width': 1.2
          }
        });
        gridLayersReadyRef.current = true;
        setGridLayersReady(true);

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

        const openPopup = (feature) => {
          if (!feature) return;
          const props = feature.properties || {};
          const html = `
            <div class="map-popup">
              <div class="map-popup-title">${escapeHtml(props.name || 'Địa điểm')}</div>
              ${props.category ? `<div class="map-popup-category">${escapeHtml(props.category)}</div>` : ''}
              ${props.address ? `<div class="map-popup-address">${escapeHtml(props.address)}</div>` : ''}
              ${props.rating ? `<div class="map-popup-rating">★ ${escapeHtml(props.rating)}</div>` : ''}
            </div>
          `;
          new maplibregl.Popup({ offset: 12, closeButton: true })
            .setLngLat(feature.geometry.coordinates)
            .setHTML(html)
            .setMaxWidth('280px')
            .addTo(map);
        };

        map.on('click', 'places-inside', (event) => openPopup(event.features?.[0]));
        map.on('click', 'places-outside', (event) => openPopup(event.features?.[0]));
        map.on('mouseenter', 'places-inside', () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'places-inside', () => { map.getCanvas().style.cursor = ''; });
        map.on('mouseenter', 'places-outside', () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'places-outside', () => { map.getCanvas().style.cursor = ''; });

        const syncBoundary = () => {
          const data = draw.getAll();
          const feature = data?.features?.find((item) => item?.geometry?.type === 'Polygon' || item?.geometry?.type === 'MultiPolygon');
          const geometry = feature?.geometry || null;
          boundaryDrawSignatureRef.current = geometry ? JSON.stringify(geometry) : '';
          onBoundaryChangeRef.current?.(geometry);
        };

        map.on('draw.create', syncBoundary);
        map.on('draw.update', syncBoundary);
        map.on('draw.delete', syncBoundary);
        map.on('click', (event) => {
          if (regionModeRef.current === 'draw') return;
          onCenterChangeRef.current?.(event.lngLat.lat, event.lngLat.lng);
        });

        if (boundary?.coordinates) {
          try {
            draw.add({
              type: 'Feature',
              properties: {},
              geometry: boundary
            });
            boundaryDrawSignatureRef.current = JSON.stringify(boundary);
          } catch (_) {}
        }

        setMapReady(true);
      });
    };

    init();

    return () => {
      disposed = true;
      setMapReady(false);
      setGridLayersReady(false);
      gridLayersReadyRef.current = false;
      try {
        centerMarkerRef.current?.remove();
      } catch (_) {}
      centerMarkerRef.current = null;
      try {
        activeCellMarkerRef.current?.remove();
      } catch (_) {}
      activeCellMarkerRef.current = null;
      try {
        mapRef.current?.remove();
      } catch (_) {}
      mapRef.current = null;
      drawRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const maplibregl = maplibreRef.current;
    if (!mapReady || !isMapUsable(map) || !maplibregl) return;

    if (!Number.isFinite(numericCenter.lat) || !Number.isFinite(numericCenter.lng)) {
      if (centerMarkerRef.current) {
        centerMarkerRef.current.remove();
        centerMarkerRef.current = null;
      }
      return;
    }

    if (!centerMarkerRef.current) {
      const el = document.createElement('div');
      el.className = 'center-marker-icon';
      el.innerHTML = '<div class="center-marker-inner"></div>';
      centerMarkerRef.current = new maplibregl.Marker({ element: el, draggable: true })
        .setLngLat([numericCenter.lng, numericCenter.lat])
        .addTo(map);
      centerMarkerRef.current.on('dragend', () => {
        const pos = centerMarkerRef.current?.getLngLat();
        if (!pos) return;
        onCenterChangeRef.current?.(pos.lat, pos.lng);
      });
    } else {
      centerMarkerRef.current.setLngLat([numericCenter.lng, numericCenter.lat]);
    }
  }, [mapReady, numericCenter.lat, numericCenter.lng]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !isMapUsable(map)) return;

    const radiusSource = map.getSource('radius-circle');
    if (!radiusSource) return;

    const radius = parseNumber(radiusKm);
    if (regionMode === 'draw' || !Number.isFinite(numericCenter.lat) || !Number.isFinite(numericCenter.lng) || !radius || radius <= 0) {
      radiusSource.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    const circle = buildCirclePolygon(numericCenter.lat, numericCenter.lng, radius);
    radiusSource.setData(circle);
  }, [mapReady, numericCenter.lat, numericCenter.lng, radiusKm, regionMode]);

  useEffect(() => {
    const map = mapRef.current;
    const draw = drawRef.current;
    if (!mapReady || !isMapUsable(map)) return;

    const source = map.getSource('boundary-source');
    if (!source) return;

    if (boundary?.coordinates) {
      const signature = JSON.stringify(boundary);
      source.setData({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', properties: {}, geometry: boundary }]
      });

      if (draw && boundaryDrawSignatureRef.current !== signature) {
        try {
          draw.deleteAll();
          draw.add({
            type: 'Feature',
            properties: {},
            geometry: boundary
          });
          boundaryDrawSignatureRef.current = signature;
        } catch (_) {}
      }

      const coords = boundary.type === 'Polygon' ? boundary.coordinates[0] : boundary.coordinates?.[0]?.[0];
      if (Array.isArray(coords) && coords.length) {
        const bounds = coords.reduce(
          (acc, coord) => acc.extend(coord),
          new maplibreRef.current.LngLatBounds(coords[0], coords[0])
        );
        map.fitBounds(bounds, { padding: 40, maxZoom: 15 });
      }
    } else {
      source.setData({ type: 'FeatureCollection', features: [] });
      if (draw && boundaryDrawSignatureRef.current) {
        draw.deleteAll();
        boundaryDrawSignatureRef.current = '';
      }
    }
  }, [boundary, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    const draw = drawRef.current;
    if (!mapReady || !isMapUsable(map) || !draw) return;

    const control = map.getContainer().querySelector('.mapboxgl-ctrl-top-left');
    if (control) {
      control.style.display = regionMode === 'draw' ? 'block' : 'none';
    }
  }, [mapReady, regionMode]);

  useEffect(() => {
    const map = mapRef.current;
    const maplibregl = maplibreRef.current;
    if (!mapReady || !isMapUsable(map) || !gridLayersReady) return;

    const source = map.getSource('grid-cells');
    if (!source) return;

    const data = toGridFeatureCollection(gridProgress);
    source.setData(data);

    if (activeCellMarkerRef.current) {
      activeCellMarkerRef.current.remove();
      activeCellMarkerRef.current = null;
    }

    const activeIndex = gridProgress?.activeCellIndex;
    const activeCell = gridProgress?.cells?.find((cell) => cell.index === activeIndex);
    if (activeCell && Number.isFinite(activeCell.centerLat) && Number.isFinite(activeCell.centerLng) && maplibregl) {
      const el = document.createElement('div');
      el.className = 'grid-center-marker-icon grid-center-marker-active';
      el.innerHTML = `<div class="grid-center-marker-dot"></div><span class="grid-center-marker-label">#${activeIndex}</span>`;
      activeCellMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([activeCell.centerLng, activeCell.centerLat])
        .addTo(map);
    }

    if (gridProgress?.cells?.length && data.features.length) {
      const bounds = data.features.reduce(
        (acc, feature) => {
          const ring = feature.geometry?.coordinates?.[0] || [];
          ring.forEach((coord) => acc.extend(coord));
          return acc;
        },
        new maplibregl.LngLatBounds(data.features[0].geometry.coordinates[0][0], data.features[0].geometry.coordinates[0][0])
      );
      if (bounds && !bounds.isEmpty()) {
        map.fitBounds(bounds, { padding: 48, maxZoom: 15, duration: gridProgress.activeCellIndex ? 0 : 600 });
      }
    }
  }, [gridProgress, mapReady, gridLayersReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !isMapUsable(map)) return;
    const source = map.getSource('places');
    if (!source) return;
    source.setData(toFeatureCollection(results));
  }, [mapReady, results]);

  const startDrawPolygon = () => {
    if (interactionLocked) return;
    const draw = drawRef.current;
    if (!draw) return;
    draw.deleteAll();
    boundaryDrawSignatureRef.current = '';
    draw.changeMode('draw_polygon');
  };

  const clearBoundary = () => {
    if (interactionLocked) return;
    drawRef.current?.deleteAll();
    boundaryDrawSignatureRef.current = '';
    onBoundaryChange(null);
  };

  const focusCenter = () => {
    const map = mapRef.current;
    if (!isMapUsable(map) || !Number.isFinite(numericCenter.lat) || !Number.isFinite(numericCenter.lng)) return;
    map.flyTo({ center: [numericCenter.lng, numericCenter.lat], zoom: 15, essential: true });
  };

  const applyLocatedCenter = (lat, lng) => {
    const latitude = Number(lat);
    const longitude = Number(lng);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      setLocating(false);
      setLocateMessage('Không đọc được tọa độ từ thiết bị. Vui lòng thử lại.');
      return;
    }
    try {
      onCenterChangeRef.current?.(latitude, longitude);
      const map = mapRef.current;
      if (isMapUsable(map)) {
        map.flyTo({ center: [longitude, latitude], zoom: 15, essential: true });
      }
      setLocateMessage('Đã lấy vị trí hiện tại và đặt làm tâm quét.');
    } catch (error) {
      setLocateMessage(formatGeolocationError(error));
    } finally {
      setLocating(false);
    }
  };

  const requestBrowserPosition = (highAccuracy, isRetry = false) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        applyLocatedCenter(pos?.coords?.latitude, pos?.coords?.longitude);
      },
      (err) => {
        if (!isRetry && highAccuracy && (err.code === 2 || err.code === 3)) {
          setLocateMessage('Đang thử lại với độ chính xác thấp hơn...');
          requestBrowserPosition(false, true);
          return;
        }
        setLocating(false);
        setLocateMessage(formatGeolocationError(err));
      },
      {
        enableHighAccuracy: highAccuracy,
        timeout: highAccuracy ? 20000 : 25000,
        maximumAge: highAccuracy ? 0 : 120000
      }
    );
  };

  const locateCurrentPosition = () => {
    try {
      if (typeof window !== 'undefined' && !window.isSecureContext) {
        setLocateMessage(formatGeolocationError(null));
        return;
      }
      if (!navigator.geolocation) {
        setLocateMessage('Trình duyệt không hỗ trợ định vị.');
        return;
      }
      if (!mapReady) {
        setLocateMessage('Bản đồ chưa sẵn sàng. Vui lòng đợi vài giây rồi thử lại.');
        return;
      }

      setLocating(true);
      setLocateMessage('Đang lấy vị trí — trình duyệt có thể hỏi quyền định vị.');
      requestBrowserPosition(true);
    } catch (error) {
      setLocating(false);
      setLocateMessage(formatGeolocationError(error));
    }
  };

  return (
    <div className="panel-card stack-gap map-workspace-panel">
      <div className="toolbar-row">
        <div>
          <div className="section-heading">Bản đồ thao tác trực tiếp</div>
          <div className="table-help">{interactionHint}</div>
        </div>
        <div className="inline-actions">
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={locateCurrentPosition}
            disabled={locating}
          >
            {locating ? 'Đang định vị...' : 'Vị trí hiện tại'}
          </button>
          <button type="button" className="btn btn-ghost btn-xs" onClick={focusCenter} disabled={!Number.isFinite(numericCenter.lat) || !Number.isFinite(numericCenter.lng)}>
            Về tâm quét
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={clearBoundary}
            disabled={interactionLocked || !boundary?.coordinates}
          >
            Xóa vùng
          </button>
          <button
            type="button"
            className="btn btn-primary btn-xs"
            onClick={startDrawPolygon}
            disabled={interactionLocked || regionMode !== 'draw'}
          >
            Bắt đầu vẽ vùng
          </button>
        </div>
      </div>
      {locateMessage ? (
        <div
          className={`form-message${locateMessage.startsWith('Đã lấy') ? ' is-success' : ''}`}
          role="status"
        >
          {locateMessage}
        </div>
      ) : null}
      <div ref={mapContainerRef} className="map-canvas-panel" />
    </div>
  );
}
