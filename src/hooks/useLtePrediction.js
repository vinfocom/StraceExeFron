import { useState, useEffect, useCallback, useRef } from 'react';
import { mapViewApi } from '@/api/apiEndpoints';
import { useRequestGeneration } from '@/features/unified-map/data/useRequestGeneration.js';
import { isCancelledError } from '@/api/apiService';
import { getPolygonRequestIdentity } from '@/features/unified-map/data/mapRequestIdentity.js';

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

export const useLtePrediction = ({
  projectId,
  siteId = null,
  metric = 'rsrp',
  sitePredictionVersion = 'original',
  stat = 'avg',
  enabled = true,
  autoFetch = true,
  filterEnabled = false,
  polygons = [],
  maxLocations = 12000,
} = {}) => {
  const [locations, setLocations] = useState([]);
  const [meta, setMeta] = useState({
    status: null,
    projectId: null,
    metric: null,
    statRequested: null,
    totalLocations: 0,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [outcome, setOutcome] = useState('empty');
  const [complete, setComplete] = useState(false);
  const lastLoadedIdentityRef = useRef(null);

  const requestIdentity = JSON.stringify({
    enabled: Boolean(enabled), projectId: projectId ?? null, siteId,
    metric, sitePredictionVersion, stat, filterEnabled,
    polygons: getPolygonRequestIdentity(polygons), maxLocations,
  });
  const requestGeneration = useRequestGeneration(requestIdentity);

  const fetchLtePrediction = useCallback(async () => {
    const lease = requestGeneration.begin({ force: true });
    if (!lease.started) return;
    const { request } = lease;
    const isCurrent = () => requestGeneration.isCurrent(request);
    const signal = request.controller.signal;
    if (requestIdentity !== lastLoadedIdentityRef.current) {
      lastLoadedIdentityRef.current = null;
      setLocations([]);
    }
    if (!enabled || !projectId) {
      setLocations([]);
      setMeta({
        status: null,
        projectId: null,
        metric: null,
        statRequested: null,
        totalLocations: 0,
      });
      lastLoadedIdentityRef.current = requestIdentity;
      setLoading(false);
      setError(null);
      setOutcome('empty');
      setComplete(false);
      requestGeneration.finish(request);
      return;
    }

    setLoading(true);
    setError(null);
    setOutcome('loading');
    setComplete(false);
    let failedSites = 0;

    try {
      const requestedMetricUpper = String(metric || '').trim().toUpperCase();
      const allowedBaselineMetrics = new Set(['RSRP', 'RSRQ', 'SINR', 'SNR']);
      const normalizedBaselineMetric = allowedBaselineMetrics.has(requestedMetricUpper)
        ? (requestedMetricUpper === 'SNR' ? 'SINR' : requestedMetricUpper)
        : 'RSRP';
      const isOptimizedVersion =
        String(sitePredictionVersion || 'original').trim().toLowerCase() === 'updated';
      const effectiveMetric = isOptimizedVersion
        ? 'MEASURED'
        : normalizedBaselineMetric;
      const fetchFn = isOptimizedVersion
        ? mapViewApi.getLtePredictionLocationStatsRefined
        : mapViewApi.getLtePfrection;

      const params = {
        projectId: Number(projectId),
        metric: effectiveMetric,
        statType: stat,
        stat,
      };

      let rawData = [];
      let combinedResponse = null;

      if (siteId && siteId.includes(",")) {
        const ids = siteId.split(",").map(id => id.trim()).filter(Boolean);
        for (const id of ids) {
          let res;
          try {
            res = await fetchFn({ ...params, siteId: id }, { signal });
          } catch (error) {
            if (isCancelledError(error) || signal.aborted || !isCurrent()) return;
            failedSites += 1;
            continue;
          }
          if (!isCurrent()) return;
          if (res && Array.isArray(res.Data)) {
            rawData = rawData.concat(res.Data);
            if (!combinedResponse && res.Status === 1) {
              combinedResponse = res;
            }
          }
        }

        if (!combinedResponse) {
          combinedResponse = { Status: 1, TotalLocations: rawData.length };
        }
      } else {
        if (siteId) {
          params.siteId = siteId;
        }
        combinedResponse = await fetchFn(params, { signal });
        rawData = Array.isArray(combinedResponse?.Data) ? combinedResponse.Data : [];
      }

      if (!isCurrent()) return;

      const normalized = rawData
        .map((item) => {
          const lat = Number(item?.latitude ?? item?.lat);
          const lng = Number(item?.longitude ?? item?.lon ?? item?.lng);
          const rawPci = item?.pci ?? item?.PCI ?? item?.Pci ?? item?.physical_cell_id ??
            item?.physicalCellId ?? item?.pci_or_psi ?? item?.best_pci ?? item?.bestPci;
          const pci = rawPci == null || String(rawPci).trim() === "" ? Number.NaN : Number(rawPci);
          const metricKey = String(metric || '').trim().toLowerCase();

          let rawValue = metricKey === 'pci' || metricKey === 'best_pci'
            ? pci
            : item?.value;

          if (rawValue === undefined || rawValue === null) {
            // Check specifically for rsrp, rsrq, sinr keys common in these payloads
            if (metric === "rsrp" && item.reference_signal_power !== undefined) {
              rawValue = item.reference_signal_power;
            } else if (metric === "rsrq" && item.reference_signal_quality !== undefined) {
              rawValue = item.reference_signal_quality;
            } else if (metric === "sinr" && item.signal_to_noise_ratio !== undefined) {
              rawValue = item.signal_to_noise_ratio;
            } else {
              // generic fallback for matching the key names
              if (item[metric] !== undefined) rawValue = item[metric];
              else if (item[metric.toUpperCase()] !== undefined) rawValue = item[metric.toUpperCase()];
              else if (item[metric.toLowerCase()] !== undefined) rawValue = item[metric.toLowerCase()];
              else {
                // brute force search
                const foundKey = Object.keys(item).find(k => k.toLowerCase().includes(metric.toLowerCase()));
                if (foundKey) rawValue = item[foundKey];
              }
            }
          }

          const value = rawValue === null || rawValue === undefined || rawValue === ''
            ? Number.NaN
            : Number(rawValue);
          const rawRsrp = item?.rsrp ?? item?.RSRP ?? item?.reference_signal_power ??
            (metricKey === 'pci' || metricKey === 'best_pci' ? null : value);
          const rsrp = rawRsrp === null || rawRsrp === undefined || rawRsrp === ''
            ? null
            : Number(rawRsrp);
          // Default to 1 if missing because predictions often don't have sample counts but DeckGL needs it
          const sampleCount = Number(item?.sampleCount ?? item?.sample_count ?? 1);
          const rowSiteId = String(item?.siteId ?? item?.site_id ?? item?.site ?? '').trim();

          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

          return {
            lat,
            lng,
            latitude: lat,
            longitude: lng,
            value: Number.isFinite(value) ? value : null,
            pci: Number.isFinite(pci) ? pci : null,
            PCI: Number.isFinite(pci) ? pci : null,
            best_pci: Number.isFinite(pci) ? pci : null,
            rsrp: Number.isFinite(rsrp) ? rsrp : null,
            sampleCount: Number.isFinite(sampleCount) ? sampleCount : 1,
            siteId: rowSiteId,
          };
        })
        .filter(Boolean);

      let finalLocations = normalized;
      let wasCapped = false;
      if (filterEnabled && polygons?.length > 0) {
        finalLocations = normalized.filter((pt) =>
          polygons.some((poly) => isPointInPolygon(pt, poly)),
        );
      }
      const maxAllowed = Number(maxLocations);
      if (Number.isFinite(maxAllowed) && maxAllowed > 0 && finalLocations.length > maxAllowed) {
        wasCapped = true;
        const step = Math.ceil(finalLocations.length / maxAllowed);
        finalLocations = finalLocations.filter((_, index) => index % step === 0).slice(0, maxAllowed);
      }

      setLocations(finalLocations);
      setMeta({
        status: combinedResponse?.Status ?? null,
        projectId: combinedResponse?.ProjectId ?? Number(projectId),
        metric: combinedResponse?.Metric ?? effectiveMetric,
        statRequested: combinedResponse?.StatRequested ?? stat,
        totalLocations: combinedResponse?.TotalLocations ?? finalLocations.length,
      });
      const apiFailed = combinedResponse?.Status !== undefined && Number(combinedResponse.Status) !== 1;
      const resultOutcome = apiFailed || (failedSites > 0 && !finalLocations.length)
        ? 'failed'
        : failedSites > 0
          ? 'partial'
          : wasCapped
            ? 'capped'
            : finalLocations.length
              ? 'complete'
              : 'empty';
      setOutcome(resultOutcome);
      setComplete(failedSites === 0 && !apiFailed && !wasCapped);
      lastLoadedIdentityRef.current = requestIdentity;
    } catch (err) {
      if (isCancelledError(err) || signal.aborted || !isCurrent()) return;
      setError(err);
      setLocations([]);
      setMeta({
        status: null,
        projectId: Number(projectId) || null,
        metric:
          String(sitePredictionVersion || 'original').trim().toLowerCase() === 'updated'
            ? 'MEASURED'
            : String(metric || '').trim().toUpperCase() || 'RSRP',
        statRequested: stat,
        totalLocations: 0,
      });
      setOutcome('failed');
      setComplete(false);
    } finally {
      if (isCurrent()) {
        setLoading(false);
        requestGeneration.finish(request);
      }
    }
  }, [enabled, projectId, siteId, metric, sitePredictionVersion, stat, filterEnabled, polygons, maxLocations, requestIdentity, requestGeneration]);

  useEffect(() => {
    if (!autoFetch) return;
    fetchLtePrediction();
  }, [fetchLtePrediction, autoFetch]);

  return {
    locations,
    meta,
    loading,
    error,
    outcome,
    complete,
    fetchLtePrediction,
  };
};

export default useLtePrediction;
