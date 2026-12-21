// src/hooks/useSiteData.js
import { useState, useEffect, useCallback, useRef } from 'react';
import { sitePredictionApi } from '@/api/apiEndpoints';
import {
  makeProjectCacheKey,
  readProjectSessionCacheEntry,
  isProjectSessionCacheFresh,
  writeProjectSessionCache,
} from '@/utils/projectSessionCache';
import { useRequestGeneration } from '@/features/unified-map/data/useRequestGeneration.js';
import { getPolygonRequestIdentity } from '@/features/unified-map/data/mapRequestIdentity.js';

const SITE_PREDICTION_PAGE_SIZE = 50000;
const MAX_SITE_PREDICTION_PAGES = 200;
const SITE_DATA_CACHE_MAX_AGE_MS = 2 * 60 * 1000;
const CACHEABLE_SITE_TOGGLES = new Set(["NoML", "ML"]);

const getFirstFiniteNumber = (values = [], fallback = 0) => {
  for (const value of values) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric;
  }
  return fallback;
};

const getFirstPositiveFiniteNumberOrNull = (values = []) => {
  for (const value of values) {
    if (value === null || value === undefined || value === "") continue;
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  return null;
};

const normalizeBeamwidth = (value, fallback = 30) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.max(5, Math.min(180, numeric));
};

const normalizeSectorRange = (value, fallback = 220) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.max(20, Math.min(5000, numeric));
};

const toFiniteNumberOrNull = (value) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

const extractRowsFromResponse = (response) => {
  const payload =
    response?.data?.Data ??
    response?.data?.data ??
    response?.Data ??
    response?.data ??
    [];
  return Array.isArray(payload) ? payload : [];
};

const extractSitePredictionPaginationMeta = (response = {}) => {
  const root = response?.data || response || {};
  const pagination =
    root?.pagination && typeof root.pagination === "object"
      ? root.pagination
      : {};

  const page = toFiniteNumberOrNull(
    pagination.page ??
      pagination.currentPage ??
      pagination.current_page ??
      root.page ??
      root.currentPage ??
      root.current_page,
  );
  const pageSize = toFiniteNumberOrNull(
    pagination.pageSize ??
      pagination.page_size ??
      pagination.perPage ??
      pagination.per_page ??
      pagination.limit ??
      root.pageSize ??
      root.page_size ??
      root.perPage ??
      root.per_page ??
      root.limit,
  );
  const totalPages = toFiniteNumberOrNull(
    pagination.totalPages ??
      pagination.total_pages ??
      pagination.pageCount ??
      pagination.page_count ??
      pagination.lastPage ??
      pagination.last_page ??
      root.totalPages ??
      root.total_pages ??
      root.pageCount ??
      root.page_count ??
      root.lastPage ??
      root.last_page,
  );
  const totalCount = toFiniteNumberOrNull(
    pagination.total ??
      pagination.totalCount ??
      pagination.total_count ??
      pagination.count ??
      root.total ??
      root.totalCount ??
      root.total_count ??
      root.count,
  );

  return { page, pageSize, totalPages, totalCount };
};

const getSitePredictionRowKey = (row = {}, index = 0) => {
  const fields = [
    row?.site ??
      row?.site_id ??
      row?.siteId ??
      row?.site_key_inferred ??
      row?.siteKeyInferred ??
      "",
    row?.sector ?? row?.sector_id ?? row?.sectorId ?? "",
    row?.cell_id ?? row?.cellId ?? row?.cell_id_representative ?? row?.cellIdRepresentative ?? "",
    row?.band ?? row?.frequency_band ?? row?.earfcn ?? row?.earfcn_or_narfcn ?? "",
    row?.provider ?? row?.operator_name ?? row?.operatorName ?? "",
    row?.id ?? row?.original_id ?? "",
    row?.lat_pred ?? row?.lat ?? row?.latitude ?? "",
    row?.lon_pred ?? row?.lng ?? row?.lon ?? row?.longitude ?? "",
  ];
  const hasSourceIdentity = fields.some((field) => String(field ?? "").trim() !== "");
  return [...fields, hasSourceIdentity ? "" : index].join("|");
};

