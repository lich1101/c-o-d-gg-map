'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapInteractivePanel } from './map-interactive-panel.jsx';
import { PageHeader } from './ui/page-header.jsx';
import { LogPanel } from './ui/log-panel.jsx';
import { PanelCard } from './ui/panel-card.jsx';

const regionModes = [
  {
    key: 'center',
    title: 'Quét theo tâm + bán kính',
    description: 'Dùng khi bạn đã có tâm quét rõ ràng và muốn kiểm soát chính xác bán kính.'
  },
  {
    key: 'place',
    title: 'Quét theo địa danh / khu vực',
    description: 'Dùng khi cần bám theo một quận, phường, khu thương mại hoặc tên khu vực cụ thể.'
  },
  {
    key: 'draw',
    title: 'Quét theo vùng vẽ trực tiếp',
    description: 'Dùng khi cần khoanh polygon trên bản đồ và lọc kết quả đúng theo ranh giới vùng.'
  }
];

const locationSources = [
  {
    key: 'suggest',
    title: 'Chọn từ gợi ý Google Maps',
    description: 'Ưu tiên khi muốn lấy nhanh tâm chuẩn từ kết quả Google Maps.'
  },
  {
    key: 'link',
    title: 'Dán liên kết Google Maps',
    description: 'Dùng khi đã có sẵn link chia sẻ hoặc link tìm kiếm từ Maps.'
  },
  {
    key: 'manual',
    title: 'Nhập tọa độ thủ công',
    description: 'Dùng khi bạn chủ động nhập lat/lng hoặc đã có sẵn tọa độ chuẩn.'
  }
];

const ACTIVE_JOB_STATES = new Set(['running', 'queued']);

const statusLabel = (value) => {
  const map = {
    queued: 'Đang chờ',
    running: 'Đang chạy',
    done: 'Hoàn tất',
    cancelled: 'Đã dừng',
    error: 'Lỗi',
    idle: 'Nhàn rỗi'
  };
  return map[String(value || 'idle').toLowerCase()] || value || 'Nhàn rỗi';
};

const isActiveJobState = (value) => ACTIVE_JOB_STATES.has(String(value || 'idle').toLowerCase());

const parsePositiveNumber = (value) => {
  const next = Number.parseFloat(value);
  return Number.isFinite(next) && next > 0 ? next : null;
};

const parseCoordinate = (value) => {
  const next = Number.parseFloat(value);
  return Number.isFinite(next) ? next : null;
};

const MAP_WORKSPACE_DRAFT_KEY = 'map-workspace-draft-v1';

const readMapWorkspaceDraft = () => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(MAP_WORKSPACE_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
};