const getSitePredictionMergeKey = (row = {}) => {
  const backendKey = String(
    row?.sitePredictionKey ??
      row?.site_cell_sector_band_operator_key ??
      row?.siteCellSectorBandOperatorKey ??
      "",
  ).trim();
  if (backendKey) return `identity:${backendKey}`;

  const site = String(
    row?.siteName ?? row?.site ??
      row?.site_id ??
      row?.siteId ??
      row?.site_key_inferred ??
      row?.siteKeyInferred ??
      "",
  ).trim();
  const sector = String(row?.sector ?? row?.sector_id ?? row?.sectorId ?? "").trim();
  const cellId = String(
    row?.cell_id ??
      row?.cellId ??
      row?.cell_id_representative ??
      row?.cellIdRepresentative ??
      "",
  ).trim();

  if (site && (cellId || sector)) {
    return `site:${site}|sector:${sector}|cell:${cellId}`;
  }
  const sourceId = String(row?.original_id ?? row?.site_prediction_id ?? row?.id ?? "").trim();
  if (sourceId) return `id:${sourceId}`;
  return `site:${site}|sector:${sector}|cell:${cellId}`;
};

const isUpdatedScenarioRow = (row = {}) => {
  if (row?.is_updated === true || row?.is_updated === 1 || row?.is_updated === "1") return true;
  const status = String(row?.status ?? row?.deltaVariant ?? row?.delta_variant ?? "").trim().toLowerCase();
  return status === "updated" || status === "optimized" || status === "optimised";
};

const mergeCombinedSitePredictionRows = (rows = []) => {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const mergedByKey = new Map();
  rows.forEach((row, index) => {
    const key = getSitePredictionMergeKey(row) || getSitePredictionRowKey(row, index);
    const existing = mergedByKey.get(key);
    if (!existing) {
      mergedByKey.set(key, row);
      return;
    }

    const existingUpdated = isUpdatedScenarioRow(existing);
    const nextUpdated = isUpdatedScenarioRow(row);
    if (!existingUpdated && nextUpdated) {
      mergedByKey.set(key, row);
      return;
    }

    if (existingUpdated === nextUpdated) {
      const existingVersion = Number(existing?.version ?? 0);
      const nextVersion = Number(row?.version ?? 0);
      const existingOptimizedId = Number(existing?.optimized_id ?? 0);
      const nextOptimizedId = Number(row?.optimized_id ?? 0);
      if (
        nextVersion > existingVersion ||
        (nextVersion === existingVersion && nextOptimizedId > existingOptimizedId)
      ) {
        mergedByKey.set(key, row);
      }
    }
  });

  return Array.from(mergedByKey.values());
};

const nowMs = () =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