const writeMapWorkspaceDraft = (draft) => {
  if (typeof window === 'undefined' || !draft) return;
  try {
    window.sessionStorage.setItem(MAP_WORKSPACE_DRAFT_KEY, JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch (_) {}
};

export function MapWorkspace({ user, runtimeConfig }) {
  const initialDraft = readMapWorkspaceDraft();

  const [mapKeyword, setMapKeyword] = useState(() => String(initialDraft?.mapKeyword || ''));
  const [regionMode, setRegionMode] = useState(() => String(initialDraft?.regionMode || 'center'));
  const [locationSource, setLocationSource] = useState(() => String(initialDraft?.locationSource || 'suggest'));

  const [mapSearchQuery, setMapSearchQuery] = useState('');
  const [mapSearchLoading, setMapSearchLoading] = useState(false);
  const [mapSearchMessage, setMapSearchMessage] = useState('');
  const [mapResults, setMapResults] = useState([]);

  const [mapLink, setMapLink] = useState(() => String(initialDraft?.mapLink || ''));
  const [centerLat, setCenterLat] = useState(() =>
    initialDraft?.centerLat != null && initialDraft.centerLat !== '' ? String(initialDraft.centerLat) : ''
  );
  const [centerLng, setCenterLng] = useState(() =>
    initialDraft?.centerLng != null && initialDraft.centerLng !== '' ? String(initialDraft.centerLng) : ''
  );
  const [radiusKm, setRadiusKm] = useState(() =>
    initialDraft?.radiusKm != null && initialDraft.radiusKm !== '' ? String(initialDraft.radiusKm) : '3'
  );
  const [placeName, setPlaceName] = useState(() => String(initialDraft?.placeName || ''));
  const [boundary, setBoundary] = useState(() =>
    initialDraft?.boundary?.coordinates ? initialDraft.boundary : null
  );

  const [limitMode, setLimitMode] = useState(() =>
    initialDraft?.limitMode === 'unlimited' ? 'unlimited' : 'limited'
  );
  const [limitValue, setLimitValue] = useState(() =>
    initialDraft?.limitValue != null ? String(initialDraft.limitValue) : '30'
  );
  const [gridZoom, setGridZoom] = useState(() => String(initialDraft?.gridZoom || '17'));
  const [includeOutsidePoints, setIncludeOutsidePoints] = useState(() => Boolean(initialDraft?.includeOutsidePoints));
  const [headfulMode, setHeadfulMode] = useState(() =>
    typeof initialDraft?.headfulMode === 'boolean' ? initialDraft.headfulMode : true
  );
  const [clearBeforeRun, setClearBeforeRun] = useState(() =>
    typeof initialDraft?.clearBeforeRun === 'boolean' ? initialDraft.clearBeforeRun : true
  );
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState(() => ({
    state: 'idle',
    total: 0,
    count: 0,
    logs: [],
    gridProgress: initialDraft?.gridProgress?.cells?.length ? initialDraft.gridProgress : null
  }));
  const [results, setResults] = useState([]);
  const runConfigRestoredRef = useRef(false);

  const supportsHeadful = runtimeConfig?.crawlerCapabilities?.supportsHeadful !== false;
  const isJobActive = isActiveJobState(status.state);
  const formLocked = isJobActive;
  const hasKeyword = Boolean(mapKeyword.trim());
  const hasBoundary = Boolean(boundary?.coordinates);
  const hasCenter = Number.isFinite(parseCoordinate(centerLat)) && Number.isFinite(parseCoordinate(centerLng));
  const hasRadius = Number.isFinite(parsePositiveNumber(radiusKm));
  const hasPlaceName = Boolean(placeName.trim());

  const workflowReady = hasKeyword || isJobActive;
  const canShowModeSelection = workflowReady;
  const canShowCenterSource = regionMode === 'center' && workflowReady;
  const canShowPlaceStep = regionMode === 'place' && workflowReady;
  const canShowPlaceBiasSource = canShowPlaceStep && (hasPlaceName || isJobActive);
  const canShowDrawStep = regionMode === 'draw' && workflowReady;

  const canConfigureRun = useMemo(() => {
    if (!hasKeyword && !isJobActive) return false;
    if (regionMode === 'draw') return hasBoundary || isJobActive;
    if (regionMode === 'center') return (hasCenter && hasRadius) || isJobActive;
    if (regionMode === 'place') return hasPlaceName || isJobActive;
    return false;
  }, [hasBoundary, hasCenter, hasKeyword, hasPlaceName, hasRadius, isJobActive, regionMode]);

  const showRunPanel = canConfigureRun || isJobActive;

  const pagesEstimate = useMemo(() => {
    if (limitMode !== 'limited') return 'Không giới hạn';
    const limit = Number(limitValue || 0);
    if (!Number.isFinite(limit) || limit <= 0) return 'Chưa xác định';
    return `${Math.max(1, Math.ceil(limit / 20))} lượt feed ước tính`;
  }, [limitMode, limitValue]);

  const runSummary = useMemo(
    () => [
      { label: 'Từ khóa địa điểm', value: mapKeyword || 'Chưa nhập' },
      {
        label: 'Chế độ vùng',
        value: regionModes.find((item) => item.key === regionMode)?.title || 'Chưa chọn'
      },
      {
        label: 'Khu vực đích',
        value: regionMode === 'place' ? placeName || 'Chưa nhập khu vực' : 'Không dùng'
      },
      {
        label: 'Tâm quét hiện tại',
        value: hasCenter ? `${centerLat}, ${centerLng}` : 'Chưa có tọa độ tâm'
      },
      {
        label: 'Bán kính lọc',
        value: regionMode === 'center' ? `${radiusKm || '0'} km` : 'Không áp dụng'
      },
      {
        label: 'Giới hạn kết quả',
        value: limitMode === 'limited' ? `${limitValue || 0} địa điểm` : 'Không giới hạn'
      },
      {
        label: 'Số tiến trình trên tài khoản',
        value: '1 tiến trình / tài khoản'
      }
    ],
    [centerLat, centerLng, hasCenter, limitMode, limitValue, mapKeyword, placeName, radiusKm, regionMode]
  );

  const applyRunConfig = useCallback((config) => {
    if (!config || typeof config !== 'object') return;

    if (config.keyword != null) setMapKeyword(String(config.keyword));
    if (config.regionMode) setRegionMode(String(config.regionMode));
    if (config.placeName != null) setPlaceName(String(config.placeName));
    if (config.centerLat != null && config.centerLat !== '') setCenterLat(String(config.centerLat));
    if (config.centerLng != null && config.centerLng !== '') setCenterLng(String(config.centerLng));
    if (config.radiusKm != null && config.radiusKm !== '') setRadiusKm(String(config.radiusKm));
    if (config.boundary?.coordinates) {
      setBoundary(config.boundary);
    } else if (config.boundary === null) {
      setBoundary(null);
    }
    if (config.locationSource) setLocationSource(String(config.locationSource));
    if (config.mapLink != null) setMapLink(String(config.mapLink));
    if (config.gridZoom != null) setGridZoom(String(config.gridZoom));
    if (typeof config.includeOutsidePoints === 'boolean') setIncludeOutsidePoints(config.includeOutsidePoints);
    if (typeof config.headful === 'boolean') setHeadfulMode(config.headful);

    const unlimited = Boolean(config.unlimited) || Number(config.limit) === 0;
    setLimitMode(unlimited ? 'unlimited' : 'limited');
    if (!unlimited && config.limit != null) setLimitValue(String(config.limit));
  }, []);

  const loadStatus = async () => {
    const res = await fetch('/api/map/status');
    const data = await res.json().catch(() => ({ state: 'idle', logs: [] }));
    if (res.ok) {
      const nextStatus = { ...data, gridProgress: data.gridProgress ?? null };
      setStatus((prev) => ({ ...prev, ...nextStatus }));
      if (isActiveJobState(data.state) && data.runConfig) {
        if (!runConfigRestoredRef.current) {
          applyRunConfig(data.runConfig);
          runConfigRestoredRef.current = true;
        }
      } else {
        runConfigRestoredRef.current = false;
      }
      if (isActiveJobState(data.state) && nextStatus.gridProgress?.cells?.length) {
        writeMapWorkspaceDraft({
          mapKeyword,
          regionMode,
          locationSource,
          mapLink,
          centerLat,
          centerLng,
          radiusKm,
          placeName,
          boundary: boundary?.coordinates ? boundary : null,
          limitMode,
          limitValue,
          gridZoom,
          includeOutsidePoints,
          headfulMode,
          clearBeforeRun,
          gridProgress: nextStatus.gridProgress
        });
      } else if (!isActiveJobState(data.state)) {
        writeMapWorkspaceDraft({
          mapKeyword,
          regionMode,
          locationSource,
          mapLink,
          centerLat,
          centerLng,
          radiusKm,
          placeName,
          boundary: boundary?.coordinates ? boundary : null,
          limitMode,
          limitValue,
          gridZoom,
          includeOutsidePoints,
          headfulMode,
          clearBeforeRun,
          gridProgress: null
        });
      }
    } else if (data.error) {
      setMessage(data.error);
    }
  };

  const loadResults = async () => {
    const res = await fetch('/api/map/results');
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
    const timer = setTimeout(() => {
      writeMapWorkspaceDraft({
        mapKeyword,
        regionMode,
        locationSource,
        mapLink,
        centerLat,
        centerLng,
        radiusKm,
        placeName,
        boundary: boundary?.coordinates ? boundary : null,
        limitMode,
        limitValue,
        gridZoom,
        includeOutsidePoints,
        headfulMode,
        clearBeforeRun
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [
    mapKeyword,
    regionMode,
    locationSource,
    mapLink,
    centerLat,
    centerLng,
    radiusKm,
    placeName,
    boundary,
    limitMode,
    limitValue,
    gridZoom,
    includeOutsidePoints,
    headfulMode,
    clearBeforeRun
  ]);

  useEffect(() => {
    if (!isJobActive) return undefined;
    const timer = setInterval(async () => {
      await loadStatus();
      await loadResults();
    }, 2000);
    return () => clearInterval(timer);
  }, [isJobActive]);

  useEffect(() => {
    if (!supportsHeadful) {
      setHeadfulMode(false);
    }
  }, [supportsHeadful]);

  const searchGoogleMaps = async () => {
    const query = mapSearchQuery.trim();
    if (!query) {
      setMapSearchMessage('Nhập từ khóa hoặc địa danh cần gợi ý trước.');
      return;
    }

    setMapSearchLoading(true);
    setMapSearchMessage('');
    const res = await fetch(`/api/map/search?q=${encodeURIComponent(query)}`);
    const data = await res.json().catch(() => ({ items: [] }));
    setMapSearchLoading(false);

    if (!res.ok) {
      setMapSearchMessage(data.error || 'Không thể tìm gợi ý Google Maps.');
      return;
    }

    setMapResults(data.items || []);
    setMapSearchMessage((data.items || []).length ? '' : 'Không có gợi ý phù hợp.');
  };

  const applyMapResult = (item) => {
    setMapKeyword((prev) => prev || item.title || '');
    if (regionMode === 'place') {
      setPlaceName((prev) => prev || item.title || '');
    }
    if (Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
      setCenterLat(String(item.lat));
      setCenterLng(String(item.lng));
    }
    setMapLink(item.href || '');
    setMapSearchMessage('Đã áp dụng gợi ý vào tâm quét hiện tại.');
  };

  const applyMapLink = async () => {
    const value = mapLink.trim();
    if (!value) {
      setMapSearchMessage('Dán liên kết Google Maps trước khi áp dụng.');
      return;
    }

    setMapSearchLoading(true);
    setMapSearchMessage('');
    const res = await fetch(`/api/map/parse-link?url=${encodeURIComponent(value)}`);
    const data = await res.json().catch(() => ({}));
    setMapSearchLoading(false);

    if (!res.ok) {
      setMapSearchMessage(data.error || 'Không thể đọc tọa độ từ liên kết.');
      return;
    }

    setCenterLat(String(data.lat ?? ''));
    setCenterLng(String(data.lng ?? ''));
    if (data.resolvedUrl) setMapLink(data.resolvedUrl);
    setMapSearchMessage('Đã áp dụng tọa độ từ liên kết Google Maps.');
  };

  const startRun = async () => {
    setMessage('');

    const runBoundary = regionMode === 'draw' && boundary?.coordinates ? boundary : null;
    if (regionMode === 'draw' && !runBoundary) {
      setMessage('Chưa có vùng vẽ để chạy quét.');
      return;
    }

    const payload = {
      keyword: mapKeyword.trim(),
      placeName: regionMode === 'place' ? placeName.trim() : '',
      regionMode,
      limit: limitMode === 'limited' ? Number(limitValue || 0) : 0,
      headful: supportsHeadful ? headfulMode : false,
      boundary: runBoundary,
      centerLat: hasCenter ? Number(centerLat) : null,
      centerLng: hasCenter ? Number(centerLng) : null,
      radiusKm: regionMode === 'center' && hasRadius ? Number(radiusKm) : null,
      gridZoom: Number(gridZoom || 17),
      includeOutsidePoints,
      clearPrevious: clearBeforeRun
    };

    runConfigRestoredRef.current = true;
    applyRunConfig({
      ...payload,
      unlimited: limitMode !== 'limited',
      limit: limitMode === 'limited' ? Number(limitValue || 0) : 0
    });

    setSubmitting(true);
    const res = await fetch('/api/map/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    setSubmitting(false);
    setMessage(data.error || (res.ok ? 'Đã khởi động tiến trình quét bản đồ.' : 'Không thể khởi động tiến trình.'));
    await loadStatus();
    await loadResults();
  };

  const stopRun = async () => {
    const res = await fetch('/api/map/stop', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      runConfigRestoredRef.current = false;
      setMessage(
        data.reconciled
          ? 'Đã giải phóng tiến trình treo. Bạn có thể cấu hình và chạy quét mới.'
          : 'Đã gửi yêu cầu dừng tiến trình.'
      );
    } else {
      setMessage(data.error || 'Không thể dừng tiến trình.');
      if (res.status === 409) {
        runConfigRestoredRef.current = false;
        setStatus((prev) => ({ ...prev, state: 'cancelled' }));
      }
    }
    await loadStatus();
  };

  const clearResults = async () => {
    const res = await fetch('/api/map/clear', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    setMessage(data.error || (res.ok ? 'Đã làm mới bảng dữ liệu bản đồ.' : 'Không thể làm mới dữ liệu.'));
    await loadResults();
  };

  const exportExcel = () => {
    window.location.href = '/api/map/export?format=xlsx';
  };

  const exportCsv = () => {
    window.location.href = '/api/map/export?format=csv';
  };

  const renderLocationSourcePicker = () => (
    <div className="mode-card-list compact-mode-list">
      {locationSources.map((item) => (
        <button
          type="button"
          key={item.key}
          className={`mode-card-button${locationSource === item.key ? ' active' : ''}`}
          onClick={() => setLocationSource(item.key)}
          disabled={formLocked}
        >
          <strong>{item.title}</strong>
          <span>{item.description}</span>
        </button>
      ))}
    </div>
  );

  const renderLocationSourceFields = (helperText) => {
    if (locationSource === 'suggest') {
      return (
        <>
          <div className="inline-grid search-grid">
            <label className="field-block">
              <span>Tìm gợi ý trực tiếp trên Google Maps</span>
              <input
                value={mapSearchQuery}
                onChange={(event) => setMapSearchQuery(event.target.value)}
                placeholder="Nhập từ khóa hoặc địa danh để lấy gợi ý"
              />
            </label>
            <button type="button" className="btn btn-primary fit-content" onClick={searchGoogleMaps} disabled={mapSearchLoading}>
              {mapSearchLoading ? 'Đang tìm...' : 'Tìm gợi ý'}
            </button>
          </div>
          {helperText ? <div className="table-help">{helperText}</div> : null}
          {mapSearchMessage ? <div className="form-message">{mapSearchMessage}</div> : null}
          <div className="search-result-list">
            {mapResults.length ? (
              mapResults.map((item) => (
                <button type="button" key={item.href} className="search-result-card" onClick={() => applyMapResult(item)}>
                  <div className="search-result-head">
                    <strong>{item.title || 'Không có tên'}</strong>
                    <span>{item.rating ? `Đánh giá ${item.rating}` : 'Google Maps'}</span>
                  </div>
                  <div className="search-result-meta">{item.meta || 'Không có mô tả bổ sung'}</div>
                  <div className="search-result-coords">
                    {item.lat && item.lng ? `${item.lat}, ${item.lng}` : 'Chưa đọc được tọa độ trực tiếp từ card'}
                  </div>
                </button>
              ))
            ) : (
              <div className="empty-inline-note">Chưa có gợi ý. Hãy nhập truy vấn rồi bấm “Tìm gợi ý”.</div>
            )}
          </div>
        </>
      );
    }

    if (locationSource === 'link') {
      return (
        <>
          <label className="field-block">
            <span>Liên kết Google Maps</span>
            <textarea
              rows={4}
              value={mapLink}
              onChange={(event) => setMapLink(event.target.value)}
              placeholder="Dán link Google Maps để lấy nhanh tọa độ tâm"
            />
          </label>
          <div className="inline-actions">
            <button type="button" className="btn btn-primary" onClick={applyMapLink} disabled={mapSearchLoading}>
              Áp dụng liên kết
            </button>
          </div>
          {helperText ? <div className="table-help">{helperText}</div> : null}
          {mapSearchMessage ? <div className="form-message">{mapSearchMessage}</div> : null}
        </>
      );
    }

    return (
      <>
        <div className="inline-grid two-col">
          <label className="field-block">
            <span>Vĩ độ (Lat)</span>
            <input value={centerLat} onChange={(event) => setCenterLat(event.target.value)} placeholder="21.028511" />
          </label>
          <label className="field-block">
            <span>Kinh độ (Lng)</span>
            <input value={centerLng} onChange={(event) => setCenterLng(event.target.value)} placeholder="105.804817" />
          </label>
        </div>
        {helperText ? <div className="table-help">{helperText}</div> : null}
      </>
    );
  };

  return (
    <div className="page-stack">
      <PageHeader
        kicker="Module bản đồ"
        title="Tìm tọa độ Google theo luồng nghiệp vụ rõ ràng"
        description="Thiết lập lần lượt theo từng bước: nhập từ khóa, chọn kiểu vùng quét, khai báo nguồn dữ liệu cha, sau đó hệ thống mới mở các tuỳ chọn con liên quan để tránh xung đột."
        statusLabel={statusLabel(status.state)}
        statusValue={`${status.count || 0}/${status.total || 0}`}
        actions={
          isJobActive ? (
            <button type="button" className="btn btn-primary" onClick={stopRun}>
              Dừng quét
            </button>
          ) : null
        }
      />

      {isJobActive ? (
        <div className="form-message">
          Tiến trình đang chạy. Cấu hình được khóa tạm thời; bạn có thể chuyển tab hoặc màn hình khác rồi quay lại mà không mất thiết lập hiện tại.
        </div>
      ) : null}

      <section className="card-grid card-grid-2 align-start">
        <PanelCard title="1. Từ khóa mục tiêu">
          <label className="field-block">
            <span>Từ khóa địa điểm chính</span>
            <input
              value={mapKeyword}
              onChange={(event) => setMapKeyword(event.target.value)}
              placeholder="Ví dụ: quán nướng, spa, nhà thuốc"
              disabled={formLocked}
            />
          </label>
          <div className="table-help">
            Đây là điều kiện cha của toàn bộ module. Khi chưa có từ khóa, các bước vùng quét và tham số chạy sẽ chưa mở.
          </div>
        </PanelCard>

        <PanelCard title="2. Chọn kiểu vùng quét">
          {canShowModeSelection ? (
            <div className="mode-card-list">
              {regionModes.map((item) => (
                <button
                  type="button"
                  key={item.key}
                  className={`mode-card-button${regionMode === item.key ? ' active' : ''}`}
                  onClick={() => setRegionMode(item.key)}
                  disabled={formLocked}
                >
                  <strong>{item.title}</strong>
                  <span>{item.description}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-inline-note">Nhập từ khóa mục tiêu trước để mở bước chọn kiểu vùng quét.</div>
          )}
        </PanelCard>
      </section>

      {canShowCenterSource ? (
        <section className="card-grid card-grid-2 align-start">
          <PanelCard title="3. Chọn cách lấy tâm quét">
            {renderLocationSourcePicker()}
            {renderLocationSourceFields('Sau khi đã có tâm, hệ thống mới mở bước bán kính và tham số quét để tránh chạy sai vùng.')}
          </PanelCard>

          <PanelCard title="4. Xác nhận tâm và bán kính">
            <div className="inline-grid two-col">
              <label className="field-block">
                <span>Vĩ độ (Lat)</span>
                <input
                  value={centerLat}
                  onChange={(event) => setCenterLat(event.target.value)}
                  placeholder="21.028511"
                  disabled={formLocked}
                />
              </label>
              <label className="field-block">
                <span>Kinh độ (Lng)</span>
                <input
                  value={centerLng}
                  onChange={(event) => setCenterLng(event.target.value)}
                  placeholder="105.804817"
                  disabled={formLocked}
                />
              </label>
            </div>
            <label className="field-block">
              <span>Bán kính quét (km)</span>
              <input
                value={radiusKm}
                onChange={(event) => setRadiusKm(event.target.value)}
                placeholder="3"
                disabled={formLocked}
              />
            </label>
            <div className="boundary-preview">
              {hasCenter
                ? `Tâm hiện tại: ${centerLat}, ${centerLng}`
                : 'Chưa có tâm quét. Hãy chọn gợi ý, dán link hoặc nhập tọa độ thủ công.'}
            </div>
          </PanelCard>
        </section>
      ) : null}

      {canShowPlaceStep ? (
        <section className="card-grid card-grid-2 align-start">
          <PanelCard title="3. Khu vực / địa danh mục tiêu">
            <label className="field-block">
              <span>Tên khu vực cần bám theo</span>
              <input
                value={placeName}
                onChange={(event) => setPlaceName(event.target.value)}
                placeholder="Ví dụ: Cầu Giấy, Hà Nội hoặc Royal City"
                disabled={formLocked}
              />
            </label>
            <div className="table-help">
              Hệ thống sẽ ghép từ khóa địa điểm với khu vực này để quét đúng ngữ cảnh. Khi chưa có khu vực, các bước con chưa mở.
            </div>
          </PanelCard>

          {canShowPlaceBiasSource ? (
            <PanelCard title="4. Tâm ưu tiên cho Google Maps (không bắt buộc)">
              {renderLocationSourcePicker()}
              {renderLocationSourceFields('Bước này chỉ giúp Google Maps ưu tiên đúng vùng. Nếu không nhập, hệ thống vẫn có thể quét theo từ khóa + khu vực.')}
              <div className="boundary-preview">
                {hasCenter
                  ? `Đã có tâm ưu tiên: ${centerLat}, ${centerLng}`
                  : 'Chưa có tâm ưu tiên. Có thể bỏ qua bước này nếu chỉ muốn quét theo khu vực.'}
              </div>
            </PanelCard>
          ) : (
            <PanelCard title="4. Tâm ưu tiên cho Google Maps (không bắt buộc)">
              <div className="empty-inline-note">Nhập xong tên khu vực ở bước 3 thì mới mở bước chọn tâm ưu tiên.</div>
            </PanelCard>
          )}
        </section>
      ) : null}

      {canShowDrawStep ? (
        <section className="card-grid card-grid-2 align-start">
          <PanelCard title="3. Vùng vẽ trực tiếp">
            <div className="table-help">
              Bước này không dùng tâm hoặc bán kính. Bạn chỉ cần xuống bản đồ phía dưới và bấm “Bắt đầu vẽ vùng”, sau đó khoanh polygon.
            </div>
            <div className="boundary-preview">
              {hasBoundary ? 'Đã có boundary sẵn sàng để quét.' : 'Chưa có boundary. Hãy vẽ vùng trên bản đồ trước.'}
            </div>
          </PanelCard>

          <PanelCard title="4. Trạng thái điều kiện chạy">
            <div className="summary-list">
              <div className="summary-row">
                <span>Từ khóa mục tiêu</span>
                <strong>{mapKeyword || 'Chưa nhập'}</strong>
              </div>
              <div className="summary-row">
                <span>Boundary</span>
                <strong>{hasBoundary ? 'Đã sẵn sàng' : 'Chưa có vùng'}</strong>
              </div>
            </div>
          </PanelCard>
        </section>
      ) : null}

      <MapInteractivePanel
        regionMode={regionMode}
        centerLat={centerLat}
        centerLng={centerLng}
        radiusKm={radiusKm}
        boundary={boundary}
        results={results}
        gridProgress={status.gridProgress}
        interactionLocked={formLocked}
        onCenterChange={(lat, lng) => {
          const latitude = Number(lat);
          const longitude = Number(lng);
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
          setCenterLat(String(latitude.toFixed(6)));
          setCenterLng(String(longitude.toFixed(6)));
        }}
        onBoundaryChange={(geometry) => setBoundary(geometry)}
      />

      {showRunPanel ? (
        <section className={`card-grid card-grid-2 align-start${formLocked ? ' form-locked' : ''}`}>
          <PanelCard title="5. Tham số quét và vận hành">
            <div className="inline-grid two-col">
              <label className="field-block">
                <span>Chế độ giới hạn</span>
                <select value={limitMode} onChange={(event) => setLimitMode(event.target.value)} disabled={formLocked}>
                  <option value="limited">Có giới hạn</option>
                  <option value="unlimited">Không giới hạn</option>
                </select>
              </label>
              <label className="field-block">
                <span>Số lượng tối đa</span>
                <input
                  value={limitValue}
                  onChange={(event) => setLimitValue(event.target.value)}
                  disabled={formLocked || limitMode !== 'limited'}
                  placeholder="30"
                />
              </label>
            </div>
            <div className="inline-grid two-col">
              <label className="field-block">
                <span>Kích cỡ ô quét (zoom)</span>
                <select value={gridZoom} onChange={(event) => setGridZoom(event.target.value)} disabled={formLocked}>
                  <option value="15">15 - ô rất to</option>
                  <option value="16">16 - ô to</option>
                  <option value="17">17 - cân bằng</option>
                  <option value="18">18 - ô nhỏ, chi tiết</option>
                </select>
              </label>
              <label className="field-block">
                <span>Ước tính lượt feed</span>
                <input value={pagesEstimate} readOnly />
              </label>
            </div>
            <label className="toggle-line">
              <input
                type="checkbox"
                checked={includeOutsidePoints}
                onChange={(event) => setIncludeOutsidePoints(event.target.checked)}
                disabled={formLocked}
              />
              <span>Lưu cả điểm ngoài vùng vào bảng dữ liệu</span>
            </label>
            {supportsHeadful ? (
              <label className="toggle-line">
                <input
                  type="checkbox"
                  checked={headfulMode}
                  onChange={(event) => setHeadfulMode(event.target.checked)}
                  disabled={formLocked}
                />
                <span>Mở trình duyệt thật khi chạy quét</span>
              </label>
            ) : (
              <div className="table-help">
                Môi trường hiện tại không hỗ trợ mở trình duyệt thật. Hệ thống sẽ luôn chạy chế độ headless để tránh treo job.
              </div>
            )}
            <label className="toggle-line">
              <input
                type="checkbox"
                checked={clearBeforeRun}
                onChange={(event) => setClearBeforeRun(event.target.checked)}
                disabled={formLocked}
              />
              <span>Xóa bảng dữ liệu cũ trước khi chạy lượt mới</span>
            </label>
            <div className="inline-actions">
              <button type="button" className="btn btn-primary" onClick={startRun} disabled={submitting || formLocked}>
                {submitting ? 'Đang gửi lệnh...' : 'Bắt đầu quét'}
              </button>
              <button type="button" className="btn btn-ghost" onClick={stopRun} disabled={!isJobActive}>
                Dừng
              </button>
              <button type="button" className="btn btn-ghost" onClick={clearResults}>Làm mới bảng</button>
              <button type="button" className="btn btn-ghost" onClick={exportExcel}>Xuất Excel</button>
              <button type="button" className="btn btn-ghost" onClick={exportCsv}>Xuất CSV</button>
            </div>
            {message ? <div className="form-message">{message}</div> : null}
          </PanelCard>

          <PanelCard title="6. Tóm tắt yêu cầu chạy">
            <div className="summary-list">
              {runSummary.map((item) => (
                <div key={item.label} className="summary-row">
                  <span>{item.label}</span>
                  <strong>{item.value}</strong>
                </div>
              ))}
            </div>
            <div className="table-help">
              Role ADMIN và TEST đều nhìn thấy module này. Role USER chỉ nhìn thấy khi admin bật chức năng bản đồ cho tài khoản đó.
            </div>
          </PanelCard>
        </section>
      ) : (
        <PanelCard title="5. Điều kiện chạy">
          <div className="empty-inline-note">
            {regionMode === 'draw'
              ? 'Vẽ xong boundary thì bước tham số chạy mới mở.'
              : regionMode === 'center'
                ? 'Chọn xong tâm quét và bán kính thì bước tham số chạy mới mở.'
                : 'Nhập xong khu vực mục tiêu thì bước tham số chạy mới mở.'}
          </div>
        </PanelCard>
      )}

      <section className="card-grid card-grid-2 align-start">
        <PanelCard title="7. Nhật ký tiến trình">
          <LogPanel lines={(status.logs || []).slice(-16)} />
        </PanelCard>

        <PanelCard title="8. Thống kê kết quả">
          <div className="summary-list">
            <div className="summary-row">
              <span>Trạng thái hiện tại</span>
              <strong>{statusLabel(status.state)}</strong>
            </div>
            <div className="summary-row">
              <span>Số bản ghi đã lưu</span>
              <strong>{results.length}</strong>
            </div>
            <div className="summary-row">
              <span>Tài khoản đang dùng</span>
              <strong>{user.displayName || user.username}</strong>
            </div>
          </div>
        </PanelCard>
      </section>

      <section className="panel-card stack-gap">
        <div className="toolbar-row">
          <div>
            <div className="section-heading">9. Bảng dữ liệu bản đồ</div>
            <div className="table-help">Dữ liệu được lưu theo tài khoản đăng nhập và có thể xuất Excel/CSV trực tiếp từ hệ thống.</div>
          </div>
          <div className="status-pod mini-pod">
            <span>Tổng kết quả</span>
            <strong>{results.length}</strong>
          </div>
        </div>
        <div className="table-frame">
          <table className="data-table">
            <thead>
              <tr>
                <th>Từ khóa</th>
                <th>Ảnh</th>
                <th>Tên</th>
                <th>Danh mục</th>
                <th>Đánh giá</th>
                <th>Số review</th>
                <th>Địa chỉ</th>
                <th>Điện thoại</th>
                <th>Website</th>
                <th>Lat</th>
                <th>Lng</th>
                <th>Trong vùng</th>
              </tr>
            </thead>
            <tbody>
              {results.map((item) => (
                <tr key={item.id}>
                  <td>{item.keyword}</td>
                  <td>
                    {item.imageUrl ? (
                      <div className="thumb-cell">
                        <img src={item.imageUrl} alt={item.name} className="table-thumb" />
                      </div>
                    ) : (
                      '-'
                    )}
                  </td>
                  <td className="truncate-cell" title={item.name}>{item.name}</td>
                  <td className="truncate-cell" title={item.category || ''}>{item.category || '-'}</td>
                  <td>{item.rating || '-'}</td>
                  <td>{item.reviewCount || '-'}</td>
                  <td className="truncate-cell" title={item.address || ''}>{item.address || '-'}</td>
                  <td>{item.phone || '-'}</td>
                  <td className="truncate-cell" title={item.website || ''}>{item.website || '-'}</td>
                  <td>{item.lat ?? '-'}</td>
                  <td>{item.lng ?? '-'}</td>
                  <td>{item.insideRegion ? 'Có' : 'Ngoài vùng'}</td>
                </tr>
              ))}
              {!results.length ? (
                <tr>
                  <td colSpan={12} className="empty-row">Chưa có dữ liệu bản đồ.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