export const fetchAllSitePredictionRows = async (params = {}, signal) => {
  const aggregatedRows = [];
  const seenRows = new Set();
  const totalStartMs = nowMs();

  let page = 1;
  let totalPagesHint = null;
  let totalCountHint = null;
  let complete = false;

  while (page <= MAX_SITE_PREDICTION_PAGES) {
    if (signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
    const offset = (page - 1) * SITE_PREDICTION_PAGE_SIZE;
    const requestParams = {
      ...params,
      offset,
      limit: SITE_PREDICTION_PAGE_SIZE,
      simple: 1,
    };
    const pageStartMs = nowMs();
    const response = await sitePredictionApi.get(requestParams, { signal });
    const pageElapsedMs = nowMs() - pageStartMs;

    const pageRows = extractRowsFromResponse(response);
    console.info(
      "[SITE_PREDICTION_TIMING]",
      {
        endpoint: "GetSitePrediction",
        projectId: requestParams.projectId,
        version: requestParams.version,
        page,
        offset,
        limit: SITE_PREDICTION_PAGE_SIZE,
        rows: pageRows.length,
        accumulatedRows: aggregatedRows.length + pageRows.length,
        elapsedMs: Math.round(pageElapsedMs),
        polygonIds: requestParams.polygon_ids || "all",
      },
    );
    if (pageRows.length === 0) {
      complete = true;
      break;
    }

    let addedThisPage = 0;
    pageRows.forEach((row, index) => {
      const key = getSitePredictionRowKey(row, index);
      if (seenRows.has(key)) return;
      seenRows.add(key);
      aggregatedRows.push(row);
      addedThisPage += 1;
    });

    const meta = extractSitePredictionPaginationMeta(response);
    const effectivePage = meta.page ?? page;
    const effectivePageSize = meta.pageSize ?? SITE_PREDICTION_PAGE_SIZE;
    totalPagesHint = meta.totalPages ?? totalPagesHint;
    totalCountHint = meta.totalCount ?? totalCountHint;

    if (totalPagesHint && effectivePage >= totalPagesHint) {
      complete = true;
      break;
    }
    if (totalCountHint && aggregatedRows.length >= totalCountHint) {
      complete = true;
      break;
    }
    if (addedThisPage === 0) break;
    if (pageRows.length < effectivePageSize) {
      complete = true;
      break;
    }

    page += 1;
  }

  console.info(
    "[SITE_PREDICTION_TIMING_TOTAL]",
    {
      endpoint: "GetSitePrediction",
      projectId: params.projectId,
      version: params.version,
      rows: aggregatedRows.length,
      pages: page,
      elapsedMs: Math.round(nowMs() - totalStartMs),
      polygonIds: params.polygon_ids || "all",
    },
  );

  return { rows: aggregatedRows, complete };
};

const normalizeSitePredictionRows = (rows = [], options = {}) => {
  const deltaVariant = String(options?.deltaVariant || "").trim().toLowerCase();
  const defaultBeamwidth = normalizeBeamwidth(options?.defaultBeamwidth, 30);
  if (!Array.isArray(rows)) return [];
  return rows
    .map((item, index) => {
      const earfcnValue = item.earfcn_or_narfcn ?? item.earfcn ?? item.Earfcn;
      const earfcnNum = Number(earfcnValue);
      const inferredTechnology =
        Number.isFinite(earfcnNum) ? (earfcnNum >= 100000 ? "5G" : "4G") : "Unknown";

      const lat = parseFloat(item.lat_pred || item.lat || item.latitude || 0);
      const lng = parseFloat(item.lon_pred || item.lng || item.lon || item.longitude || 0);
      const sourceBeamwidth = getFirstPositiveFiniteNumberOrNull([
        item.bw,
        item.bandwidth,
        item.beamwidth,
        item.beamwidth_deg_est,
      ]);
      const hasBeamwidthValue = sourceBeamwidth !== null;

      return {
        ...item,
        site:
          item.site ||
          item.site_id ||
          item.siteId,

        lat,
        lng,
        azimuth: getFirstFiniteNumber([item.azimuth_deg_5, item.azimuth_deg_5_soft, item.azimuth], 0),
        beamwidth: normalizeBeamwidth(
          hasBeamwidthValue ? sourceBeamwidth : defaultBeamwidth,
          defaultBeamwidth,
        ),
        hasBeamwidthValue,
        beamwidthSource: hasBeamwidthValue ? "data" : "default",
        range: normalizeSectorRange(getFirstFiniteNumber([item.range, item.radius], 220), 220),
        operator: item.provider || item.cluster || item.network || item.Network || item.operator_name || "Unknown",
        band: item.band || item.frequency_band || item.frequency || "Unknown",
        technology: item.technology || item.Technology || item.tech || inferredTechnology,
        nodebid: item.nodeid || "NA",
        pci:
          item.pci ??
          item.PCI ??
          item.pci_or_psi ??
          item.cell_id ??
          item.cell_id_representative,
        deltaVariant: deltaVariant || String(item.deltaVariant || item.delta_variant || "").trim().toLowerCase() || null,
        id:
          item.id ??
          item.original_id ??
          item.cell_id ??
          item.cell_id_representative ??
          item.site ??
          item.site_id ??
          item.siteId ??
          item.site_key_inferred ??
          `${deltaVariant || "site"}_${index}`,
      };
    })
    .filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lng) && item.lat !== 0);
};

const normalizeCompareSitePredictionPayload = (payload, options = {}) => {
  const responseRoot = payload?.data || payload;
  const baselineEntries = Array.isArray(responseRoot?.baseline) ? responseRoot.baseline : [];
  const optimizedEntries = Array.isArray(responseRoot?.optimized) ? responseRoot.optimized : [];

  const baselineRows = baselineEntries
    .map((entry) => {
      if (entry && typeof entry === "object" && entry.baseline && typeof entry.baseline === "object") {
        return entry.baseline;
      }
      return entry;
    })
    .filter((row) => row && typeof row === "object");

  const optimizedRows = optimizedEntries
    .map((entry) => {
      if (entry && typeof entry === "object" && entry.optimized && typeof entry.optimized === "object") {
        return entry.optimized;
      }
      return entry;
    })
    .filter((row) => row && typeof row === "object");

  return [
    ...normalizeSitePredictionRows(baselineRows, {
      ...options,
      deltaVariant: "baseline",
    }),
    ...normalizeSitePredictionRows(optimizedRows, {
      ...options,
      deltaVariant: "optimized",
    }),
  ];
};

export const processSitePredictionResponse = (response, version, defaultBeamwidth) => {
  const normalizedVersion = String(version || "original").toLowerCase();
  const isPagedResponse = response && Array.isArray(response.rows) && typeof response.complete === "boolean";
  const rawRows = isPagedResponse
    ? response.rows
    : Array.isArray(response)
      ? response
      : response?.data?.Data || response?.data?.data || response?.Data || response?.data || [];
  const normalizedRows = normalizedVersion === "delta"
    ? normalizeCompareSitePredictionPayload(response, { defaultBeamwidth })
    : normalizeSitePredictionRows(Array.isArray(rawRows) ? rawRows : [], { defaultBeamwidth });
  return {
    rows: normalizedVersion === "combined"
      ? mergeCombinedSitePredictionRows(normalizedRows)
      : normalizedRows,
    complete: isPagedResponse ? response.complete : true,
  };
};

const isPointInPolygon = (point, polygon) => {
  const path = Array.isArray(polygon?.paths?.[0])
    ? polygon.paths[0]
    : Array.isArray(polygon?.paths) && polygon.paths[0]?.lat != null
      ? polygon.paths
      : Array.isArray(polygon?.path) && polygon.path[0]?.lat != null
        ? polygon.path
        : null;
  if (!path?.length) return false;
  const lat = point.lat ?? point.latitude;
  const lng = point.lng ?? point.longitude;
  if (lat == null || lng == null) return false;

  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const { lng: xi, lat: yi } = path[i];
    const { lng: xj, lat: yj } = path[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
};

export const useSiteData = ({ 
  enableSiteToggle, 
  siteToggle, 
  sitePredictionVersion = "original",
  sitePredictionScenarioId = null,
  defaultBeamwidth = 30,
  projectId, 
  sessionIds,
  autoFetch = false,
  filterEnabled = false,
  polygons = [],
}) => {
  const [siteData, setSiteData] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [outcome, setOutcome] = useState('empty');
  const [complete, setComplete] = useState(false);
  
  // Track successful requests without making auto-fetch depend on the loaded row count.
  const lastSuccessfulParams = useRef(null);
  const requestIdentity = JSON.stringify({
    enabled: Boolean(enableSiteToggle), siteToggle, sitePredictionVersion,
    sitePredictionScenarioId, defaultBeamwidth, projectId,
    sessionIds: sessionIds ? [...sessionIds].map(String).sort() : [],
    filterEnabled, polygons: getPolygonRequestIdentity(polygons),
  });
  const requestGeneration = useRequestGeneration(requestIdentity);

  const fetchSiteData = useCallback(async (forceRefresh = false) => {
    const normalizedDefaultBeamwidth = normalizeBeamwidth(defaultBeamwidth, 30);
    const lease = requestGeneration.begin({ force: forceRefresh });
    if (!lease.started) return;
    const { request } = lease;
    const isCurrent = () => requestGeneration.isCurrent(request);
    const signal = request.controller.signal;

    // If the toggle is not enabled, we clear data and stop
    if (!enableSiteToggle) {
      setSiteData([]);
      setLoading(false);
      setError(null);
      setOutcome('empty');
      setComplete(false);
      lastSuccessfulParams.current = null;
      requestGeneration.finish(request);
      return;
    }

    const normalizedVersionRaw = String(sitePredictionVersion || "original").trim().toLowerCase();
    const normalizedVersion =
      normalizedVersionRaw === "updated"
        ? "combined"
        : normalizedVersionRaw === "delta"
          ? "delta"
          : "original";
    const shouldUseLocalCache =
      normalizedVersion !== "delta" && CACHEABLE_SITE_TOGGLES.has(siteToggle);

    // Prevents duplicate calls
    const currentParams = JSON.stringify({
      siteToggle,
      sitePredictionVersion,
      sitePredictionScenarioId,
      defaultBeamwidth: normalizedDefaultBeamwidth,
      projectId,
      sessionIds,
      filterEnabled,
      polygons: getPolygonRequestIdentity(polygons),
    });
    if (
      shouldUseLocalCache &&
      !forceRefresh &&
      lastSuccessfulParams.current === currentParams
    ) {
      requestGeneration.finish(request);
      return;
    }

    const cacheKey = makeProjectCacheKey({
      resource: 'unified-site-data',
      projectId: projectId || 'global',
      sessionIds,
      variant: `schema2_${String(siteToggle || '').toLowerCase()}_${String(sitePredictionVersion || 'original').toLowerCase()}_scn${Number(sitePredictionScenarioId) || 0}_bw${normalizedDefaultBeamwidth}`,
    });

    if (shouldUseLocalCache && !forceRefresh) {
      let cacheEntry = null;
      try {
        cacheEntry = readProjectSessionCacheEntry(cacheKey);
      } catch {
        cacheEntry = null;
      }
      if (cacheEntry?.data?.cacheSchemaVersion === 2 && Array.isArray(cacheEntry.data?.rows)) {
        if (!isCurrent()) return;
        setSiteData(cacheEntry.data.rows);
        setError(null);

        if (isProjectSessionCacheFresh(cacheEntry, SITE_DATA_CACHE_MAX_AGE_MS)) {
          setOutcome(cacheEntry.data.outcome || (cacheEntry.data.rows.length ? 'complete' : 'empty'));
          setComplete(cacheEntry.data.complete !== false);
          lastSuccessfulParams.current = currentParams;
          setLoading(false);
          requestGeneration.finish(request);
          return;
        }
      }
    }

    if (!isCurrent()) return;
    if (!forceRefresh && lastSuccessfulParams.current !== currentParams) setSiteData([]);
    setLoading(true);
    setError(null);
    setOutcome('loading');
    setComplete(false);
    lastSuccessfulParams.current = null;
    
    try {
      const params = { projectId: projectId || '' };
      const polygonIds =
        filterEnabled && Array.isArray(polygons)
          ? polygons
              .map((poly) => Number(poly?.id ?? poly?.polygon_id ?? poly?.polygonId))
              .filter((id) => Number.isFinite(id) && id > 0)
          : [];
      if (polygonIds.length > 0) {
        params.polygon_ids = polygonIds.join(",");
      }
      let response;

      switch (siteToggle) {
        case 'Cell':
          if (normalizedVersion === "delta") {
            // Delta compares the fixed baseline against a chosen optimized
            // scenario, so forward the scenario when one is selected.
            const deltaScenarioId =
              Number.isFinite(Number(sitePredictionScenarioId)) &&
              Number(sitePredictionScenarioId) > 0
                ? Number(sitePredictionScenarioId)
                : undefined;

            response = await sitePredictionApi.compare({
              ...params,
              scenario: deltaScenarioId,
              scenario_id: deltaScenarioId,
              site_prediction_scenario_id: deltaScenarioId,
              limit: SITE_PREDICTION_PAGE_SIZE,
            }, { signal });
          } else {
            const scenarioId =
              normalizedVersion === "combined" &&
              Number.isFinite(Number(sitePredictionScenarioId)) &&
              Number(sitePredictionScenarioId) > 0
                ? Number(sitePredictionScenarioId)
                : undefined;

            response = await fetchAllSitePredictionRows({
              ...params,
              version: normalizedVersion,
              scenario: scenarioId,
            }, signal);
          }
          break;
        case 'NoML': response = await sitePredictionApi.getNoMl(params, { signal }); break;
        case 'ML': response = await sitePredictionApi.getMl(params, { signal }); break;
        default: response = { data: [] };
      }

      if (!isCurrent()) return;

      const { rows: responseRows, complete: siteRowsComplete } = processSitePredictionResponse(
        response,
        normalizedVersion,
        normalizedDefaultBeamwidth,
      );
      let finalData = responseRows;
      // Fallback to client-side filtering only when polygon IDs are not available for backend filtering.
      if (filterEnabled && polygons?.length > 0 && polygonIds.length === 0) {
        finalData = finalData.filter((site) =>
          polygons.some((poly) => isPointInPolygon(site, poly)),
        );
      }

      setSiteData(finalData);
      const resultOutcome = !siteRowsComplete ? (finalData.length ? 'partial' : 'failed') : finalData.length ? 'complete' : 'empty';
      setOutcome(resultOutcome);
      setComplete(siteRowsComplete);
      if (siteRowsComplete) lastSuccessfulParams.current = currentParams;
      if (siteRowsComplete && shouldUseLocalCache && (!filterEnabled || polygons?.length === 0)) {
        writeProjectSessionCache(cacheKey, {
          cacheSchemaVersion: 2,
          outcome: resultOutcome,
          complete: siteRowsComplete,
          rows: finalData,
        });
      }

    } catch (err) {
      if (signal.aborted || !isCurrent()) return;
      if (isCurrent()) {
        setError(err);
        setOutcome('failed');
        setComplete(false);
      }
    } finally {
      if (isCurrent()) {
        setLoading(false);
        requestGeneration.finish(request);
      }
    }
  }, [enableSiteToggle, siteToggle, sitePredictionVersion, sitePredictionScenarioId, defaultBeamwidth, projectId, sessionIds, filterEnabled, polygons, requestIdentity, requestGeneration]);

  useEffect(() => {
    if (autoFetch) {
      fetchSiteData(false);
    }
  }, [fetchSiteData, autoFetch]);

  return { siteData, loading, error, outcome, complete, fetchSiteData, refetch: fetchSiteData };
};
