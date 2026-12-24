// src/pages/UnifiedMapView.jsx

import React, {
  Suspense,
  lazy,
  useState,
  useEffect,
  useMemo,
  useCallback,
  useDeferredValue,
  useRef,
} from "react";
import { useSearchParams, useNavigate, useLocation } from "react-router-dom";
import { useJsApiLoader, Polygon, Polyline } from "@react-google-maps/api";
import { toast } from "react-toastify";

import { l3EventApi, mapViewApi, gridAnalyticsApi, sitePredictionApi, reportApi } from "../api/apiEndpoints";
import {
  areMapSessionIdsEqual,
  createSessionSaveCoordinator,
  normalizeMapSessionIds,
} from "@/features/unified-map/data/sessionUpdates";
import { runPciDistributionRequest } from "@/features/unified-map/data/pciDistributionRequest";

// Components
import Spinner from "../components/common/Spinner";
import MapWithMultipleCircles from "@/components/unifiedMap/MapwithMultipleCircle";
import {
  GOOGLE_MAP_ID,
  GOOGLE_MAPS_LOADER_OPTIONS,
  getGoogleMapsConfigError,
  getGoogleMapsErrorMessage,
} from "@/lib/googleMapsLoader";
import NetworkPlannerMap from "@/components/unifiedMap/NetworkPlannerMap";
import UnifiedHeader from "@/components/unifiedMap/unifiedMapHeader";
import IndoorKpiImageGallery from "@/components/unifiedMap/IndoorKpiImageGallery";
import MapLegend from "@/components/map/MapLegend";
import SiteLegend from "@/components/unifiedMap/SiteLegend";
import DrawingToolsLayer from "@/components/map/tools/DrawingToolsLayer";
import LoadingProgress from "@/components/LoadingProgress";
import TechHandoverMarkers from "@/components/unifiedMap/TechHandoverMarkers";
import SubSessionMarkers from "@/components/unifiedMap/SubSessionMarkers";
import InsightMarkers from "@/components/unifiedMap/InsightMarkers";
import HotspotLayer, { HOTSPOT_SYMBOLS, HotspotMarker, getHotspotAnchor, getHotspotLine } from "@/components/unifiedMap/HotspotLayer";
import { extractInsightRows } from "@/components/unifiedMap/insightUtils";
import AddSiteFormDialog from "@/components/unifiedMap/AddSiteFormDialog";
import LtePredictionLocationLayer from "@/components/unifiedMap/LtePredictionLocationLayer";
import ClutterTilesLayer from "@/components/unifiedMap/ClutterTilesLayer";
import SavedSourceGeometryLayer from "@/components/unifiedMap/SavedSourceGeometryLayer";
import { normalizeBandName } from "@/utils/colorUtils";
import { logMapPlot } from "@/utils/mapPlotDebug";
import { shouldShowInitialMapSpinner } from "@/features/unified-map/map/autoFit.js";
import {
  findNearestElevationSample,
  normalizeElevationProfile,
} from "@/features/unified-map/map/terrainElevationProfile.js";

// Hooks
import { useSiteData } from "@/hooks/useSiteData";
import { useProjectSetupStatus } from "@/hooks/useProjectSetupStatus";
import { runProjectSetupJob } from "@/utils/projectSetupJob";
import { useAuth } from "@/hooks/useAuth";
import { getUserCountryCode, getUserProjectRegion } from "@/utils/projectRegion";
import { FEATURE_KEYS, hasFeatureAccess } from "@/utils/featureAccess";
import { useNeighborCollisions } from "@/hooks/useNeighborCollisions";
import { useLtePrediction } from "@/hooks/useLtePrediction";
import useColorForLog from "@/hooks/useColorForLog";
import {
  useBestNetworkCalculation,
  DEFAULT_WEIGHTS,
} from "@/hooks/useBestNetworkCalculation";

import { useNetworkSamples } from "@/hooks/useNetworkSamples";
import { usePredictionData } from "@/hooks/usePredictionData";
import { useSessionNeighbors } from "@/hooks/useSessionNeighbors";
import { useSubSessionAnalytics } from "@/hooks/useSubSessionAnalytics";
import { useProjectPolygons } from "@/hooks/useProjectPolygons";
import { useProjectBuildingClutterTiles } from "@/hooks/useProjectBuildingClutterTiles";
import { useProjectSavedSourceGeometries } from "@/hooks/useProjectSavedSourceGeometries";
import { useAreaPolygons } from "@/hooks/useAreaPolygons";
import { useUnifiedGridViewDataPair } from "@/features/unified-map/processing/useUnifiedGridViewData.js";

// Utils
import { getTechnologyFamily } from "@/utils/technologySelection";
import {
  normalizeProviderName,
  normalizeTechName,
  getBandColor,
  getTechnologyColor,
  getProviderColor,
  generateColorFromHash,
  getRegisteredColor,
} from "@/utils/colorUtils";
import { PolygonChecker as FastPolygonChecker } from "@/utils/polygonUtils";
import { getMetricValueFromLog, getPciColor } from "@/utils/metrics";
import { getNetworkLogType, isWifiNetworkLog } from "@/utils/networkLogType";
import { shouldRenderLogOnMap } from "@/utils/mapEventRenderFilter";
import {
  buildOrderedDriveLogs,
  buildHandoverTransitionsFromOrdered,
} from "@/utils/handoverTransitions";
import {
  findProjectInProjectsCache,
  upsertProjectInProjectsCache,
  writeProjectsListCache,
} from "@/utils/projectsCache";
import { createZoomStepControl } from "@/utils/mapZoomStepControl";
import { DEBUG_L3, traceL3Event, traceL3Effect } from "@/utils/l3Debug";
import { getMacDetailValueFromLog } from "@/utils/metrics";
import {
  DEFAULT_CENTER,
  DEFAULT_COVERAGE_FILTERS,
  DEFAULT_DATA_FILTERS,
  DEFAULT_MAP_ZOOM,
  DRAWN_POLYGON_FILL_OPACITY,
  DRAWN_POLYGON_OPACITY,
  EMPTY_LIST,
  EMPTY_POLYGONS,
  GRID_POLYGON_FILL_OPACITY,
  GRID_POLYGON_STROKE_OPACITY,
  MAP_ZOOM_LOCK_EVENT,
  MAP_ZOOM_LOCK_STORAGE_KEY,
  METRIC_CONFIG,
  SESSION_QUERY_KEYS,
  coordinatesToWktPolygon,
  debounce,
  extractPolygonIdFromSaveResponse,
  getColorForMetricValue,
  hexToRgbaArray,
  normalizeMetric,
  parseSessionIds,
  readInitialMapZoomLock,
  toFiniteNumber,
  toSessionCsv,
} from "@/utils/unifiedMapConfig";

const UnifiedMapSidebar = lazy(
  () => import("@/components/unifiedMap/UnifiedMapSideBar.jsx"),
);
const UnifiedDetailLogs = lazy(
  () => import("@/components/unifiedMap/UnifiedDetailLogs"),
);

const formatIndoorOutdoorValue = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return null;

  // Keep only the label part before "(...)" e.g. "Ouotdot (1.13)" -> "Ouotdot"
  const labelBeforeBracket = raw.split("(")[0].trim().toLowerCase();
  if (!labelBeforeBracket) return null;

  // Common misspellings seen in source data
  if (["ouotdot", "outdot", "oudoor", "outdor"].includes(labelBeforeBracket)) {
    return "outdoor";
  }
  if (["indor", "indoorr", "inodor"].includes(labelBeforeBracket)) {
    return "indoor";
  }

  if (labelBeforeBracket.includes("indoor")) return "indoor";
  if (labelBeforeBracket.includes("outdoor")) return "outdoor";
  if (labelBeforeBracket === "in") return "indoor";
  if (labelBeforeBracket === "out") return "outdoor";

  return null;
};

const getIndoorOutdoorBucket = (value) => {
  return formatIndoorOutdoorValue(value);
};

const TerrainElevationProfile = ({ drawing, hoverControllerRef }) => {
  const profile = normalizeElevationProfile(drawing?.elevationProfile);
  const svgRef = useRef(null);
  const pendingHoverFrameRef = useRef(null);
  const pendingPointerRef = useRef(null);
  const [hoveredSample, setHoveredSample] = useState(null);

  const width = 420;
  const height = 148;
  const pad = { top: 12, right: 14, bottom: 24, left: 48 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const elevations = profile.length > 0
    ? profile.map((point) => point.elevation)
    : [0];
  const minElevation = Math.min(...elevations);
  const maxElevation = Math.max(...elevations);
  const elevationRange = Math.max(1, maxElevation - minElevation);
  const totalDistance = Math.max(1, Number(profile.at(-1)?.distance) || 0);
  const pointLocations = profile.map((point) => {
      const x = pad.left + (point.distance / totalDistance) * plotWidth;
      const y = pad.top + ((maxElevation - point.elevation) / elevationRange) * plotHeight;
      return { x, y };
  });
  const points = pointLocations.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const horizontalLabel = totalDistance >= 1000
    ? `${(totalDistance / 1000).toFixed(2)} km`
    : `${Math.round(totalDistance)} m`;
  const terrainDistance = Number(drawing?.terrainDistance);
  const target = useMemo(() => ({
    drawingId: drawing?.id,
    geometryRevision: drawing?.geometryRevision,
    profileRevision: drawing?.profileRevision,
  }), [drawing?.id, drawing?.geometryRevision, drawing?.profileRevision]);
  const clearHover = useCallback(() => {
    if (pendingHoverFrameRef.current !== null) {
      cancelAnimationFrame(pendingHoverFrameRef.current);
      pendingHoverFrameRef.current = null;
    }
    pendingPointerRef.current = null;
    setHoveredSample(null);
    hoverControllerRef?.current?.clearHover?.(target.drawingId);
  }, [hoverControllerRef, target.drawingId]);

  useEffect(() => {
    const controller = hoverControllerRef?.current;
    if (!controller) return undefined;
    const clearChartHover = (drawingId) => {
      if (drawingId !== undefined && String(drawingId) !== String(target.drawingId)) return;
      clearHover();
    };
    controller.clearChartHover = clearChartHover;
    clearHover();
    return () => {
      clearHover();
      if (controller.clearChartHover === clearChartHover) delete controller.clearChartHover;
    };
  }, [clearHover, hoverControllerRef, target.drawingId, target.geometryRevision, target.profileRevision]);

  const handlePointerMove = useCallback((event) => {
    pendingPointerRef.current = { clientX: event.clientX, clientY: event.clientY };
    if (pendingHoverFrameRef.current !== null) return;
    pendingHoverFrameRef.current = requestAnimationFrame(() => {
      pendingHoverFrameRef.current = null;
      const pointer = pendingPointerRef.current;
      pendingPointerRef.current = null;
      const svg = svgRef.current;
      const matrix = svg?.getScreenCTM?.();
      if (!svg || !pointer) return;
      let svgX;
      let svgY;
      if (matrix?.inverse && svg.createSVGPoint) {
        const point = svg.createSVGPoint();
        point.x = pointer.clientX;
        point.y = pointer.clientY;
        const local = point.matrixTransform(matrix.inverse());
        svgX = local.x;
        svgY = local.y;
      } else {
        const bounds = svg.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;
        svgX = ((pointer.clientX - bounds.left) / bounds.width) * width;
        svgY = ((pointer.clientY - bounds.top) / bounds.height) * height;
      }
      if (svgX < pad.left || svgX > width - pad.right || svgY < pad.top || svgY > height - pad.bottom) {
        clearHover();
        return;
      }
      const fraction = (svgX - pad.left) / plotWidth;
      const distance = Math.max(0, Math.min(totalDistance, fraction * totalDistance));
      const sampleIndex = findNearestElevationSample(profile, distance);
      if (sampleIndex < 0) {
        clearHover();
        return;
      }
      const sample = profile[sampleIndex];
      setHoveredSample({ index: sampleIndex, sample });
      hoverControllerRef?.current?.setHover?.(target, sample, sampleIndex);
    });
  }, [clearHover, height, hoverControllerRef, pad.bottom, pad.left, pad.right, pad.top, plotWidth, profile, target, totalDistance, width]);

  const selectedPoint = hoveredSample ? pointLocations[hoveredSample.index] : null;
  const tooltipX = selectedPoint
    ? Math.max(pad.left, Math.min(selectedPoint.x + 9, width - pad.right - 112))
    : 0;
  const tooltipY = selectedPoint
    ? Math.max(pad.top, Math.min(selectedPoint.y - 42, height - pad.bottom - 39))
    : 0;
  const formatDistance = (distance) => Number(distance) >= 1000
    ? `${(Number(distance) / 1000).toFixed(2)} km`
    : `${Math.round(Number(distance))} m`;

  if (profile.length < 2) return null;

  return (
    <section className="absolute bottom-4 right-4 z-[650] w-[min(440px,calc(100%-2rem))] rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-white shadow-2xl backdrop-blur-sm">
      <div className="mb-2 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Elevation profile</h2>
          <p className="text-[11px] text-slate-400">Google Terrain · sampled along measured line</p>
        </div>
        <div className="text-right text-[11px] leading-5 text-slate-300">
          <div>Terrain distance: <span className="font-semibold text-cyan-300">{Number.isFinite(terrainDistance) ? `${(terrainDistance / 1000).toFixed(2)} km` : "Calculating…"}</span></div>
          <div>Horizontal: {horizontalLabel}</div>
        </div>
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className="block w-full overflow-visible"
        role="img"
        aria-label={`Elevation profile from ${Math.round(minElevation)} to ${Math.round(maxElevation)} meters across ${horizontalLabel}`}
      >
        {[0, 0.5, 1].map((fraction) => {
          const y = pad.top + fraction * plotHeight;
          const value = maxElevation - fraction * elevationRange;
          return (
            <g key={fraction}>
              <line x1={pad.left} y1={y} x2={width - pad.right} y2={y} stroke="#334155" strokeDasharray="3 4" />
              <text x={pad.left - 7} y={y + 3.5} textAnchor="end" fill="#94a3b8" fontSize="10">{Math.round(value)}m</text>
            </g>
          );
        })}
        <line x1={pad.left} y1={height - pad.bottom} x2={width - pad.right} y2={height - pad.bottom} stroke="#64748b" />
        <polyline points={points} fill="none" stroke="#38bdf8" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={pointLocations[0].x} cy={pointLocations[0].y} r="3.5" fill="#22c55e" />
        <circle cx={pointLocations.at(-1).x} cy={pointLocations.at(-1).y} r="3.5" fill="#f97316" />
        {selectedPoint && (
          <g pointerEvents="none">
            <line x1={selectedPoint.x} y1={pad.top} x2={selectedPoint.x} y2={height - pad.bottom} stroke="#fef08a" strokeDasharray="3 3" strokeWidth="1.5" />
            <circle cx={selectedPoint.x} cy={selectedPoint.y} r="5" fill="#fef08a" stroke="#0f172a" strokeWidth="2" />
            <g transform={`translate(${tooltipX} ${tooltipY})`}>
              <rect width="106" height="36" rx="5" fill="#0f172a" stroke="#fef08a" strokeWidth="1" />
              <text x="7" y="14" fill="#f8fafc" fontSize="10">{formatDistance(hoveredSample.sample.distance)}</text>
              <text x="7" y="28" fill="#cbd5e1" fontSize="10">{Math.round(hoveredSample.sample.elevation)} m elevation</text>
            </g>
          </g>
        )}
        <rect
          x={pad.left}
          y={pad.top}
          width={plotWidth}
          height={plotHeight}
          fill="transparent"
          style={{ cursor: "crosshair", touchAction: "none" }}
          onPointerMove={handlePointerMove}
          onPointerLeave={clearHover}
          onPointerCancel={clearHover}
        />
        <text x={pad.left} y={height - 6} textAnchor="start" fill="#94a3b8" fontSize="10">0 km</text>
        <text x={width - pad.right} y={height - 6} textAnchor="end" fill="#94a3b8" fontSize="10">{horizontalLabel}</text>
      </svg>
      <div className="mt-1 flex justify-between gap-2 text-[11px] text-slate-300">
        <span>↑ Gain {Math.round(Number(drawing?.elevationGain) || 0)} m</span>
        <span>↓ Loss {Math.round(Number(drawing?.elevationLoss) || 0)} m</span>
        <span>{profile.length} samples</span>
      </div>
    </section>
  );
};

const DEFAULT_SITE_FILTERS = Object.freeze({
  technologies: [],
  operators: [],
  bands: [],
  pcis: [],
});

const CLUTTER_TILES_FEATURE_AVAILABLE = true;
const SITE_CLUSTER_COLOR_PATTERN =
  /^(#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\([^)]{1,80}\)|hsla?\([^)]{1,80}\))$/i;

// extra_json fields that should never appear as selectable "MAC Detail" fields
// in the Color By / KPI Filters field dropdown.
const HIDDEN_MAC_DETAIL_FIELDS = new Set([
  "ps", "ps_data", "cs", "cs_data", "sub_session_detail", "sub_session_details",
  "altitude",
]);

const SITE_OPERATOR_COLOR_PREFIX = "operator:";

const getLatestStoredGridScenarioId = (options) => {
  const rows = Array.isArray(options) ? options : [];
  if (rows.length === 0) return null;

  const latest = rows.reduce((current, candidate) => {
    if (!current) return candidate;
    const currentTime = Date.parse(String(current.created_at || ""));
    const candidateTime = Date.parse(String(candidate.created_at || ""));
    if (Number.isFinite(candidateTime) && !Number.isFinite(currentTime)) return candidate;
    if (Number.isFinite(candidateTime) && Number.isFinite(currentTime)) {
      return candidateTime > currentTime ? candidate : current;
    }
    return Number(candidate.scenario_id) > Number(current.scenario_id) ? candidate : current;
  }, null);

  const scenarioId = Number(latest?.scenario_id);
  return Number.isFinite(scenarioId) && scenarioId > 0 ? scenarioId : null;
};

const normalizeStoredGridDeltaVariant = (value) => {
  const variant = String(value ?? "").trim().toLowerCase();
  if (variant === "optimised") return "optimized";
  return variant;
};

const getStoredGridSiteLegendFilterValue = (
  row,
  colorMode = "Operator",
  sitePredictionVersion = "original",
) => {
  const version = String(sitePredictionVersion || "").trim().toLowerCase();
  const variant = normalizeStoredGridDeltaVariant(
    row?.deltaVariant ?? row?.delta_variant ?? row?.deltaClass ?? row?.delta_class ?? "",
  );
  const isDeltaMode =
    version === "delta" || variant === "baseline" || variant === "optimized";

  if (isDeltaMode) {
    return {
      mode: "delta",
      value: variant || "unknown",
    };
  }

  const mode = String(colorMode || "Operator").trim().toLowerCase();
  if (mode === "pci") {
    return {
      mode,
      value: String(row?.pci ?? row?.PCI ?? "Unknown").trim() || "Unknown",
    };
  }
  if (mode === "band") {
    return {
      mode,
      value: normalizeBandName(row?.band ?? row?.Band ?? "Unknown"),
    };
  }
  if (mode === "technology") {
    return {
      mode,
      value: normalizeTechName(row?.technology ?? row?.Technology ?? row?.tech ?? "Unknown"),
    };
  }

  return {
    mode: "operator",
    value:
      normalizeProviderName(
        row?.provider ??
          row?.bestOperator ??
          row?.operator ??
          row?.network ??
          row?.Network ??
          "Unknown",
      ) || "Unknown",
  };
};

const matchesStoredGridSiteLegendFilter = (
  row,
  activeFilter,
  colorMode = "Operator",
  sitePredictionVersion = "original",
) => {
  if (!activeFilter?.value) return true;
  const category = getStoredGridSiteLegendFilterValue(row, colorMode, sitePredictionVersion);
  return (
    String(category.mode || "").toLowerCase() === String(activeFilter.mode || "").toLowerCase() &&
    String(category.value || "").toLowerCase() === String(activeFilter.value || "").toLowerCase()
  );
};

const normalizeSiteLegendOverrideKey = (mode, value) =>
  `${String(mode || "").trim().toLowerCase()}:${String(value ?? "").trim().toLowerCase()}`;

const mergeOperatorColorOverrides = (currentOverrides, rows = []) => {
  const nextOverrides = {};

  Object.entries(currentOverrides || {}).forEach(([key, value]) => {
    if (!String(key).startsWith(SITE_OPERATOR_COLOR_PREFIX)) {
      nextOverrides[key] = value;
    }
  });

  rows.forEach((row) => {
    const cluster = normalizeProviderName(row?.cluster || row?.Cluster || "");
    const color = String(row?.site_color ?? row?.siteColor ?? row?.colorCode ?? "").trim();
    if (!cluster || !SITE_CLUSTER_COLOR_PATTERN.test(color)) return;
    nextOverrides[normalizeSiteLegendOverrideKey("operator", cluster)] = color;
  });

  return nextOverrides;
};

const buildIndoorOutdoorFromLogs = (logs = []) => {
  const indoor = [];
  const outdoor = [];

  (logs || []).forEach((loc) => {
    const bucket = getIndoorOutdoorBucket(loc?.indoor_outdoor);
    if (!bucket) return;

    const entry = {
      Operator: loc?.provider || loc?.m_alpha_long || "Unknown",
      Technology: loc?.technology || loc?.network || loc?.networkType || "Unknown",
      KPIs: {
        avg_rsrp: toFiniteNumber(loc?.rsrp),
        avg_rsrq: toFiniteNumber(loc?.rsrq),
        avg_sinr: toFiniteNumber(loc?.sinr),
        avg_mos: toFiniteNumber(loc?.mos),
        avg_dl_tpt: toFiniteNumber(loc?.dl_tpt ?? loc?.dl_thpt ?? loc?.dl_rpt),
        avg_ul_tpt: toFiniteNumber(loc?.ul_tpt ?? loc?.ul_thpt ?? loc?.ul_rpt),
      },
      AppUsage: [],
    };

    if (bucket === "indoor") indoor.push(entry);
    if (bucket === "outdoor") outdoor.push(entry);
  });

  return { indoor, outdoor };
};

const sanitizeUnifiedMapError = (value, fallbackMessage) => {
  const raw = String(value || "").trim();
  if (!raw) return fallbackMessage;

  const firstLine = raw.split("\n")[0].trim();
  const withoutHeaders = firstLine.replace(/^site error:\s*/i, "").replace(/^data error:\s*/i, "").trim();
  const beforeStack = withoutHeaders.split(/\s+at\s+/i)[0].trim();
  const normalized = beforeStack || withoutHeaders || raw;

  if (/latitude .*out of range/i.test(raw) || /st_geomfromtext/i.test(raw)) {
    return "Map polygon filtering failed because one location has invalid coordinate order.";
  }

  if (/http\s*500/i.test(raw)) {
    return fallbackMessage;
  }

  return normalized.length > 220 ? fallbackMessage : normalized;
};

const readLogTimestampMs = (loc) => {
  const raw =
    loc?.timestamp ??
    loc?.Timestamp ??
    loc?.time_stamp ??
    loc?.timeStamp ??
    loc?.log_time ??
    loc?.logTime;
  if (!raw) return null;
  const parsed = new Date(raw).getTime();
  return Number.isFinite(parsed) ? parsed : null;
};

const readLogSessionKey = (loc) => {
  const value = loc?.session_id ?? loc?.sessionId ?? loc?.SessionId ?? loc?.sessionID;
  const key = String(value ?? "").trim();
  return key || null;
};

const isWifiLogRow = (row) => {
  return isWifiNetworkLog(row);
};

const cleanWifiProviderName = (value) => {
  const text = String(value ?? "").trim().replace(/^["']+|["']+$/g, "");
  if (!text) return null;
  if (/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(text)) return null;
  return text;
};

const getProviderDisplayName = (row) => {
  if (isWifiLogRow(row)) {
    return (
      cleanWifiProviderName(row?.provider) ||
      cleanWifiProviderName(row?.Provider) ||
      cleanWifiProviderName(row?.m_alpha_short) ||
      cleanWifiProviderName(row?.m_alpha_long) ||
      null
    );
  }

  return normalizeProviderName(
    row?.provider ?? row?.Provider ?? row?.m_alpha_long ?? row?.operator ?? row?.Operator ?? "",
  );
};

const getLegendFilterItems = (legendFilter) => {
  if (!legendFilter) return [];
  if (Array.isArray(legendFilter.filters)) return legendFilter.filters.filter(Boolean);
  return [legendFilter];
};

const matchesUnifiedLegendFilter = (log, legendFilter) => {
  if (legendFilter.type === "metric") {
    const value = getMetricValueFromLog(log, legendFilter.metric);
    const min = Number(legendFilter?.min);
    const max = Number(legendFilter?.max);
    const includeMax = Boolean(legendFilter?.includeMax);

    if (!Number.isFinite(value)) return false;
    if (legendFilter?.min === null && Number.isFinite(max)) return value < max;
    if (Number.isFinite(min) && legendFilter?.max === null) return value >= min;
    if (![min, max].every(Number.isFinite)) return false;

    const lowerMatch = value >= min;
    const upperMatch = includeMax ? value <= max : value < max;
    return lowerMatch && upperMatch;
  }

  if (legendFilter.type === "pci") {
    const value = getMetricValueFromLog(log, "pci");
    return Number.isFinite(value) && Math.floor(value) === Number(legendFilter.value);
  }

  if (legendFilter.type === "tac") {
    const value = log?.tac ?? log?.TAC;
    return String(value ?? "") === String(legendFilter.value ?? "");
  }

  if (legendFilter.type === "category") {
    let key = "Unknown";

    if (legendFilter.key === "provider") {
      key = getProviderDisplayName(log) || "Unknown";
    } else if (legendFilter.key === "technology") {
      const tech = log?.network || log?.Network || log?.technology || log?.networkType;
      const band =
        log?.band ||
        log?.Band ||
        log?.neighbourBand ||
        log?.neighborBand ||
        log?.neighbour_band;
      key = normalizeTechName(tech, band) || "Unknown";
    } else if (legendFilter.key === "band") {
      const band = String(
        log?.neighbourBand ||
          log?.neighborBand ||
          log?.neighbour_band ||
          log?.band ||
          log?.Band ||
          "",
      ).trim();
      const normalizedBand = normalizeBandName(band);
      key =
        normalizedBand && normalizedBand !== "-1" ? normalizedBand : "Unknown";
    } else if (legendFilter.key === "nodebid") {
      key =
        String(log?.nodebid ?? log?.nodeb_id ?? log?.nodebId ?? "").trim() ||
        "Unknown";
    } else if (legendFilter.key === "cell_id") {
      key =
        String(log?.cell_id ?? log?.cellId ?? log?.CellId ?? "").trim() ||
        "Unknown";
    } else if (legendFilter.key === "earfcn") {
      key =
        String(log?.earfcn ?? log?.EARFCN ?? log?.Earfcn ?? "").trim() ||
        "Unknown";
    } else if (legendFilter.key === "pci") {
      const pci = Number.parseInt(log?.pci ?? log?.PCI ?? log?.best_pci, 10);
      key = Number.isFinite(pci) ? String(pci) : "Unknown";
    } else if (legendFilter.key === "wifi_channel") {
      key = String(log?.wifi_channel ?? log?.wifiChannel ?? "").trim() || "Unknown";
    } else if (legendFilter.key === "mac_detail") {
      key = String(getMacDetailValueFromLog(log, legendFilter.metric) ?? "").trim() || "Unknown";
    }

    return String(key) === String(legendFilter.value);
  }

  return true;
};

const formatDurationClock = (seconds) => {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return [hours, minutes, secs]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
};

const getNormalizedLocationTechnology = (row = {}) => {
  const band =
    row?.band ??
    row?.Band ??
    row?.primaryBand ??
    row?.primary_band ??
    row?.neighbourBand ??
    null;

  const candidates = [
    row?.network,
    row?.Network,
    row?.rat,
    row?.RAT,
    row?.radio_access_technology,
    row?.RadioAccessTechnology,
    row?.technology,
    row?.Technology,
    row?.networkType,
    row?.NetworkType,
    row?.network_type,
  ];

  for (const candidate of candidates) {
    if (!String(candidate ?? "").trim()) continue;
    const normalized = normalizeTechName(candidate, band);
    if (normalized && String(normalized).trim().toLowerCase() !== "unknown") {
      return normalized;
    }
  }

  return normalizeTechName(null, band);
};

const buildDurationRowsFromNetworkLogs = (logs = []) => {
  if (!Array.isArray(logs) || logs.length < 2) return [];

  const orderedLogs = logs
    .map((loc, index) => ({
      loc,
      index,
      sessionKey: readLogSessionKey(loc),
      timestampMs: readLogTimestampMs(loc),
    }))
    .filter((entry) => entry.sessionKey && Number.isFinite(entry.timestampMs))
    .sort((a, b) => {
      const sessionDiff = String(a.sessionKey).localeCompare(String(b.sessionKey));
      if (sessionDiff !== 0) return sessionDiff;
      if (a.timestampMs !== b.timestampMs) return a.timestampMs - b.timestampMs;
      return a.index - b.index;
    });

  const totals = new Map();

  for (let i = 0; i < orderedLogs.length - 1; i += 1) {
    const current = orderedLogs[i];
    const next = orderedLogs[i + 1];
    if (current.sessionKey !== next.sessionKey) continue;

    const diffSeconds = (next.timestampMs - current.timestampMs) / 1000;
    if (diffSeconds <= 0 || diffSeconds > 3600) continue;

    const row = current.loc || {};
    const provider = getProviderDisplayName(row);
    const networkType = getNormalizedLocationTechnology(row);

    if (!provider || String(provider).trim().toLowerCase() === "unknown") continue;
    if (!networkType || String(networkType).trim().toLowerCase() === "unknown") continue;

    const key = `${provider}|${networkType}`;
    totals.set(key, (totals.get(key) || 0) + diffSeconds);
  }

  return Array.from(totals.entries())
    .map(([key, seconds]) => {
      const [provider, networkType] = key.split("|");
      return {
        provider,
        networkType,
        timeSeconds: Math.round(seconds * 100) / 100,
        totaltime: formatDurationClock(seconds),
      };
    })
    .sort((a, b) => b.timeSeconds - a.timeSeconds);
};

const areCentersEqual = (a, b, tolerance = 1e-7) => {
  if (!a || !b) return false;
  return (
    Math.abs(Number(a.lat) - Number(b.lat)) <= tolerance &&
    Math.abs(Number(a.lng) - Number(b.lng)) <= tolerance
  );
};

const getColorFromValueOrMetric = (value, thresholds, metric) => {
  if (value == null || isNaN(value)) return "#999999";

  if (thresholds?.length > 0) {
    const sorted = [...thresholds]
      .filter((t) => t.min != null && t.max != null)
      .sort((a, b) => parseFloat(a.min) - parseFloat(b.min));

    let matchedThreshold = null;
    for (const t of sorted) {
      const min = parseFloat(t.min);
      const max = parseFloat(t.max);
      const isLastRange = t === sorted[sorted.length - 1];
      if (value >= min && (isLastRange ? value <= max : value < max)) {
        matchedThreshold = t;
      }
    }
    if (matchedThreshold?.color) return matchedThreshold.color;
    if (sorted.length > 0) {
      if (value < sorted[0].min) return sorted[0].color;
      if (value > sorted[sorted.length - 1].max)
        return sorted[sorted.length - 1].color;
    }
    return "#999999";
  }
  return getColorForMetricValue(value, metric);
};

const getThresholdKey = (metric) => {
  return normalizeMetric(metric);
};

const isPointInPolygon = (point, polygon) => {
  const path = getPolygonPath(polygon);
  if (!Array.isArray(path) || path.length < 3) return false;
  const lat = point.lat ?? point.latitude;
  const lng = point.lng ?? point.longitude;
  if (lat == null || lng == null) return false;
  const bbox = polygon?.bbox;
  if (
    bbox &&
    (lat < bbox.south || lat > bbox.north || lng < bbox.west || lng > bbox.east)
  ) {
    return false;
  }

  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const xi = Number(path[i]?.lng);
    const yi = Number(path[i]?.lat);
    const xj = Number(path[j]?.lng);
    const yj = Number(path[j]?.lat);
    if (![xi, yi, xj, yj].every(Number.isFinite)) continue;
    if (
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
};

function getPolygonPath(polygon) {
  const rawPaths = polygon?.paths;
  if (Array.isArray(polygon?.path)) return polygon.path;
  if (Array.isArray(rawPaths?.[0])) return rawPaths[0];
  if (Array.isArray(rawPaths)) return rawPaths;
  return [];
}

const getGridCellBounds = (point = {}) => {
  if (Array.isArray(point?.polygon) && point.polygon.length >= 4) {
    const coords = point.polygon
      .map((coord) => ({
        lng: Number(coord?.[0] ?? coord?.lng),
        lat: Number(coord?.[1] ?? coord?.lat),
      }))
      .filter((coord) => Number.isFinite(coord.lat) && Number.isFinite(coord.lng));
    if (coords.length >= 4) {
      return {
        south: Math.min(...coords.map((coord) => coord.lat)),
        north: Math.max(...coords.map((coord) => coord.lat)),
        west: Math.min(...coords.map((coord) => coord.lng)),
        east: Math.max(...coords.map((coord) => coord.lng)),
      };
    }
  }

  const bounds = point?.bounds || {};
  const south = Number(bounds.south ?? point.min_lat);
  const north = Number(bounds.north ?? point.max_lat);
  const west = Number(bounds.west ?? point.min_lon);
  const east = Number(bounds.east ?? point.max_lon);
  if ([south, north, west, east].every(Number.isFinite) && north > south && east > west) {
    return { south, north, west, east };
  }
  return null;
};

const getPolygonArea = (path = []) => {
  if (!Array.isArray(path) || path.length < 3) return 0;
  let area = 0;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    area += Number(path[j].lng) * Number(path[i].lat) - Number(path[i].lng) * Number(path[j].lat);
  }
  return Math.abs(area) / 2;
};

const interpolateByLng = (start, end, lng) => {
  const delta = end.lng - start.lng;
  if (Math.abs(delta) < 1e-12) return { lat: start.lat, lng };
  const t = (lng - start.lng) / delta;
  return { lat: start.lat + (end.lat - start.lat) * t, lng };
};

const interpolateByLat = (start, end, lat) => {
  const delta = end.lat - start.lat;
  if (Math.abs(delta) < 1e-12) return { lat, lng: start.lng };
  const t = (lat - start.lat) / delta;
  return { lat, lng: start.lng + (end.lng - start.lng) * t };
};

const clipPolygon = (path, isInside, getIntersection) => {
  if (!Array.isArray(path) || path.length === 0) return [];
  const output = [];
  let previous = path[path.length - 1];
  let previousInside = isInside(previous);

  path.forEach((current) => {
    const currentInside = isInside(current);
    if (currentInside) {
      if (!previousInside) output.push(getIntersection(previous, current));
      output.push(current);
    } else if (previousInside) {
      output.push(getIntersection(previous, current));
    }
    previous = current;
    previousInside = currentInside;
  });

  return output.filter((point) => Number.isFinite(point?.lat) && Number.isFinite(point?.lng));
};

const getPolygonRectOverlapArea = (polygon, bounds) => {
  if (!bounds) return 0;
  const path = getPolygonPath(polygon)
    .map((point) => ({ lat: Number(point?.lat), lng: Number(point?.lng) }))
    .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng));
  if (path.length < 3) return 0;

  let clipped = path;
  clipped = clipPolygon(clipped, (p) => p.lng >= bounds.west, (a, b) => interpolateByLng(a, b, bounds.west));
  clipped = clipPolygon(clipped, (p) => p.lng <= bounds.east, (a, b) => interpolateByLng(a, b, bounds.east));
  clipped = clipPolygon(clipped, (p) => p.lat >= bounds.south, (a, b) => interpolateByLat(a, b, bounds.south));
  clipped = clipPolygon(clipped, (p) => p.lat <= bounds.north, (a, b) => interpolateByLat(a, b, bounds.north));
  return getPolygonArea(clipped);
};

const getWeightedGridAverageForPolygon = (polygon, points = [], metric, useGridWeights) => {
  const normalizedMetric = normalizeMetric(metric);
  let weightedSum = 0;
  let totalWeight = 0;
  let contributingCells = 0;

  points.forEach((point) => {
    const direct = parseFloat(point?.[normalizedMetric] ?? point?.[metric]);
    const value = !Number.isNaN(direct)
      ? direct
      : parseFloat(point?.metric_value ?? point?.value);
    if (!Number.isFinite(value)) return;

    let weight = 0;
    if (useGridWeights) {
      weight = getPolygonRectOverlapArea(polygon, getGridCellBounds(point));
    } else if (isPointInPolygon(point, polygon)) {
      weight = 1;
    }

    if (weight <= 0) return;
    weightedSum += value * weight;
    totalWeight += weight;
    contributingCells += 1;
  });

  return {
    average: totalWeight > 0 ? weightedSum / totalWeight : null,
    count: contributingCells,
  };
};

const getGridCellCssColor = (cell, metric, thresholds) => {
  const normalizedMetric = normalizeMetric(metric);
  const direct = parseFloat(cell?.[normalizedMetric] ?? cell?.[metric]);
  const value = !Number.isNaN(direct)
    ? direct
    : parseFloat(cell?.metric_value ?? cell?.value);
  return Number.isFinite(value)
    ? getColorFromValueOrMetric(value, thresholds, metric)
    : "#64748b";
};

const clipSegmentToBounds = (start, end, bounds) => {
  if (!bounds) return null;
  const x0 = Number(start.lng);
  const y0 = Number(start.lat);
  const x1 = Number(end.lng);
  const y1 = Number(end.lat);
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;

  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const checks = [
    [-dx, x0 - bounds.west],
    [dx, bounds.east - x0],
    [-dy, y0 - bounds.south],
    [dy, bounds.north - y0],
  ];

  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      t0 = Math.max(t0, r);
    } else {
      t1 = Math.min(t1, r);
    }
    if (t0 > t1) return null;
  }

  if (t1 - t0 < 1e-6) return null;
  return [
    { lat: y0 + dy * t0, lng: x0 + dx * t0 },
    { lat: y0 + dy * t1, lng: x0 + dx * t1 },
  ];
};

const getSegmentProgress = (point, start, end) => {
  const dx = Number(end.lng) - Number(start.lng);
  const dy = Number(end.lat) - Number(start.lat);
  const denominator = dx * dx + dy * dy;
  if (denominator <= 1e-20) return 0;
  return (((Number(point.lng) - Number(start.lng)) * dx) + ((Number(point.lat) - Number(start.lat)) * dy)) / denominator;
};

const filterPointsInsidePolygons = (points = [], polygonChecker = null) => {
  if (!Array.isArray(points) || points.length === 0) return [];
  if (!polygonChecker) return points;
  return polygonChecker.filter(points);
};

const normalizeKey = (value) => {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const num = Number(raw);
  if (Number.isFinite(num) && Number.isInteger(num)) return String(num);
  return raw;
};

const normalizeProjectSiteSize = (value, fallback = 1) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.max(0.25, Math.min(5, Number(numeric.toFixed(2))));
};

const getCircleBoundaryPoints = (circle, pointCount = 48) => {
  const centerLat = Number(circle?.center?.lat);
  const centerLng = Number(circle?.center?.lng);
  const radiusMeters = Number(circle?.radius);
  if (
    !Number.isFinite(centerLat) ||
    !Number.isFinite(centerLng) ||
    !Number.isFinite(radiusMeters) ||
    radiusMeters <= 0
  ) {
    return [];
  }

  const earthRadiusMeters = 6378137;
  const angularDistance = radiusMeters / earthRadiusMeters;
  const centerLatRad = (centerLat * Math.PI) / 180;
  const centerLngRad = (centerLng * Math.PI) / 180;

  return Array.from({ length: pointCount }, (_, index) => {
    const bearing = (2 * Math.PI * index) / pointCount;
    const latRad = Math.asin(
      Math.sin(centerLatRad) * Math.cos(angularDistance) +
        Math.cos(centerLatRad) * Math.sin(angularDistance) * Math.cos(bearing),
    );
    const lngRad =
      centerLngRad +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(centerLatRad),
        Math.cos(angularDistance) - Math.sin(centerLatRad) * Math.sin(latRad),
      );

    return {
      lat: (latRad * 180) / Math.PI,
      lng: (lngRad * 180) / Math.PI,
    };
  });
};

const getSaveableShapeCoordinates = (shape) => {
  const geometry = shape?.geometry;
  if (!geometry) return [];

  if (
    geometry.type === "polygon" &&
    Array.isArray(geometry.polygon) &&
    geometry.polygon.length >= 3
  ) {
    return geometry.polygon;
  }

  const rectangle = geometry.rectangle;
  if (geometry.type === "rectangle" && rectangle?.sw && rectangle?.ne) {
    const south = Number(rectangle.sw.lat);
    const west = Number(rectangle.sw.lng);
    const north = Number(rectangle.ne.lat);
    const east = Number(rectangle.ne.lng);
    if ([south, west, north, east].every(Number.isFinite)) {
      return [
        { lat: south, lng: west },
        { lat: north, lng: west },
        { lat: north, lng: east },
        { lat: south, lng: east },
      ];
    }
  }

  if (geometry.type === "circle" && geometry.circle) {
    return getCircleBoundaryPoints(geometry.circle);
  }

  return [];
};

const getGeometryBounds = (geometry) => {
  if (!geometry) return null;
  const points = [];

  if (geometry.type === "polygon" && Array.isArray(geometry.polygon)) {
    points.push(...geometry.polygon);
  } else if (geometry.type === "polyline" && Array.isArray(geometry.path)) {
    points.push(...geometry.path);
  } else if (geometry.type === "rectangle" && geometry.rectangle?.sw && geometry.rectangle?.ne) {
    points.push(geometry.rectangle.sw, geometry.rectangle.ne);
  } else if (geometry.type === "circle" && geometry.circle?.center) {
    const center = geometry.circle.center;
    const radiusMeters = Number(geometry.circle.radius);
    if (Number.isFinite(radiusMeters) && radiusMeters > 0) {
      const metersPerDegLat = 111320;
      const metersPerDegLng = Math.max(
        1,
        111320 * Math.cos((Number(center.lat) * Math.PI) / 180),
      );
      const latDelta = radiusMeters / metersPerDegLat;
      const lngDelta = radiusMeters / metersPerDegLng;
      return {
        south: Number(center.lat) - latDelta,
        north: Number(center.lat) + latDelta,
        west: Number(center.lng) - lngDelta,
        east: Number(center.lng) + lngDelta,
      };
    }
  }

  const normalized = points
    .map((point) => ({ lat: Number(point?.lat), lng: Number(point?.lng) }))
    .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng));
  if (!normalized.length) return null;
  return {
    south: Math.min(...normalized.map((point) => point.lat)),
    north: Math.max(...normalized.map((point) => point.lat)),
    west: Math.min(...normalized.map((point) => point.lng)),
    east: Math.max(...normalized.map((point) => point.lng)),
  };
};

const isPointInsideGeometry = (point, geometry) => {
  if (!point || !geometry) return false;
  const candidate = { lat: Number(point.lat), lng: Number(point.lng) };
  if (!Number.isFinite(candidate.lat) || !Number.isFinite(candidate.lng)) return false;

  if (geometry.type === "rectangle" && geometry.rectangle?.sw && geometry.rectangle?.ne) {
    const south = Math.min(Number(geometry.rectangle.sw.lat), Number(geometry.rectangle.ne.lat));
    const north = Math.max(Number(geometry.rectangle.sw.lat), Number(geometry.rectangle.ne.lat));
    const west = Math.min(Number(geometry.rectangle.sw.lng), Number(geometry.rectangle.ne.lng));
    const east = Math.max(Number(geometry.rectangle.sw.lng), Number(geometry.rectangle.ne.lng));
    return candidate.lat >= south && candidate.lat <= north && candidate.lng >= west && candidate.lng <= east;
  }

  if (geometry.type === "circle" && geometry.circle?.center) {
    const center = {
      lat: Number(geometry.circle.center.lat),
      lng: Number(geometry.circle.center.lng),
    };
    const radius = Number(geometry.circle.radius);
    return Number.isFinite(radius) && getApproxDistanceMeters(candidate, center) <= radius;
  }

  if (geometry.type === "polygon" && Array.isArray(geometry.polygon)) {
    return isPointInPolygon(candidate, { paths: [geometry.polygon] });
  }

  return false;
};

const getApproxDistanceMeters = (a, b) => {
  const lat1 = Number(a?.lat);
  const lng1 = Number(a?.lng);
  const lat2 = Number(b?.lat ?? b?.latitude);
  const lng2 = Number(b?.lng ?? b?.lon ?? b?.longitude);
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return Infinity;
  const meanLatRad = (((lat1 + lat2) / 2) * Math.PI) / 180;
  const dx = (lng2 - lng1) * 111320 * Math.cos(meanLatRad);
  const dy = (lat2 - lat1) * 111320;
  return Math.sqrt(dx * dx + dy * dy);
};

const getLogPoint = (log) => {
  const lat = Number(log?.lat ?? log?.latitude ?? log?.Lat);
  const lng = Number(log?.lng ?? log?.lon ?? log?.longitude ?? log?.Lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
};

const NUMERIC_FILL_FIELDS = [
  "rsrp",
  "rsrq",
  "sinr",
  "mos",
  "dl_thpt",
  "ul_thpt",
  "dl_tpt",
  "ul_tpt",
  "latency",
  "jitter",
  "lte_bler",
  "rssi",
  "cqi",
];

const interpolateNumericFields = (neighbors) => {
  const result = {};
  NUMERIC_FILL_FIELDS.forEach((field) => {
    let totalWeight = 0;
    let weighted = 0;
    neighbors.forEach(({ log, distance }) => {
      const value = Number(log?.[field]);
      if (!Number.isFinite(value)) return;
      const weight = 1 / Math.max(distance, 1);
      weighted += value * weight;
      totalWeight += weight;
    });
    if (totalWeight > 0) result[field] = Number((weighted / totalWeight).toFixed(3));
  });
  return result;
};

const findNearestLogs = (point, sourceLogs, limit = 4) =>
  (sourceLogs || [])
    .map((log) => {
      const logPoint = getLogPoint(log);
      return logPoint ? { log, distance: getApproxDistanceMeters(point, logPoint) } : null;
    })
    .filter((entry) => entry && Number.isFinite(entry.distance))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, limit);

const buildGeneratedLog = ({ point, sourceLogs, index, drawingId }) => {
  const neighbors = findNearestLogs(point, sourceLogs);
  const nearest = neighbors[0]?.log || {};
  return {
    ...nearest,
    ...interpolateNumericFields(neighbors),
    id: `draw-fill-${drawingId}-${index}`,
    log_id: `draw-fill-${drawingId}-${index}`,
    lat: Number(point.lat.toFixed(7)),
    lng: Number(point.lng.toFixed(7)),
    latitude: Number(point.lat.toFixed(7)),
    longitude: Number(point.lng.toFixed(7)),
    is_generated_log: true,
    generated_log: true,
    source: "draw-fill",
    generated_from_drawing_id: drawingId,
    generated_nearest_distance_m: Number((neighbors[0]?.distance ?? 0).toFixed(2)),
  };
};

const getPolylinePath = (geometry) =>
  (geometry?.path || [])
    .map((point) => ({ lat: Number(point?.lat), lng: Number(point?.lng) }))
    .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng));

const getPolylineLengthMeters = (path = []) => {
  let total = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    total += getApproxDistanceMeters(path[i], path[i + 1]);
  }
  return total;
};

const samplePolylineGeometry = (
  geometry,
  spacingMeters,
  maxPoints,
  maxLengthMeters = Infinity,
) => {
  const path = getPolylinePath(geometry);
  if (path.length < 2) return [];

  const sampled = [];
  let cumulativeMeters = 0;
  for (let i = 0; i < path.length - 1 && sampled.length < maxPoints; i += 1) {
    const start = path[i];
    const end = path[i + 1];
    const distance = getApproxDistanceMeters(start, end);
    const steps = Math.max(1, Math.ceil(distance / spacingMeters));
    for (let step = 0; step <= steps && sampled.length < maxPoints; step += 1) {
      if (i > 0 && step === 0) continue;
      const t = step / steps;
      // Only generate logs up to the allowed line length (e.g. 1 km).
      if (cumulativeMeters + distance * t > maxLengthMeters) return sampled;
      sampled.push({
        lat: start.lat + (end.lat - start.lat) * t,
        lng: start.lng + (end.lng - start.lng) * t,
      });
    }
    cumulativeMeters += distance;
  }
  return sampled;
};

const sampleAreaGeometry = (geometry, spacingMeters, maxPoints) => {
  const bounds = getGeometryBounds(geometry);
  if (!bounds) return [];
  const centerLat = (bounds.south + bounds.north) / 2;
  const metersPerDegLat = 111320;
  const metersPerDegLng = Math.max(1, 111320 * Math.cos((centerLat * Math.PI) / 180));
  const stepLat = spacingMeters / metersPerDegLat;
  const stepLng = spacingMeters / metersPerDegLng;
  if (![stepLat, stepLng].every((value) => Number.isFinite(value) && value > 0)) return [];

  const sampled = [];
  for (let lat = bounds.south + stepLat / 2; lat <= bounds.north && sampled.length < maxPoints; lat += stepLat) {
    for (let lng = bounds.west + stepLng / 2; lng <= bounds.east && sampled.length < maxPoints; lng += stepLng) {
      const point = { lat, lng };
      if (isPointInsideGeometry(point, geometry)) sampled.push(point);
    }
  }
  return sampled;
};

const getLocationIdKey = (loc) =>
  normalizeKey(
    loc?.id ??
    loc?.Id ??
    loc?.ID ??
    loc?.log_id ??
    loc?.LogId ??
    loc?.logId ??
    loc?.logID,
  );

const getLocationPciKey = (loc) =>
  normalizeKey(
    loc?.pci ??
    loc?.Pci ??
    loc?.PCI ??
    loc?.physical_cell_id ??
    loc?.physicalCellId ??
    loc?.cell_id ??
    loc?.CellId ??
    loc?.cellId,
  );

const toCoordinateKey = (latValue, lngValue) => {
  const lat = Number(latValue);
  const lng = Number(lngValue);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return `${lat.toFixed(6)}|${lng.toFixed(6)}`;
};

const getLocationCoordinateKey = (loc) =>
  toCoordinateKey(
    loc?.lat ?? loc?.latitude ?? loc?.Lat,
    loc?.lng ?? loc?.lon ?? loc?.longitude ?? loc?.Lng,
  );

const setLookupCount = (lookup, key, count) => {
  if (!key || !Number.isFinite(count)) return;
  const prev = lookup.get(key);
  const prevCount =
    prev && typeof prev === "object" ? Number(prev.count) : Number(prev);
  if (prev == null || !Number.isFinite(prevCount) || count > prevCount) {
    lookup.set(key, count);
  }
};

const getLookupCountForLocation = (loc, lookup) => {
  if (!(lookup instanceof Map)) return null;
  const idKey = getLocationIdKey(loc);
  if (idKey && lookup.has(`id:${idKey}`)) {
    const value = lookup.get(`id:${idKey}`);
    return value && typeof value === "object" ? value.count : value;
  }
  const coordKey = getLocationCoordinateKey(loc);
  if (coordKey && lookup.has(`coord:${coordKey}`)) {
    const value = lookup.get(`coord:${coordKey}`);
    return value && typeof value === "object" ? value.count : value;
  }
  return null;
};

const setLookupValue = (lookup, key, value) => {
  if (!key || !value || !Number.isFinite(Number(value.count))) return;
  const prev = lookup.get(key);
  if (!prev || Number(value.count) > Number(prev.count)) {
    lookup.set(key, value);
  }
};

const getLookupDetailsForLocation = (loc, lookup) => {
  if (!(lookup instanceof Map)) return [];
  const idKey = getLocationIdKey(loc);
  if (idKey && lookup.has(`id:${idKey}`)) {
    const value = lookup.get(`id:${idKey}`);
    return Array.isArray(value?.details) ? value.details : [];
  }
  const coordKey = getLocationCoordinateKey(loc);
  if (coordKey && lookup.has(`coord:${coordKey}`)) {
    const value = lookup.get(`coord:${coordKey}`);
    return Array.isArray(value?.details) ? value.details : [];
  }
  return [];
};

const getLocationIdentityKey = (loc) =>
  getLocationIdKey(loc) || getLocationCoordinateKey(loc);

const isUnknownOption = (value) => {
  if (value == null) return true;
  const normalized = String(value).trim().toLowerCase();
  return (
    !normalized ||
    normalized === "unknown" ||
    normalized === "n/a" ||
    normalized === "na" ||
    normalized === "null" ||
    normalized === "undefined" ||
    normalized === "-"
  );
};

const splitAppNames = (value) =>
  String(value ?? "")
    .split(/[,;|]/)
    .map((item) => item.trim())
    .filter(Boolean);

const locationMatchesSelectedApps = (location, selectedApps = []) => {
  if (!selectedApps?.length) return true;
  const selected = new Set(
    selectedApps.map((app) => String(app ?? "").trim().toLowerCase()).filter(Boolean),
  );
  if (selected.size === 0) return true;
  const rowApps = splitAppNames(
    location?.apps ??
      location?.app ??
      location?.appName ??
      location?.AppName ??
      location?.application ??
      location?.Application,
  ).map((app) => app.toLowerCase());
  return rowApps.some((app) => selected.has(app));
};

const calculateMedian = (values) => {
  if (!values?.length) return null;
  const validValues = values.filter((v) => v != null && !isNaN(v));
  if (!validValues.length) return null;
  const sorted = [...validValues].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const calculateAverage = (values) => {
  if (!values?.length) return null;
  const validValues = values
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value));
  if (!validValues.length) return null;
  return validValues.reduce((sum, value) => sum + value, 0) / validValues.length;
};

const calculateCategoryStats = (points, category, metric) => {
  if (!points?.length) return null;
  const grouped = {};
  points.forEach((pt) => {
    const key = String(pt[category] || "Unknown").trim();
    if (!grouped[key]) grouped[key] = { count: 0, values: [] };
    grouped[key].count++;
    const val = parseFloat(pt[metric]);
    if (!isNaN(val) && val != null) grouped[key].values.push(val);
  });

  const stats = Object.entries(grouped)
    .map(([name, { count, values }]) => {
      const sortedValues = [...values].sort((a, b) => a - b);
      const mid = Math.floor(sortedValues.length / 2);
      const medianValue =
        sortedValues.length > 0
          ? sortedValues.length % 2
            ? sortedValues[mid]
            : (sortedValues[mid - 1] + sortedValues[mid]) / 2
          : null;

      return {
        name,
        count,
        percentage: ((count / points.length) * 100).toFixed(1),
        avgValue: values.length
          ? values.reduce((a, b) => a + b, 0) / values.length
          : null,
        medianValue,
        minValue: values.length ? Math.min(...values) : null,
        maxValue: values.length ? Math.max(...values) : null,
      };
    })
    .sort((a, b) => b.count - a.count);

  return { stats, dominant: stats[0], total: points.length };
};

// --- Sub Components ---

// ... (ZoneTooltip and BestNetworkLegend remain unchanged) ...
const ZoneTooltip = React.memo(
  ({ polygon, position, selectedMetric, selectedCategory }) => {
    if (!selectedCategory) return null;
    if (!polygon || !position) return null;

    const {
      name,
      pointCount,
      fillColor,
      area,
      medianValue,
      bestProvider,
      bestProviderValue,
      bestBand,
      bestBandValue,
      bestTechnology,
      bestTechnologyValue,
      categoryStats,
    } = polygon;

    const config = METRIC_CONFIG[normalizeMetric(selectedMetric)] || {
      unit: "",
      higherIsBetter: true,
    };
    const unit = config.unit || "";
    const parsedArea = Number(area);
    const areaLabel =
      Number.isFinite(parsedArea) && parsedArea > 0
        ? parsedArea >= 1_000_000
          ? `${(parsedArea / 1_000_000).toFixed(3)} kmÂ²`
          : `${parsedArea.toFixed(0)} mÂ²`
        : null;

    if (!pointCount || pointCount === 0) {
      return (
        <div
          className="fixed z-[1000] bg-white rounded-lg shadow-xl border border-gray-300 p-4"
          style={{
            left: Math.min(position.x + 15, window.innerWidth - 220),
            top: Math.min(position.y - 10, window.innerHeight - 100),
            pointerEvents: "none",
          }}
        >
          <div className="font-semibold text-gray-800 mb-1">
            {name || "Zone"}
          </div>
          <div className="text-sm text-gray-500">No data available</div>
        </div>
      );
    }

    return (
      <div
        className="fixed z-[1000] bg-white rounded-xl shadow-2xl border-2 overflow-hidden"
        style={{
          left: Math.min(position.x + 15, window.innerWidth - 400),
          top: Math.min(position.y - 10, window.innerHeight - 400),
          pointerEvents: "none",
          borderColor: fillColor || "#3B82F6",
          minWidth: "360px",
          maxWidth: "420px",
        }}
      >
        <div
          className="px-4 py-3"
          style={{ backgroundColor: fillColor || "#3B82F6" }}
        >
          <span className="text-white font-semibold text-sm">
            {name} - {pointCount} samples
          </span>
        </div>

        <div className="p-4 space-y-3">
          {areaLabel && (
            <div className="flex items-center justify-between pb-2 border-b">
              <span className="text-sm font-medium text-gray-600">Area:</span>
              <span className="text-base font-semibold text-gray-900">{areaLabel}</span>
            </div>
          )}

          {selectedCategory === "provider" && bestProvider && (
            <div className="space-y-1">
              <div className="text-xs font-semibold text-gray-500 uppercase">
                Best Provider
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div
                    className="w-3 h-3 rounded"
                    style={{ backgroundColor: getProviderColor(bestProvider) }}
                  />
                  <span className="text-sm font-medium">{bestProvider}</span>
                </div>
                {bestProviderValue !== null && (
                  <span className="text-sm text-gray-600">
                    {bestProviderValue.toFixed(2)} {unit}
                  </span>
                )}
              </div>
            </div>
          )}

          {medianValue !== null && medianValue !== undefined && (
            <div className="flex items-center justify-between pb-2 border-b">
              <span className="text-sm font-medium text-gray-600">
                Median {config.label}:
              </span>
              <span className="text-base font-bold text-gray-900">
                {medianValue.toFixed(2)} {unit}
              </span>
            </div>
          )}

          {selectedCategory === "band" && bestBand && (
            <div className="space-y-1">
              <div className="text-xs font-semibold text-gray-500 uppercase">
                Best Band
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div
                    className="w-3 h-3 rounded"
                    style={{ backgroundColor: getBandColor(bestBand) }}
                  />
                  <span className="text-sm font-medium">Band {bestBand}</span>
                </div>
                {bestBandValue !== null && (
                  <span className="text-sm text-gray-600">
                    {bestBandValue.toFixed(2)} {unit}
                  </span>
                )}
              </div>
            </div>
          )}

          {selectedCategory === "technology" && bestTechnology && (
            <div className="space-y-1">
              <div className="text-xs font-semibold text-gray-500 uppercase">
                Best Technology
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div
                    className="w-3 h-3 rounded"
                    style={{
                      backgroundColor: getTechnologyColor(bestTechnology),
                    }}
                  />
                  <span className="text-sm font-medium">{bestTechnology}</span>
                </div>
                {bestTechnologyValue !== null && (
                  <span className="text-sm text-gray-600">
                    {bestTechnologyValue.toFixed(2)} {unit}
                  </span>
                )}
              </div>
            </div>
          )}

          {categoryStats &&
            selectedCategory &&
            categoryStats[selectedCategory]?.stats && (
              <div className="pt-2 border-t">
                <div className="text-xs font-semibold text-gray-500 uppercase mb-2">
                  All {selectedCategory}s
                </div>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {categoryStats[selectedCategory].stats
                    .slice(0, 5)
                    .map((stat) => (
                      <div
                        key={stat.name}
                        className="flex items-center justify-between text-xs"
                      >
                        <span className="text-gray-600">{stat.name}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-gray-500">
                            {stat.count} pts
                          </span>
                          {stat.medianValue !== null && (
                            <span className="font-medium">
                              {stat.medianValue.toFixed(1)} {unit}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}
        </div>
      </div>
    );
  },
);
ZoneTooltip.displayName = "ZoneTooltip";

const BestNetworkLegend = React.memo(({ stats, providerColors, enabled }) => {
  if (!enabled || !stats || Object.keys(stats).length === 0) return null;
  const sortedProviders = Object.entries(stats).sort(
    (a, b) => b[1].locationsWon - a[1].locationsWon,
  );
  const totalZones = sortedProviders.reduce(
    (sum, [, d]) => sum + d.locationsWon,
    0,
  );

  return (
    <div className="absolute bottom-4 left-4 z-[500] bg-white/95 backdrop-blur-sm rounded-lg shadow-lg p-3 min-w-[220px] max-w-[280px]">
      <div className="font-bold text-sm mb-2 text-gray-800 border-b pb-2 flex items-center gap-2">
        <span>Best Network by Zone</span>
      </div>
      <div className="space-y-1.5">
        {sortedProviders.map(([provider, data]) => (
          <div key={provider} className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div
                className="w-3 h-3 rounded"
                style={{
                  backgroundColor:
                    data.color ||
                    providerColors?.[provider] ||
                    getProviderColor(provider),
                }}
              />
              <span className="text-sm font-medium text-gray-700">
                {provider}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-gray-500">
                {data.locationsWon}/{totalZones}
              </span>
              <span className="text-xs font-bold text-gray-800 min-w-[40px] text-right">
                {data.percentage?.toFixed(0) || 0}%
              </span>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 pt-2 border-t text-[10px] text-gray-400 text-center">
        Based on weighted composite score
      </div>
    </div>
  );
});
BestNetworkLegend.displayName = "BestNetworkLegend";

const HANDOVER_LEGEND_META = {
  technology: { label: "Technology", dotClass: "bg-emerald-500" },
  band: { label: "Band", dotClass: "bg-violet-500" },
  pci: { label: "PCI", dotClass: "bg-blue-500" },
};

const getHandoverPairLabel = (transition = {}) => {
  const from = String(transition.from ?? "Unknown").trim() || "Unknown";
  const to = String(transition.to ?? "Unknown").trim() || "Unknown";
  return `${from} -> ${to}`;
};

const summarizeHandoverPairsForLegend = (transitions = [], limit = 8) => {
  const pairCounts = new Map();

  transitions.forEach((transition) => {
    const pair = getHandoverPairLabel(transition);
    pairCounts.set(pair, (pairCounts.get(pair) || 0) + 1);
  });

  const items = Array.from(pairCounts.entries())
    .map(([pair, count]) => ({ pair, count }))
    .sort((a, b) => b.count - a.count || a.pair.localeCompare(b.pair));

  return {
    items: items.slice(0, limit),
    hiddenCount: Math.max(0, items.length - limit),
    total: transitions.length,
  };
};

const EMPTY_HANDOVER_LEGEND_SELECTION = Object.freeze({
  technology: [],
  band: [],
  pci: [],
});

const filterHandoverTransitionsByPairs = (transitions = [], selectedPairs = []) => {
  if (!Array.isArray(selectedPairs) || selectedPairs.length === 0) return transitions;
  const selectedSet = new Set(selectedPairs);
  return transitions.filter((transition) =>
    selectedSet.has(getHandoverPairLabel(transition)),
  );
};

const isExplicitlyEnabled = (value) => {
  const normalized = String(value ?? "").trim().toLowerCase();
  return value === true || value === 1 || normalized === "true" || normalized === "1";
};

const getHandoverObservationKey = (transition = {}) => {
  const session = String(
    transition?.sessionGroup ?? transition?.session_id ?? transition?.sessionId ?? "",
  ).trim();
  const timestamp = Number(transition?.sequenceTimestamp);
  const timestampKey = Number.isFinite(timestamp)
    ? String(Math.trunc(timestamp))
    : String(transition?.timestamp ?? "").trim();
  const sourcePci = String(transition?.pci ?? transition?.from ?? "").trim();
  const targetPci = String(transition?.nextPci ?? transition?.to ?? "").trim();
  const targetFrequency = String(transition?.toFrequency ?? "").trim();
  return `${session}|${timestampKey}|${sourcePci}|${targetPci}|${targetFrequency}`;
};

const HandoverLegend = React.memo(({
  techEnabled,
  bandEnabled,
  pciEnabled,
  technologyTransitions = [],
  bandTransitions = [],
  pciTransitions = [],
  selectedPairs = EMPTY_HANDOVER_LEGEND_SELECTION,
  onTogglePair,
  onClearTypeSelection,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const sections = useMemo(() => {
    const nextSections = [];
    if (techEnabled && technologyTransitions.length > 0) {
      nextSections.push({
        type: "technology",
        ...summarizeHandoverPairsForLegend(technologyTransitions),
      });
    }
    if (bandEnabled && bandTransitions.length > 0) {
      nextSections.push({
        type: "band",
        ...summarizeHandoverPairsForLegend(bandTransitions),
      });
    }
    if (pciEnabled && pciTransitions.length > 0) {
      nextSections.push({
        type: "pci",
        ...summarizeHandoverPairsForLegend(pciTransitions),
      });
    }
    return nextSections;
  }, [
    bandEnabled,
    bandTransitions,
    pciEnabled,
    pciTransitions,
    techEnabled,
    technologyTransitions,
  ]);

  const totalHandovers = useMemo(
    () => sections.reduce((sum, section) => sum + section.total, 0),
    [sections],
  );

  if (sections.length === 0) return null;

  return (
    <div className="absolute bottom-4 left-4 z-[25] w-[min(340px,calc(100vw-32px))] rounded-lg border border-slate-700/70 bg-slate-950/92 shadow-xl backdrop-blur">
      <button
        type="button"
        onClick={() => setCollapsed((current) => !current)}
        className="flex w-full items-center justify-between gap-3 rounded-t-lg px-3 py-2.5 text-left transition hover:bg-white/5"
      >
        <div className="min-w-0">
          <div className="text-xs font-bold uppercase tracking-wide text-white">Handover Legend</div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {totalHandovers} events by from-to case &middot; click rows to filter
          </div>
        </div>
        <span className="shrink-0 rounded bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-200">
          {collapsed ? "Show" : "Hide"}
        </span>
      </button>

      {!collapsed && (
        <div className="max-h-[360px] overflow-y-auto border-t border-slate-800 px-3 py-3">
          <div className="space-y-4">
            {sections.map((section) => {
              const meta = HANDOVER_LEGEND_META[section.type] || HANDOVER_LEGEND_META.technology;
              const sectionSelectedPairs = Array.isArray(selectedPairs?.[section.type])
                ? selectedPairs[section.type]
                : [];
              const hasSelection = sectionSelectedPairs.length > 0;
              return (
                <section key={section.type} className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${meta.dotClass}`} />
                      <span className="truncate text-xs font-semibold text-slate-100">{meta.label}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {hasSelection && (
                        <button
                          type="button"
                          onClick={() => onClearTypeSelection?.(section.type)}
                          className="rounded bg-blue-600/30 px-2 py-0.5 text-[11px] font-semibold text-blue-100 transition hover:bg-blue-600/50"
                          title="Show all handovers of this type"
                        >
                          Show all
                        </button>
                      )}
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-300">
                        {section.total}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {section.items.map((item) => {
                      const isSelected = sectionSelectedPairs.includes(item.pair);
                      return (
                        <button
                          type="button"
                          key={`${section.type}-${item.pair}`}
                          onClick={() => onTogglePair?.(section.type, item.pair)}
                          aria-pressed={isSelected}
                          className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition ${
                            isSelected
                              ? "bg-blue-600/30 ring-1 ring-blue-400/70"
                              : hasSelection
                                ? "bg-slate-900/80 opacity-55 hover:bg-slate-800 hover:opacity-100"
                                : "bg-slate-900/80 hover:bg-slate-800"
                          }`}
                          title={`${item.pair}: ${item.count}${isSelected ? " (click to hide)" : " (click to show only selected)"}`}
                        >
                          <span
                            className={`min-w-0 truncate text-[11px] font-medium ${
                              isSelected ? "text-white" : "text-slate-200"
                            }`}
                          >
                            {item.pair}
                          </span>
                          <span className="shrink-0 rounded bg-blue-500/15 px-2 py-0.5 text-[11px] font-bold text-blue-100">
                            {item.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {section.hiddenCount > 0 && (
                    <div className="text-[11px] text-slate-500">
                      +{section.hiddenCount} more cases
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});
HandoverLegend.displayName = "HandoverLegend";

// --- Main Component ---

const UnifiedMapView = () => {
  // L3DEBUG-START
  const l3MapViewRenderCountRef = useRef(0);
  if (DEBUG_L3) {
    l3MapViewRenderCountRef.current += 1;
    console.debug("[L3DEBUG] MapView render", l3MapViewRenderCountRef.current);
  }
  // L3DEBUG-END
  // ... (State hooks remain exactly the same) ...
  const [searchParams, setSearchParams] = useSearchParams();
  const projectId = useMemo(() => {
    const param = searchParams.get("project_id") ?? searchParams.get("project");
    return param ? Number(param) : null;
  }, [searchParams]);
  const hasOpenProject = Number.isSafeInteger(projectId) && projectId > 0;
  const navigate = useNavigate();
  const location = useLocation();

  const [isSideOpen, setIsSideOpen] = useState(false);
  const [shouldRenderSidebar, setShouldRenderSidebar] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [viewMode, setViewMode] = useState("map");
  const mapSnapshotContainerRef = useRef(null);
  const [analyticsActiveTab, setAnalyticsActiveTab] = useState("overview");
  const [showInsights, setShowInsights] = useState(false);
  const [showHotspots, setShowHotspots] = useState(false);
  const [hotspots, setHotspots] = useState([]);
  const [hotspotsLoading, setHotspotsLoading] = useState(false);
  const [hotspotsError, setHotspotsError] = useState("");
  const [hotspotPicking, setHotspotPicking] = useState(null);
  const [hotspotDraft, setHotspotDraft] = useState(null);
  const [hotspotSaving, setHotspotSaving] = useState(false);
  const [insights, setInsights] = useState([]);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [selectedInsightId, setSelectedInsightId] = useState(null);
  const [selectedMetric, setSelectedMetricState] = useState("rsrp");
  const [viewport, setViewport] = useState(null);
  const [mapZoom, setMapZoom] = useState(DEFAULT_MAP_ZOOM);
  const [mapCenterFallback, setMapCenterFallback] = useState(DEFAULT_CENTER);
  const [isZoomLocked, setIsZoomLocked] = useState(readInitialMapZoomLock);
  const [colorBy, setColorByState] = useState(null);
  const colorByRef = useRef(colorBy);
  colorByRef.current = colorBy;
  // L3DEBUG-START
  const l3SetterDebugRef = useRef({});
  const logL3SetterCallRef = useRef(null);
  logL3SetterCallRef.current = (name, oldValue, newValue) => {
    if (!DEBUG_L3) return;
    const now = Date.now();
    const state = l3SetterDebugRef.current[name] || {
      timestamps: [],
      traced: false,
    };
    if (state.traced) return;
    state.timestamps = state.timestamps.filter((timestamp) => now - timestamp < 1000);
    state.timestamps.push(now);
    l3SetterDebugRef.current[name] = state;
    console.debug("[L3DEBUG]", name, { oldValue, newValue });
    if (state.timestamps.length > 10) {
      state.traced = true;
      console.trace("[L3DEBUG] setter exceeded 10 calls in 1 second:", name);
    }
  };
  // L3DEBUG-END

  const selectedMetricRef = useRef(selectedMetric);
  selectedMetricRef.current = selectedMetric;
  const setSelectedMetric = useCallback((nextMetric) => {
    const oldMetric = selectedMetricRef.current;
    const resolvedMetric =
      typeof nextMetric === "function" ? nextMetric(oldMetric) : nextMetric;
    const nextValue =
      colorByRef.current === "mac_detail"
        ? String(resolvedMetric ?? "")
        : normalizeMetric(resolvedMetric);
    selectedMetricRef.current = nextValue;
    // L3DEBUG-START
    logL3SetterCallRef.current?.("setMetric", oldMetric, nextValue);
    // L3DEBUG-END
    setSelectedMetricState(nextValue);
  }, []);
  const setColorBy = useCallback((nextColorBy) => {
    const oldValue = colorByRef.current;
    const nextValue =
      typeof nextColorBy === "function" ? nextColorBy(oldValue) : nextColorBy;
    colorByRef.current = nextValue;
    // L3DEBUG-START
    logL3SetterCallRef.current?.("setColorBy", oldValue, nextValue);
    // L3DEBUG-END
    setColorByState(nextValue);
  }, []);
  const [highlightedLogs, setHighlightedLogs] = useState(null);

  const [enableDataToggle, setEnableDataToggle] = useState(true);
  const [dataToggle, setDataToggle] = useState("sample");
  const isSampleMode = enableDataToggle && dataToggle === "sample";
  const [enableSiteToggle, setEnableSiteToggle] = useState(false);
  const [siteToggle, setSiteToggle] = useState("Cell");
  const [sitePredictionVersion, setSitePredictionVersion] = useState("original");
  const [sitePredictionScenarioId, setSitePredictionScenarioId] = useState(null);
  const [sitePredictionScenarioOptions, setSitePredictionScenarioOptions] = useState([]);
  const [siteScenarioListRevision, setSiteScenarioListRevision] = useState(0);
  const [coverageScenario, setCoverageScenario] = useState(null);
  const selectCoverageScenario = useCallback((gridScenarioId, siteScenarioId = gridScenarioId) => {
    if (!Number.isSafeInteger(gridScenarioId) || gridScenarioId <= 0) return;
    setCoverageScenario({ projectId, gridScenarioId, siteScenarioId });
  }, [projectId]);
  const projectCoverageScenario = coverageScenario?.projectId === projectId ? coverageScenario : null;
  const [modeMethod, setModeMethod] = useState("Operator");
  const [siteLabelField, setSiteLabelField] = useState("none");
  const [showSiteMarkers, setShowSiteMarkers] = useState(true);
  const [showSiteSectors, setShowSiteSectors] = useState(true);
  const [showNeighbors, setShowNeighbors] = useState(false);
  const [showSubSession, setShowSubSession] = useState(false);
  const [subSessionTypeFilter, setSubSessionTypeFilter] = useState("all");
  const [selectedSubSessionTarget, setSelectedSubSessionTarget] = useState(null);
  const [selectedSubSessionTargets, setSelectedSubSessionTargets] = useState([]);

  const [showPolygons, setShowPolygons] = useState(false);
  const [showClutterTiles, setShowClutterTiles] = useState(false);
  // While the project's creation-time setup is still running in the backend, clutter and
  // building data are incomplete: the switches are locked until that part is finished.
  const { user: setupStatusUser } = useAuth();
  const [pdfSiteNames, setPdfSiteNames] = useState(null);
  const [pdfSiteRevision, setPdfSiteRevision] = useState(0);
  const reportCountry = getUserCountryCode(setupStatusUser);
  const reportRegion = getUserProjectRegion(setupStatusUser);
  const canCheckPdfSiteNames = hasOpenProject && hasFeatureAccess(setupStatusUser, FEATURE_KEYS.REPORT_GENERATION, false);
  const pdfSiteRequestKey = `${setupStatusUser?.id}:${reportCountry}:${projectId}:${pdfSiteRevision}`;
  const pdfSiteNamesAvailable = canCheckPdfSiteNames
    ? pdfSiteNames?.key === pdfSiteRequestKey ? pdfSiteNames.available : null
    : false;

  useEffect(() => {
    if (!canCheckPdfSiteNames) return;
    const controller = new AbortController();
    const setAvailability = (available) => {
      if (!controller.signal.aborted) setPdfSiteNames({ key: pdfSiteRequestKey, available });
    };
    reportApi.getSiteNameAvailability({
      project_id: projectId,
      ...(reportCountry ? { country_code: reportCountry } : {}),
      ...(reportRegion ? { region: reportRegion } : {}),
    }, controller.signal).then((result) => setAvailability(result?.has_site_names === true))
      .catch(() => setAvailability(false));
    return () => controller.abort();
  }, [canCheckPdfSiteNames, pdfSiteRequestKey, projectId, reportCountry, reportRegion]);

  const projectSetup = useProjectSetupStatus(hasOpenProject ? projectId : null, getUserProjectRegion(setupStatusUser));
  const clutterSetupLocked = projectSetup.running && !projectSetup.clutterReady;
  const buildingsSetupLocked = projectSetup.running && (!projectSetup.buildingsReady || !projectSetup.clutterReady);
  const clutterTilesEnabled =
    CLUTTER_TILES_FEATURE_AVAILABLE && hasOpenProject && showClutterTiles && !clutterSetupLocked;
  const [sourceGeometryLayers, setSourceGeometryLayers] = useState({
    buildings: false,
    roads: false,
    highways: false,
    railways: false,
    water: false,
  });
  const sourceGeometryEnabled = useMemo(
    () => Object.values(sourceGeometryLayers).some(Boolean),
    [sourceGeometryLayers],
  );
  useEffect(() => {
    setSourceGeometryLayers({
      buildings: clutterTilesEnabled,
      roads: clutterTilesEnabled,
      highways: clutterTilesEnabled,
      railways: clutterTilesEnabled,
      water: clutterTilesEnabled,
    });
  }, [clutterTilesEnabled]);
  const [polygonSource, setPolygonSource] = useState("map");
  const [projectPolygonEditEnabled, setProjectPolygonEditEnabled] =
    useState(false);
  const [editedProjectPolygons, setEditedProjectPolygons] = useState({});
  const [isSavingEditedProjectPolygons, setIsSavingEditedProjectPolygons] =
    useState(false);
  const polygonOpacity = 1;
  const [onlyInsidePolygons] = useState(true);
  const [areaEnabled, setAreaEnabled] = useState(false);
  const [ltePredictionUseBuildings, setLtePredictionUseBuildings] = useState(true);
  const [buildingBorderEnabled, setBuildingBorderEnabled] = useState(false);
  const [coverageViolationThreshold, setCoverageViolationThreshold] =
    useState(null);
  const siteSizeHydratedRef = useRef(false);
  const lastPersistedSiteSizeRef = useRef(1);
  const siteSizeSaveTimeoutRef = useRef(null);
  const gridViewDefaultAppliedForProjectRef = useRef(null);

  const [hoveredPolygon, setHoveredPolygon] = useState(null);
  const [hoverPosition, setHoverPosition] = useState(null);
  const [dominanceThreshold, setDominanceThreshold] = useState(null);
  const [hoveredCellId, setHoveredCellId] = useState(null);
  const [hoveredLog, setHoveredLog] = useState(null);
  const [selectedSites, setSelectedSites] = useState([]);
  const [sectorPredictionGridPoints, setSectorPredictionGridPoints] = useState([]);
  const [sectorGridSettings, setSectorGridSettings] = useState({});
  const handleSectorGridSettingChange = useCallback((renderKey, patch) => {
    if (!renderKey) return;
    const nextPatch = { ...(patch || {}) };
    delete nextPatch.aggregationMethod;
    setSectorGridSettings((prev) => ({
      ...prev,
      [renderKey]: { ...prev[renderKey], ...nextPatch },
    }));
  }, []);
  const excludedGridSectorKeys = useMemo(() => {
    const keys = Object.entries(sectorGridSettings)
      .filter(([, setting]) => setting?.includeInGrid === false)
      .map(([key]) => key);
    return keys.length > 0 ? new Set(keys) : null;
  }, [sectorGridSettings]);
  const sectorGridAggregationOverrides = null;
  const loadedSectorGridOptions = useMemo(() => {
    const byKey = new Map();
    (Array.isArray(sectorPredictionGridPoints) ? sectorPredictionGridPoints : []).forEach(
      (point) => {
        const key = point?.sectorKey;
        if (!key) return;
        if (!byKey.has(key)) {
          byKey.set(key, {
            renderKey: key,
            siteId: point?.siteId || "",
            sector: point?.sector || "",
            pointCount: 0,
          });
        }
        byKey.get(key).pointCount += 1;
      },
    );
    return Array.from(byKey.values()).sort((a, b) =>
      `${a.siteId} ${a.sector}`.localeCompare(`${b.siteId} ${b.sector}`),
    );
  }, [sectorPredictionGridPoints]);
  const [ui, setUi] = useState({
    basemapStyle: "roadmap",
    drawEnabled: false,
    shapeMode: "polygon",
    drawPixelateRect: false,
    drawCellSizeMeters: 100,
    drawLogPolygonOffsetMeters: 50,
    drawClearSignal: 0,
    colorizeCells: true,
    overlapDrawOrder: "original",
  });

  const [drawnPoints, setDrawnPoints] = useState(null);
  const [drawnShapeAnalytics, setDrawnShapeAnalytics] = useState([]);
  const [drawingDeleteRequest, setDrawingDeleteRequest] = useState(null);
  const drawingDeleteSequenceRef = useRef(0);
  const terrainHoverControllerRef = useRef({});
  const [activeDrawingPreview, setActiveDrawingPreview] = useState([]);
  const [generatedMapLogs, setGeneratedMapLogs] = useState([]);
  const [newProjectPolygonName, setNewProjectPolygonName] = useState("");
  const [isSavingProjectPolygon, setIsSavingProjectPolygon] = useState(false);
  const [legendFilter, setLegendFilter] = useState(null);
  const [siteLegendFilter, setSiteLegendFilter] = useState(null);
  const [siteColorOverrides, setSiteColorOverrides] = useState({});
  const [opacity, setOpacity] = useState(0.8);
  const [logRadius, setLogRadius] = useState(10);
  const [neighborSquareSize, setNeighborSquareSize] = useState(12);
  const [triangleScaleMultiplier, setTriangleScaleMultiplier] = useState(1);
  const [defaultSiteBeamwidth, setDefaultSiteBeamwidth] = useState(30);
  const [showSessionNeighbors, setShowSessionNeighborsState] = useState(false);
  const showSessionNeighborsRef = useRef(showSessionNeighbors);
  showSessionNeighborsRef.current = showSessionNeighbors;
  const setShowSessionNeighbors = useCallback((nextVisibility) => {
    const oldValue = showSessionNeighborsRef.current;
    const nextValue =
      typeof nextVisibility === "function"
        ? nextVisibility(oldValue)
        : nextVisibility;
    showSessionNeighborsRef.current = nextValue;
    // L3DEBUG-START
    logL3SetterCallRef.current?.("setShowSessionNeighbors", oldValue, nextValue);
    // L3DEBUG-END
    setShowSessionNeighborsState(nextValue);
  }, []);
  const siteLegendColorMode = useMemo(() => {
    const labelField = String(siteLabelField || "").trim().toLowerCase();
    if (["pci", "band", "technology"].includes(labelField)) return labelField;
    return modeMethod;
  }, [siteLabelField, modeMethod]);
  const autoShowSessionNeighbors = useMemo(() => {
    const value =
      searchParams.get("showSecondary") ||
      searchParams.get("showSessionNeighbors") ||
      searchParams.get("secondary");
    return ["1", "true", "yes"].includes(String(value || "").toLowerCase());
  }, [searchParams]);
  const buildingsVisible = showPolygons && polygonSource === "save";

  const [bestNetworkEnabled, setBestNetworkEnabled] = useState(false);
  const [bestNetworkWeights, setBestNetworkWeights] = useState(DEFAULT_WEIGHTS);
  const [bestNetworkOptions, setBestNetworkOptions] = useState({
    gridSize: 0.0005,
    minSamples: 3,
    minMetrics: 2,
    removeOutliersEnabled: true,
    calculationMethod: "median",
    percentileValue: 50,
    outlierMultiplier: 1.5,
  });

  const [coverageHoleFilters, setCoverageHoleFilters] = useState(
    DEFAULT_COVERAGE_FILTERS,
  );
  const [includePredictionInCoverageHoles, setIncludePredictionInCoverageHoles] = useState(false);
  const [dataFilters, setDataFilters] = useState(DEFAULT_DATA_FILTERS);
  const [siteFilters, setSiteFilters] = useState(DEFAULT_SITE_FILTERS);
  const [enableGrid, setEnableGrid] = useState(false);
  const [gridSizeMeters, setGridSizeMeters] = useState(25);
  const [logGridSaving, setLogGridSaving] = useState(false);
  const [gridCellStats, setGridCellStatsState] = useState({ total: 0, populated: 0 });
  const setGridCellStats = useCallback((nextStats) => {
    // L3DEBUG-START
    traceL3Event("MapView setGridCellStats callback", {
      total: nextStats?.total,
      populated: nextStats?.populated,
    });
    // L3DEBUG-END
    setGridCellStatsState((previous) =>
      previous?.total === nextStats?.total &&
      previous?.populated === nextStats?.populated
        ? previous
        : nextStats,
    );
  }, []);
  const [renderedGridLegendLogs, setRenderedGridLegendLogsState] = useState(EMPTY_LIST);
  const setRenderedGridLegendLogs = useCallback((nextLogs) => {
    // L3DEBUG-START
    traceL3Event("MapView setRenderedGridLegendLogs callback", {
      length: Array.isArray(nextLogs) ? nextLogs.length : null,
      firstId: Array.isArray(nextLogs) ? nextLogs[0]?.id : undefined,
    });
    // L3DEBUG-END
    setRenderedGridLegendLogsState((previous) => {
      if (!Array.isArray(previous) || !Array.isArray(nextLogs)) {
        return previous === nextLogs ? previous : nextLogs;
      }
      if (previous.length !== nextLogs.length) return nextLogs;
      const isSame = previous.every((row, index) =>
        row?.id === nextLogs[index]?.id &&
        row?.grid_metric_key === nextLogs[index]?.grid_metric_key &&
        (row?.metric_value ?? row?.value) ===
          (nextLogs[index]?.metric_value ?? nextLogs[index]?.value) &&
        row?.grid_category_key === nextLogs[index]?.grid_category_key &&
        row?.grid_category_value === nextLogs[index]?.grid_category_value &&
        row?.sample_count === nextLogs[index]?.sample_count,
      );
      return isSame ? previous : nextLogs;
    });
  }, []);
  const [lteGridEnabled, setLteGridEnabled] = useState(false);
  const [lteGridSizeMeters, setLteGridSizeMeters] = useState(50);
  const [lteGridAggregationMethod, setLteGridAggregationMethod] =
    useState("max");
  const normalizedLteGridAggregationMethod = useMemo(() => {
    const normalized = String(lteGridAggregationMethod || "max").trim().toLowerCase();
    return normalized === "median" || normalized === "min" || normalized === "max"
      ? normalized
      : "max";
  }, [lteGridAggregationMethod]);
  const handleLteGridAggregationMethodChange = useCallback((nextMethod) => {
    const normalizedMethod = String(nextMethod || "mean").trim().toLowerCase();
    setLteGridAggregationMethod(
      normalizedMethod === "avg"
        ? "mean"
        : normalizedMethod === "median" || normalizedMethod === "min" || normalizedMethod === "max"
          ? normalizedMethod
          : "mean",
    );

    // A selection in the sidebar is the global grid aggregate. Remove only
    // per-sector aggregate overrides so every included sector responds to it;
    // keep each sector's include/exclude choice intact.
    setSectorGridSettings((previousSettings) => {
      let changed = false;
      const nextSettings = {};

      Object.entries(previousSettings || {}).forEach(([sectorKey, setting]) => {
        if (!setting?.aggregationMethod) {
          nextSettings[sectorKey] = setting;
          return;
        }

        changed = true;
        const nextSetting = { ...setting };
        delete nextSetting.aggregationMethod;
        if (nextSetting.includeInGrid === false) {
          nextSettings[sectorKey] = nextSetting;
        }
      });

      return changed ? nextSettings : previousSettings;
    });
  }, []);
  const [storedGridOpacity, setStoredGridOpacity] = useState(0.55);
  const [storedGridMetricMode, setStoredGridMetricMode] = useState("max");
  const [storedGridVersion, setStoredGridVersion] = useState("original");
  const [storedGridScenarioId, setStoredGridScenarioId] = useState(null);
  const [storedGridScenarioOptions, setStoredGridScenarioOptions] = useState([]);
  const [storedGridTechnology, setStoredGridTechnology] = useState("ALL");
  // Bumped when a prediction finishes, so the scenario list is reloaded and
  // the result produced by that run is selected without refreshing the project.
  const [storedGridScenarioRefreshKey, setStoredGridScenarioRefreshKey] = useState(0);
  // Public scenario numbers are reusable 1..6 slots, not chronological IDs.
  // Keep the exact completed-run ID across the asynchronous scenario refresh;
  // selecting Math.max(options) can switch the map to an older run.
  const preferredStoredGridScenarioRef = useRef(null);
  const handleUnifiedTechnologyChange = useCallback((nextTechnology) => {
    const values = Array.isArray(nextTechnology)
      ? nextTechnology
      : String(nextTechnology || "ALL").split(",");
    const technologies = [...new Set(values
      .map((value) => String(value).trim().toUpperCase())
      .filter((value) => value && value !== "ALL"))].sort();
    const families = [...new Set(technologies.map(getTechnologyFamily))].sort();
    const technology = families.length ? families.join(",") : "ALL";
    setStoredGridTechnology(technology);
    setDataFilters((prev) => ({ ...prev, technologies }));
    setSiteFilters((prev) => ({ ...prev, technologies: families }));
  }, []);
  const [deltaGridScope, setDeltaGridScope] = useState("selected");
  const [deltaGridApiState, setDeltaGridApiState] = useState({
    computing: false,
    fetching: false,
    gridVisible: false,
    firstFetchDone: false,
    requestedGridSize: null,
    gridSizeMeters: null,
    lastStatus: "idle",
    lastMessage: "",
    lastError: "",
    gridsCount: 0,
    grids: [],
    lastUpdatedAt: null,
  });
  const storedGridAnalyticsCacheRef = useRef(new Map());
  const storedGridAnalyticsAbortRef = useRef(null);
  const storedGridAnalyticsRequestRef = useRef(0);
  useEffect(() => () => {
    storedGridAnalyticsAbortRef.current?.abort();
  }, []);
  const [mlGridEnabled, setMlGridEnabled] = useState(false);
  const [mlGridSize, setMlGridSize] = useState(50);
  const [mlGridAggregation, setMlGridAggregation] = useState("mean");
  const [durationTime, setDurationTime] = useState([]);
  const [techHandOver, setTechHandOver] = useState(false);
  const [bandHandover, setBandHandover] = useState(false);
  const [pciHandover, setPciHandover] = useState(false);
  const [showNumCells, setShowNumCells] = useState(false);
  const [showMetricLabels, setShowMetricLabels] = useState(false);
  const [indoor, setIndoor] = useState([]);
  const [outdoor, setOutdoor] = useState([]);
  const [distance, setDistance] = useState(null);
  const [pciDistData, setPciDistData] = useState(null);
  const [pciThreshold, setPciThreshold] = useState(0);
  const [dominanceData, setDominanceData] = useState([]);

  const setUnifiedSitePredictionVersion = useCallback((nextVersion) => {
    const normalizedVersion = String(nextVersion || "original").trim().toLowerCase();
    const resolvedVersion =
      normalizedVersion === "updated" || normalizedVersion === "optimized" || normalizedVersion === "optimised"
        ? "updated"
        : normalizedVersion === "delta"
          ? "delta"
          : "original";
    setSitePredictionVersion(resolvedVersion);
    setStoredGridVersion(resolvedVersion);
  }, []);

  const clearStoredGridOverlay = useCallback((showToast = false) => {
    setDeltaGridApiState((prev) => {
      if (
        !prev?.gridVisible &&
        (!Array.isArray(prev?.grids) || prev.grids.length === 0) &&
        Number(prev?.gridsCount || 0) === 0
      ) {
        return prev;
      }
      return {
        ...prev,
        gridVisible: false,
        lastStatus: "idle",
        lastMessage: "",
        lastError: "",
        grids: [],
        gridsCount: 0,
        lastUpdatedAt: new Date().toISOString(),
      };
    });
    if (showToast) toast.info("Stored grid hidden.");
  }, []);

  const clearSectorWiseGridData = useCallback(() => {
    setSectorPredictionGridPoints([]);
    setSectorGridSettings({});
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("map:clearSectorPredictionGridData"));
    }
  }, []);

  const handleSectorPredictionPointsChange = useCallback((points = []) => {
    const nextPoints = Array.isArray(points) ? points : [];
    if (nextPoints.length > 0) {
      clearStoredGridOverlay(false);
    }
    setSectorPredictionGridPoints(nextPoints);
  }, [clearStoredGridOverlay]);

  useEffect(() => {
    if (isSideOpen) {
      setShouldRenderSidebar(true);
    }
  }, [isSideOpen]);

  

  useEffect(() => {
    if (!enableSiteToggle) {
      setSelectedSites([]);
      setSiteLegendFilter(null);
      setSiteFilters((prev) => ({
        ...DEFAULT_SITE_FILTERS,
        technologies: prev.technologies,
      }));
    }
  }, [enableSiteToggle]);

  useEffect(() => {
    if (!enableDataToggle) {
      setShowSessionNeighbors(false);
    }
  }, [enableDataToggle]);

  useEffect(() => {
    if (!showSubSession) {
      setSelectedSubSessionTarget(null);
    }
  }, [showSubSession]);

  const handleSitePredictionScenarioSaved = useCallback((scenario) => {
    const scenarioId = Number(scenario);
    if (!Number.isFinite(scenarioId) || scenarioId <= 0) return;

    setUnifiedSitePredictionVersion("updated");
    setSitePredictionScenarioId(scenarioId);
    selectCoverageScenario(scenarioId);
    setSitePredictionScenarioOptions((prev) => {
      const current = Array.isArray(prev) ? prev : [];
      const exists = current.some((item) => Number(item?.scenario_id) === scenarioId);
      const next = exists
        ? current.map((item) =>
            Number(item?.scenario_id) === scenarioId
              ? {
                  ...item,
                  scenario_id: scenarioId,
                  scenario_name: item?.scenario_name || `Scenario ${scenarioId}`,
                  status: item?.status || "updated",
                }
              : item,
          )
        : [
            ...current,
            {
              scenario_id: scenarioId,
              scenario_name: `Scenario ${scenarioId}`,
              status: "updated",
            },
          ];

      return next.sort((a, b) => Number(a?.scenario_id) - Number(b?.scenario_id));
    });
  }, [selectCoverageScenario, setUnifiedSitePredictionVersion]);

  useEffect(() => {
    const numericProjectId = Number(projectId);
    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
      setSiteColorOverrides((prev) => mergeOperatorColorOverrides(prev, []));
      return undefined;
    }

    let cancelled = false;

    const loadSiteClusterColors = async () => {
      try {
        const response = await sitePredictionApi.getClusterColors({
          projectId: numericProjectId,
        });
        if (cancelled) return;
        const rows = Array.isArray(response?.data?.Data)
          ? response.data.Data
          : Array.isArray(response?.data)
            ? response.data
            : Array.isArray(response?.Data)
              ? response.Data
              : [];
        setSiteColorOverrides((prev) => mergeOperatorColorOverrides(prev, rows));
      } catch (error) {
        if (!cancelled) {
          console.warn("[UnifiedMapView] Failed to load site prediction cluster colors", error);
        }
      }
    };

    loadSiteClusterColors();

    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const handleSiteLegendColorChange = useCallback((item, color) => {
    const mode = String(item?.mode || "").trim().toLowerCase();
    const rawValue = String(item?.value ?? item?.label ?? "").trim();
    const value = rawValue.toLowerCase();
    const nextColor = String(color || "").trim();
    if (!mode || !value || !SITE_CLUSTER_COLOR_PATTERN.test(nextColor)) return;

    const overrideKey = normalizeSiteLegendOverrideKey(mode, value);
    setSiteColorOverrides((prev) => ({
      ...prev,
      [overrideKey]: nextColor,
    }));

    if (mode !== "operator") return;

    const numericProjectId = Number(projectId);
    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) return;

    sitePredictionApi
      .saveClusterColor({
        projectId: numericProjectId,
        cluster: rawValue,
        colorCode: nextColor,
      })
      .catch((error) => {
        console.error("[UnifiedMapView] Failed to save site prediction cluster color", error);
        toast.error("Failed to save site color");
      });
  }, [projectId]);

  useEffect(() => {
    if (colorBy === "mac_detail") return;
    setSelectedMetric((currentMetric) => {
      if (!isSampleMode) {
        if (
          currentMetric === "dominance" ||
          currentMetric === "coverage_violation"
        ) {
          return "rsrp";
        }
        return currentMetric;
      }

      if (dominanceThreshold !== null) {
        return "dominance";
      } else if (coverageViolationThreshold !== null) {
        return "coverage_violation";
      } else if (
        currentMetric === "dominance" ||
        currentMetric === "coverage_violation"
      ) {
        return "rsrp";
      }
      return currentMetric;
    });
  }, [
    isSampleMode,
    dominanceThreshold,
    coverageViolationThreshold,
    colorBy,
  ]);

  const [dominanceSettings, setDominanceSettings] = useState({
    enabled: false,
    threshold: 6,
    showOverlap: false,
    showCoverageViolation: false,
  });

  const mapRef = useRef(null);
  const hotspotMapClickRef = useRef(null);
  const hotspotPickingRef = useRef(null);
  const hotspotPolygonCheckerRef = useRef(null);
  const hotspotPolygonLoadingRef = useRef(false);
  const viewportRef = useRef(null);
  const zoomLockEnabledRef = useRef(false);
  const [mapFitRequestId, setMapFitRequestId] = useState(0);
  const lockedZoomRef = useRef(null);
  const pciDistributionRequestRef = useRef(0);
  const dominanceRequestRef = useRef(0);
  const hoverRafRef = useRef(null);
  const pendingHoverLogRef = useRef(null);
  const lastHoverIdentityRef = useRef(null);

  useEffect(() => {
    return () => {
      if (hoverRafRef.current != null && typeof window !== "undefined") {
        window.cancelAnimationFrame(hoverRafRef.current);
      }
      hoverRafRef.current = null;
      pendingHoverLogRef.current = null;
      lastHoverIdentityRef.current = null;
    };
  }, []);

  useEffect(() => {
    zoomLockEnabledRef.current = Boolean(isZoomLocked);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(MAP_ZOOM_LOCK_STORAGE_KEY, isZoomLocked ? "1" : "0");
      window.dispatchEvent(
        new CustomEvent(MAP_ZOOM_LOCK_EVENT, {
          detail: { locked: Boolean(isZoomLocked) },
        }),
      );
    }
    if (!isZoomLocked) {
      lockedZoomRef.current = null;
      return;
    }

    const currentZoom = mapRef.current?.getZoom?.();
    const lockZoom = Number.isFinite(currentZoom) ? currentZoom : mapZoom;
    lockedZoomRef.current = lockZoom;
    if (Number.isFinite(lockZoom)) {
      setMapZoom((prev) => (prev === lockZoom ? prev : lockZoom));
    }
  }, [isZoomLocked, mapZoom]);

  useEffect(() => {
    const handleMapZoomLockChange = (event) => {
      if (!event?.detail || typeof event.detail.locked !== "boolean") return;
      setIsZoomLocked(event.detail.locked);
    };

    window.addEventListener(MAP_ZOOM_LOCK_EVENT, handleMapZoomLockChange);
    return () => {
      window.removeEventListener(MAP_ZOOM_LOCK_EVENT, handleMapZoomLockChange);
    };
  }, []);

  // Fires whenever the map component is about to frame a (possibly brand
  // new) dataset via fitBounds/setCenter+setZoom. A zoom lock armed for the
  // previous dataset must not fight that: Google resets the zoom to fit the
  // new data, the zoom_changed listener below reverts it back to the stale
  // locked value, and the new log ends up framed at the wrong zoom instead
  // of fitted to its own extent. Clearing the lock here lets the new fit win;
  // the user can re-enable "Map Lock" once the new data is framed.
  const handleMapAutoFit = useCallback(() => {
    logMapPlot("handleMapAutoFit called", {
      zoomLockWasEnabled: zoomLockEnabledRef.current,
      lockedZoom: lockedZoomRef.current,
    });
    if (!zoomLockEnabledRef.current) return;
    zoomLockEnabledRef.current = false;
    lockedZoomRef.current = null;
    setIsZoomLocked(false);
    logMapPlot("handleMapAutoFit: cleared stale zoom lock so the new fit can win");
  }, []);

  // --- Add Site Mode ---
  const [addSiteMode, setAddSiteMode] = useState(false);
  const [pickedLatLng, setPickedLatLng] = useState(null);
  const [showAddSiteDialog, setShowAddSiteDialog] = useState(false);
  const addSiteModeRef = useRef(false);

  // --- Handling Passed State from MultiView ---
  const passedState = location.state;
  const passedLocations = passedState?.locations;
  const passedNeighbors = passedState?.neighborData;
  const passedProject = passedState?.project;
  const hasPassedLocations =
    Array.isArray(passedLocations) && passedLocations.length > 0;
  const hasPassedNeighbors =
    Array.isArray(passedNeighbors) && passedNeighbors.length > 0;

  const [project, setProject] = useState(passedProject || null);
  const projectL3Flag = project?.l3 ?? project?.L3;
  const routeL3Flag = String(searchParams.get("enableL3") ?? "").trim().toLowerCase();
  const hasRouteL3Flag = ["0", "1", "true", "false"].includes(routeL3Flag);
  const l3Enabled = hasRouteL3Flag
    ? isExplicitlyEnabled(routeL3Flag)
    : projectL3Flag == null || isExplicitlyEnabled(projectL3Flag);

  const projectPredictionGridSizeMeters = useMemo(() => {
    const raw =
      project?.grid_size ??
      project?.gridSize ??
      project?.GridSize ??
      passedProject?.grid_size ??
      passedProject?.gridSize ??
      passedProject?.GridSize;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return Math.max(5, Math.round(parsed));
  }, [project, passedProject]);

  const projectLogGridSizeMeters = useMemo(() => {
    const raw =
      project?.log_grid ??
      project?.logGrid ??
      project?.LogGrid ??
      project?.LogGridSize ??
      passedProject?.log_grid ??
      passedProject?.logGrid ??
      passedProject?.LogGrid ??
      passedProject?.LogGridSize;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return Math.max(5, Math.round(parsed));
  }, [project, passedProject]);

  useEffect(() => {
    setSiteLegendFilter(null);
  }, [modeMethod, siteLabelField, sitePredictionVersion, siteToggle, projectId]);

  

  const querySessionParam = useMemo(() => {
    for (const key of SESSION_QUERY_KEYS) {
      const value = searchParams.get(key);
      if (typeof value === "string" && value.trim()) {
        return value.trim();
      }
    }

    for (const [key, value] of searchParams.entries()) {
      if (typeof value !== "string" || !value.trim()) continue;
      if (key.toLowerCase().includes("session")) {
        return value.trim();
      }
    }

    return "";
  }, [searchParams]);

  const stateSessionParam = useMemo(() => {
    return (
      toSessionCsv(passedState?.sessionIds) ||
      toSessionCsv(passedState?.session_ids) ||
      toSessionCsv(passedState?.sessionId) ||
      toSessionCsv(passedState?.session)
    );
  }, [passedState]);

  const projectSessionParam = useMemo(() => {
    return (
      toSessionCsv(project?.ref_session_id) ||
      toSessionCsv(project?.session_ids) ||
      toSessionCsv(project?.sessionIds) ||
      toSessionCsv(project?.SessionIds) ||
      toSessionCsv(passedProject?.ref_session_id) ||
      toSessionCsv(passedProject?.session_ids) ||
      toSessionCsv(passedProject?.sessionIds) ||
      toSessionCsv(passedProject?.SessionIds)
    );
  }, [project, passedProject]);

  const [isRestoringFromStorage, setIsRestoringFromStorage] = useState(false);

  useEffect(() => {
    if (passedProject?.id == null) return;
    upsertProjectInProjectsCache(passedProject);
  }, [passedProject]);

  useEffect(() => {
    if (!projectId || project?.id != null) return;
    const cachedProject = findProjectInProjectsCache(projectId);
    if (cachedProject) {
      setIsRestoringFromStorage(true);
      setProject(cachedProject);
    }
  }, [projectId, project?.id]);

  useEffect(() => {
    if (project?.id == null) return;
    upsertProjectInProjectsCache(project);
  }, [project]);

  useEffect(() => {
    if (!projectId) return;
    const nextSiteSize = normalizeProjectSiteSize(
      project?.sitesize ?? project?.site_size ?? project?.siteSize,
      1,
    );
    siteSizeHydratedRef.current = true;
    lastPersistedSiteSizeRef.current = nextSiteSize;
    setTriangleScaleMultiplier((prev) =>
      Math.abs(Number(prev || 0) - nextSiteSize) < 0.001 ? prev : nextSiteSize,
    );
  }, [projectId, project?.id, project?.sitesize, project?.site_size, project?.siteSize]);

  useEffect(() => {
    if (
      Number.isFinite(projectPredictionGridSizeMeters) &&
      projectPredictionGridSizeMeters > 0
    ) {
      setLteGridSizeMeters((prev) =>
        Math.abs((Number(prev) || 0) - projectPredictionGridSizeMeters) < 0.001
          ? prev
          : projectPredictionGridSizeMeters,
      );
    }

    if (
      Number.isFinite(projectLogGridSizeMeters) &&
      projectLogGridSizeMeters > 0
    ) {
      setGridSizeMeters((prev) =>
        Math.abs((Number(prev) || 0) - projectLogGridSizeMeters) < 0.001
          ? prev
          : projectLogGridSizeMeters,
      );
    }
  }, [projectPredictionGridSizeMeters, projectLogGridSizeMeters]);

  const handleTriangleScaleMultiplierChange = useCallback((nextValueOrUpdater) => {
    setTriangleScaleMultiplier((prev) => {
      const resolvedValue =
        typeof nextValueOrUpdater === "function"
          ? nextValueOrUpdater(prev)
          : nextValueOrUpdater;
      return normalizeProjectSiteSize(resolvedValue, prev || 1);
    });
  }, []);

  useEffect(() => {
    if (!siteSizeHydratedRef.current) return;
    if (!Number.isFinite(Number(projectId)) || Number(projectId) <= 0) return;

    const normalizedSiteSize = normalizeProjectSiteSize(triangleScaleMultiplier, 1);
    if (Math.abs(normalizedSiteSize - lastPersistedSiteSizeRef.current) < 0.001) {
      return;
    }

    if (siteSizeSaveTimeoutRef.current) {
      window.clearTimeout(siteSizeSaveTimeoutRef.current);
    }

    siteSizeSaveTimeoutRef.current = window.setTimeout(async () => {
      try {
        await mapViewApi.updateProjectSiteSize({
          ProjectId: Number(projectId),
          SiteSize: normalizedSiteSize,
        });

        lastPersistedSiteSizeRef.current = normalizedSiteSize;
        setProject((prev) => {
          if (!prev || Number(prev?.id) !== Number(projectId)) return prev;
          const nextProject = { ...prev, sitesize: normalizedSiteSize };
          upsertProjectInProjectsCache(nextProject);
          return nextProject;
        });
      } catch (error) {
        console.error("Failed to update project site size:", error);
        toast.error("Failed to save site size.");
      }
    }, 350);

    return () => {
      if (siteSizeSaveTimeoutRef.current) {
        window.clearTimeout(siteSizeSaveTimeoutRef.current);
        siteSizeSaveTimeoutRef.current = null;
      }
    };
  }, [projectId, triangleScaleMultiplier]);

  // Apply the log grid size and persist it to the project (tbl_project.log_grid).
  // Called from the sidebar "Save" button so the grid only recomputes on save.
  const handleSaveLogGridSize = useCallback(
    async (nextValue) => {
      const normalized = Math.max(5, Math.round(Number(nextValue) || 0));
      if (!Number.isFinite(normalized) || normalized <= 0) {
        toast.error("Grid size must be a positive number.");
        return;
      }

      // Apply immediately so the grid recomputes with the new size.
      setGridSizeMeters(normalized);

      const numericProjectId = Number(projectId);
      if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
        toast.success("Grid size applied.");
        return;
      }

      setLogGridSaving(true);
      try {
        await gridAnalyticsApi.setProjectLogGrid({
          projectId: numericProjectId,
          gridSize: normalized,
        });

        setProject((prev) => {
          if (!prev || Number(prev?.id) !== numericProjectId) return prev;
          const nextProject = { ...prev, log_grid: String(normalized) };
          upsertProjectInProjectsCache(nextProject);
          return nextProject;
        });

        toast.success("Grid size saved.");
      } catch (error) {
        console.error("Failed to save log grid size:", error);
        toast.error("Failed to save grid size.");
      } finally {
        setLogGridSaving(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    if (!projectId || projectSessionParam) return;

    let active = true;
    const fetchProjectForSessions = async () => {
      const cachedProject = findProjectInProjectsCache(projectId);
      if (cachedProject && active) {
        setProject((prev) => {
          if (Number(prev?.id) === Number(cachedProject.id)) return prev;
          return cachedProject;
        });
        const cachedCsv =
          toSessionCsv(cachedProject?.ref_session_id) ||
          toSessionCsv(cachedProject?.session_ids) ||
          toSessionCsv(cachedProject?.sessionIds) ||
          toSessionCsv(cachedProject?.SessionIds);
        if (cachedCsv) return;
      }

      try {
        const response = await mapViewApi.getProjects();
        const projects = response?.Data || [];
        if (!Array.isArray(projects) || !active) return;
        writeProjectsListCache(projects);
        const matchedProject = projects.find((p) => Number(p?.id) === Number(projectId));
        if (!matchedProject) return;

        setProject((prev) => {
          if (Number(prev?.id) === Number(matchedProject.id)) return prev;
          return matchedProject;
        });

        const nextCsv =
          toSessionCsv(matchedProject?.ref_session_id) ||
          toSessionCsv(matchedProject?.session_ids) ||
          toSessionCsv(matchedProject?.sessionIds) ||
          toSessionCsv(matchedProject?.SessionIds);
        if (!nextCsv || !active) return;
      } catch (error) {
        console.warn("[UnifiedMap] Could not resolve project sessions", {
          projectId,
          message: error?.message || String(error),
        });
      }
    };

    fetchProjectForSessions();
    return () => {
      active = false;
    };
  }, [projectId, projectSessionParam]);

  const fallbackSessionParam = useMemo(
    () => stateSessionParam || projectSessionParam || "",
    [stateSessionParam, projectSessionParam],
  );
  const [manualSessionIds, setManualSessionIds] = useState(null);
  const sessionSaveInFlightRef = useRef(null);

  const inferredSessionIdsFromPassedLogs = useMemo(() => {
    if (!hasPassedLocations) return [];
    const ids = new Set();
    for (const loc of passedLocations || EMPTY_LIST) {
      const raw =
        loc?.session_id ??
        loc?.sessionId ??
        loc?.session ??
        loc?.sessionID;
      const id = String(raw ?? "").trim();
      if (id) ids.add(id);
    }
    return Array.from(ids);
  }, [hasPassedLocations, passedLocations]);

  const sessionIds = useMemo(() => {
    if (Array.isArray(manualSessionIds)) {
      return normalizeMapSessionIds(manualSessionIds);
    }
    const explicit = parseSessionIds(querySessionParam || fallbackSessionParam);
    if (explicit.length > 0) return explicit;
    if (inferredSessionIdsFromPassedLogs.length > 0) {
      return inferredSessionIdsFromPassedLogs;
    }
    return [];
  }, [
    manualSessionIds,
    querySessionParam,
    fallbackSessionParam,
    inferredSessionIdsFromPassedLogs,
  ]);
  const sessionKey = useMemo(() => sessionIds.join(","), [sessionIds]);
  const hasPassedNeighborsForSelection = hasPassedNeighbors &&
    JSON.stringify(normalizeMapSessionIds(passedState?.sessionIds).map(String).sort()) ===
    JSON.stringify(sessionIds.map(String).sort());

  useEffect(() => {
    if (!showInsights) return undefined;

    const requestedSessionIds = sessionIds
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id) && id > 0);

    if (requestedSessionIds.length === 0) {
      setInsights([]);
      setInsightsLoading(false);
      return undefined;
    }

    let cancelled = false;
    setInsightsLoading(true);

    Promise.all(
      requestedSessionIds.map((sessionId) => l3EventApi.getUploadInsights(sessionId)),
    )
      .then((responses) => {
        if (cancelled) return;
        const insightRows = responses.flatMap((response) => extractInsightRows(response));
        setInsights(insightRows);
        if (insightRows.length === 0) {
          toast.info("No insights found", { toastId: "unified-map-no-insights" });
        }
      })
      .catch((requestError) => {
        if (cancelled) return;
        setInsights([]);
        toast.error(`Failed to load insights: ${requestError?.message || "Request failed"}`);
      })
      .finally(() => {
        if (!cancelled) setInsightsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionIds, sessionKey, showInsights]);

  const handleSessionIdsChange = useCallback(
    async (nextSessionIds) => {
      const normalized = normalizeMapSessionIds(nextSessionIds);
      const nextSessionParam = normalized.join(",");
      if (sessionSaveInFlightRef.current) return false;
      const sessionsUnchanged = areMapSessionIdsEqual(sessionIds, normalized);

      const saveSessions = createSessionSaveCoordinator({
        getAppliedIds: () => sessionIds,
        persist: async (ids) => {
          if (!projectId) return;
          const response = await mapViewApi.updateProjectSessions({
            ProjectId: Number(projectId),
            SessionIds: ids.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0),
          });
          return response?.Data || response?.data || null;
        },
        commit: (ids, updatedProject) => {
          setManualSessionIds((previous) =>
            areMapSessionIdsEqual(previous ?? sessionIds, ids) ? previous : ids,
          );
          setSearchParams((previousParams) => {
            const currentValue = SESSION_QUERY_KEYS
              .map((key) => previousParams.get(key))
              .find((value) => value?.trim()) || "";
            if (areMapSessionIdsEqual(currentValue, ids)) return previousParams;
            const nextParams = new URLSearchParams(previousParams);
            SESSION_QUERY_KEYS.forEach((key) => nextParams.delete(key));
            if (nextSessionParam) nextParams.set("session", nextSessionParam);
            return nextParams;
          }, { replace: true });

          if (projectId) {
            setProject((previous) => {
              const nextProject = {
                ...(previous || project || {}),
                ...(updatedProject || {}),
                id: projectId,
                ref_session_id: nextSessionParam,
              };
              upsertProjectInProjectsCache(nextProject);
              return nextProject;
            });
          }
        },
      });

      const savePromise = saveSessions(normalized);
      sessionSaveInFlightRef.current = savePromise;
      try {
        const saved = await savePromise;
        if (saved && projectId && !sessionsUnchanged) toast.success("Project sessions saved.");
        return saved;
      } catch (error) {
        toast.error(error?.message || "Could not save project sessions.");
        return false;
      } finally {
        if (sessionSaveInFlightRef.current === savePromise) {
          sessionSaveInFlightRef.current = null;
        }
      }
    },
    [project, projectId, sessionIds, setSearchParams],
  );

  const { isLoaded, loadError } = useJsApiLoader(GOOGLE_MAPS_LOADER_OPTIONS);
  const mapsConfigError = getGoogleMapsConfigError();
  const {
    thresholds: baseThresholds,
    getMetricColor: getMetricColorForLog,
    resolveThresholdsForTechnologies,
    refetch: refetchColors,
  } = useColorForLog();
  const effectiveGetMetricColorForLog = useCallback(
    (value, metricName) => getMetricColorForLog(value, metricName, dataFilters?.technologies || []),
    [getMetricColorForLog, dataFilters?.technologies],
  );
  // Always load polygons when a project is open so boundary always draws and polygon-based filtering works
  const shouldLoadProjectPolygons = Boolean(projectId);
  const {
    polygons,
    loading: polygonLoading,
    refetch: refetchPolygons,
  } = useProjectPolygons(projectId, shouldLoadProjectPolygons, polygonSource);

  // Bumped after clutter processing finishes from the map, to load the new tiles.
  const [clutterReloadKey, setClutterReloadKey] = useState(0);
  const [clutterJobRunning, setClutterJobRunning] = useState(false);
  const {
    tiles: clutterTiles,
    loading: clutterTileLoading,
    error: clutterTileError,
    hasMore: clutterTilesHaveMore,
  } = useProjectBuildingClutterTiles(projectId, clutterTilesEnabled, null, clutterReloadKey);
  const {
    features: savedSourceGeometries,
    loading: savedSourceGeometryLoading,
    error: savedSourceGeometryError,
    hasMore: savedSourceGeometryHasMore,
  } = useProjectSavedSourceGeometries(projectId, sourceGeometryEnabled);

  // âœ… 5. Use Area Polygons Hook
  const {
    areaData, // The hook now returns data from areaBreakdownApi
    loading: areaLoading,
    error: areaError,
    refetch: refetchAreaPolygons,
  } = useAreaPolygons(projectId, areaEnabled);

  const effectiveProjectPolygons = useMemo(() => {
    if (!polygons?.length) return [];
    return polygons.map((poly) => {
      const edited = editedProjectPolygons[poly.uid];
      if (!edited) return poly;
      return {
        ...poly,
        paths: edited.paths,
        bbox: edited.bbox || poly.bbox,
      };
    });
  }, [editedProjectPolygons, polygons]);

  // What the stored grid on the map currently uses; the header's PDF export
  // starts from the same ranges, technology and grid size.
  const predictionExportContext = useMemo(
    () => ({
      thresholds: resolveThresholdsForTechnologies(dataFilters?.technologies || []),
      polygons: effectiveProjectPolygons,
      technology: storedGridTechnology,
      version: storedGridVersion,
      scenarioId: storedGridScenarioId,
      gridSize: lteGridSizeMeters,
      opacity: storedGridOpacity,
    }),
    [
      resolveThresholdsForTechnologies,
      dataFilters?.technologies,
      effectiveProjectPolygons,
      storedGridTechnology,
      storedGridVersion,
      storedGridScenarioId,
      lteGridSizeMeters,
      storedGridOpacity,
    ],
  );

  const rawFilteringPolygons = useMemo(
    () => [
      ...(effectiveProjectPolygons ? effectiveProjectPolygons : []),
      ...(areaEnabled && areaData ? areaData : []),
    ],
    [effectiveProjectPolygons, areaEnabled, areaData],
  );
  const hasFilteringPolygons = rawFilteringPolygons.length > 0;

  // ---- Missing clutter: offer to run clutter processing for this project ----
  const effectiveProjectPolygonsRef = useRef([]);
  effectiveProjectPolygonsRef.current = effectiveProjectPolygons;
  const clutterMissingPromptedRef = useRef(null);

  const handleRunClutterProcessing = useCallback(async () => {
    const numericProjectId = Number(projectId);
    if (!Number.isSafeInteger(numericProjectId) || numericProjectId <= 0) return;
    const boundary = (effectiveProjectPolygonsRef.current || []).find(
      (poly) => Array.isArray(poly?.paths?.[0]) && poly.paths[0].length >= 3,
    );
    const wkt = boundary ? coordinatesToWktPolygon(boundary.paths[0]) : null;
    if (!wkt) {
      toast.error("This project has no saved boundary, so clutter cannot be processed.");
      return;
    }
    setClutterJobRunning(true);
    const toastId = toast.loading("Running clutter processing...");
    try {
      const finalStatus = await runProjectSetupJob(
        {
          project_id: numericProjectId,
          WKT: wkt,
          Name: project?.project_name || boundary?.name || `project_${numericProjectId}`,
          stages: ["clutter"],
          ...(reportRegion ? { region: reportRegion } : {}),
        },
        (status) => {
          if (status?.status && status.status !== "processing") return;
          const percent = Math.round(Number(status?.progress) || 0);
          toast.update(toastId, {
            render: `Running clutter processing: ${status?.step_label || "Working"} (${percent}%)`,
          });
        },
      );
      const clutterStage = (finalStatus?.stages || []).find((stage) => stage.key === "clutter");
      const ok = finalStatus?.status === "completed" && clutterStage?.state === "done";
      toast.update(toastId, {
        render: ok
          ? "Clutter processing finished. Loading clutter tiles..."
          : clutterStage?.message || finalStatus?.error || "Clutter processing did not finish.",
        type: ok ? "success" : "error",
        isLoading: false,
        autoClose: 5000,
      });
      if (ok) {
        clutterMissingPromptedRef.current = null;
        setClutterReloadKey((key) => key + 1);
      }
    } catch (error) {
      toast.update(toastId, {
        render: error?.message || "Could not start clutter processing.",
        type: "error",
        isLoading: false,
        autoClose: 5000,
      });
    } finally {
      setClutterJobRunning(false);
    }
  }, [projectId, project?.project_name, reportRegion]);

  useEffect(() => {
    // Ask once per project, after the clutter layer has really loaded and
    // returned no tiles (or a not-found response), but not for unrelated
    // request failures or while setup is still running.
    if (!clutterTilesEnabled) {
      clutterMissingPromptedRef.current = null;
      return;
    }
    const clutterErrorMeansMissing = /\b404\b|(?:clutter|tiles?|data).{0,40}(?:not found|no data|missing)|(?:not found|no data|missing).{0,40}(?:clutter|tiles?|data)/i
      .test(String(clutterTileError || ""));
    if (
      clutterTileLoading ||
      (clutterTileError && !clutterErrorMeansMissing) ||
      clutterJobRunning ||
      projectSetup.running ||
      clutterTiles.length > 0
    ) return;
    const promptKey = `${projectId}:${clutterReloadKey}`;
    if (clutterMissingPromptedRef.current === promptKey) return;
    clutterMissingPromptedRef.current = promptKey;
    const promptToastId = toast.info(
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm">No clutter data was found for this project.</span>
        <button
          type="button"
          className="shrink-0 rounded bg-blue-600 px-2 py-1 text-xs font-semibold text-white hover:bg-blue-500"
          onClick={() => {
            toast.dismiss(promptToastId);
            void handleRunClutterProcessing();
          }}
        >
          Run clutter processing
        </button>
      </div>,
      { autoClose: 12000, closeOnClick: false },
    );
  }, [
    clutterTilesEnabled,
    clutterTileLoading,
    clutterTileError,
    clutterJobRunning,
    projectSetup.running,
    clutterTiles.length,
    projectId,
    clutterReloadKey,
    handleRunClutterProcessing,
  ]);
  const filteringPolygonChecker = useMemo(
    () =>
      rawFilteringPolygons?.length
        ? new FastPolygonChecker(rawFilteringPolygons)
        : null,
    [rawFilteringPolygons],
  );
  hotspotPolygonCheckerRef.current = filteringPolygonChecker;
  hotspotPolygonLoadingRef.current = polygonLoading || (areaEnabled && areaLoading);
  const siteLayerPolygonFiltering = Boolean(enableSiteToggle && rawFilteringPolygons.length > 0);
  const canEnableUnifiedGridView = Number(projectId) > 0;

  useEffect(() => {
    if (enableGrid && !canEnableUnifiedGridView) {
      setEnableGrid(false);
    }
  }, [enableGrid, canEnableUnifiedGridView]);

  // Default to grid view (logs rendered as grid cells) when the project has
  // filtering polygons and a saved log grid size already stored in the DB.
  // Only applied once per project so a user's manual toggle afterwards sticks.
  useEffect(() => {
    if (!projectId) return;
    if (gridViewDefaultAppliedForProjectRef.current === projectId) return;
    if (!canEnableUnifiedGridView) return;

    gridViewDefaultAppliedForProjectRef.current = projectId;
    setEnableGrid(
      Number.isFinite(projectLogGridSizeMeters) && projectLogGridSizeMeters > 0,
    );
  }, [projectId, canEnableUnifiedGridView, projectLogGridSizeMeters]);

  const shouldFetchSamples =
    isSampleMode && sessionIds.length > 0;

  const {
    locations: fetchedSamples,
    dataset: fetchedSampleDataset,
    appSummary,
    inpSummary,
    tptVolume,
    loading: sampleLoading,
    checkingCache: checkingSampleCache,
    progress: sampleProgress,
    error: sampleError,
    refetch: refetchSample,
  } = useNetworkSamples(
    sessionIds,
    shouldFetchSamples,
    false,
    EMPTY_POLYGONS,
    2000000,
    projectId,
    true,
  );

  const deferredSampleDataset = useDeferredValue(fetchedSampleDataset);
  const renderedSampleDataset = useMemo(() => {
    if (deferredSampleDataset.identity === fetchedSampleDataset.identity) {
      return deferredSampleDataset;
    }
    return {
      rows: EMPTY_LIST,
      identity: fetchedSampleDataset.identity,
      revision: fetchedSampleDataset.revision,
      complete: false,
      loading: fetchedSampleDataset.loading,
      outcome: fetchedSampleDataset.outcome,
      error: fetchedSampleDataset.error,
    };
  }, [
    deferredSampleDataset,
    fetchedSampleDataset.identity,
    fetchedSampleDataset.revision,
    fetchedSampleDataset.loading,
    fetchedSampleDataset.outcome,
    fetchedSampleDataset.error,
  ]);
  const sampleOutcome = renderedSampleDataset.outcome;
  const sampleComplete = renderedSampleDataset.complete;

  const sampleLocations = useMemo(() => {
    if (shouldFetchSamples) {
      return Array.isArray(renderedSampleDataset.rows) ? renderedSampleDataset.rows : EMPTY_LIST;
    }

    if (Array.isArray(fetchedSamples) && fetchedSamples.length > 0) {
      return fetchedSamples;
    }

    return hasPassedLocations ? passedLocations : fetchedSamples;
  }, [shouldFetchSamples, sampleLoading, fetchedSamples, hasPassedLocations, passedLocations, renderedSampleDataset]);

  hotspotPickingRef.current = hotspotPicking;

  useEffect(() => {
    setHotspots([]);
    setHotspotsError("");
    setShowHotspots(false);
    setHotspotPicking(null);
    setHotspotDraft(null);
  }, [projectId]);

  const fetchHotspots = useCallback(async (signal) => {
    if (!hasOpenProject) return;
    setHotspotsLoading(true);
    setHotspotsError("");
    try {
      const response = await mapViewApi.getNetworkLogHotspots(projectId, { signal });
      const body = response || {};
      if ((body.status ?? body.Status) === 0) throw new Error(body.message ?? body.Message ?? "Could not load hotspots.");
      if (!signal?.aborted) setHotspots(Array.isArray(body.data ?? body.Data) ? (body.data ?? body.Data) : []);
    } catch (error) {
      if (!signal?.aborted && error?.code !== "ERR_CANCELED") {
        const message = error?.response?.data?.message ?? error?.response?.data?.Message ?? error.message ?? "Could not load hotspots.";
        setHotspotsError(message);
        toast.error(message);
      }
    } finally {
      if (!signal?.aborted) setHotspotsLoading(false);
    }
  }, [hasOpenProject, projectId]);

  const hotspotsNeeded = Boolean(showHotspots || hotspotPicking || hotspotDraft);
  useEffect(() => {
    if (!hotspotsNeeded) return undefined;
    const controller = new AbortController();
    fetchHotspots(controller.signal);
    return () => controller.abort();
  }, [hotspotsNeeded, fetchHotspots]);

  const editHotspot = useCallback((row) => {
    const point = getHotspotAnchor(row);
    const id = Number(row?.id);
    if (!point || !Number.isSafeInteger(id) || id === 0) return;
    const savedLine = getHotspotLine(row);
    setHotspotDraft({
      networkLogId: id,
      point,
      hotspot: row.hotspot ?? "",
      symbol: row.hotspot_symbol || "warning",
      line: savedLine.length ? savedLine : [point],
    });
    setHotspotPicking(null);
  }, []);

  const handleHotspotMapClick = useCallback((latLng) => {
    const point = { lat: latLng.lat(), lon: latLng.lng() };
    if (hotspotPolygonLoadingRef.current) {
      toast.info("Wait for the project polygon to finish loading.");
      return;
    }
    const polygonChecker = hotspotPolygonCheckerRef.current;
    if (polygonChecker?.hasPolygons && !polygonChecker.isInside(point.lat, point.lon)) {
      toast.info("Select a location inside the project polygon.");
      return;
    }
    if (hotspotPickingRef.current === "line") {
      setHotspotDraft((draft) => draft ? { ...draft, line: [...draft.line, point] } : draft);
      setHotspotPicking(null);
      return;
    }
    if (hotspotPickingRef.current !== "anchor") return;
    setHotspotDraft((draft) => draft
      ? { ...draft, point, line: [point, ...draft.line.slice(1)] }
      : { networkLogId: 0, point, hotspot: "", symbol: "warning", line: [point] });
    setHotspotPicking(null);
  }, []);
  hotspotMapClickRef.current = handleHotspotMapClick;

  const handleHotspotToggle = useCallback(() => {
    if (!hasOpenProject) return;
    if (hotspotPickingRef.current) {
      setHotspotPicking(null);
      return;
    }
    setAddSiteMode(false);
    addSiteModeRef.current = false;
    setHotspotDraft(null);
    setHotspotPicking("anchor");
  }, [hasOpenProject]);

  const saveHotspot = useCallback(async (event) => {
    event.preventDefault();
    if (!hotspotDraft || !hotspotDraft.hotspot.trim() || !hasOpenProject) return;
    setHotspotSaving(true);
    try {
      const response = await mapViewApi.saveNetworkLogHotspot({
        projectId,
        networkLogId: hotspotDraft.networkLogId,
        lat: hotspotDraft.point.lat,
        lon: hotspotDraft.point.lon,
        hotspot: hotspotDraft.hotspot.trim(),
        symbol: hotspotDraft.symbol,
        line: hotspotDraft.line,
      });
      const body = response || {};
      if ((body.status ?? body.Status) === 0) throw new Error(body.message ?? body.Message ?? "Could not save hotspot.");
      toast.success(body.message ?? body.Message ?? "Hotspot saved successfully.");
      setHotspotDraft(null);
      setHotspotPicking(null);
      setShowHotspots(true);
      await fetchHotspots();
    } catch (error) {
      toast.error(error?.response?.data?.message ?? error?.response?.data?.Message ?? error.message ?? "Could not save hotspot.");
    } finally {
      setHotspotSaving(false);
    }
  }, [fetchHotspots, hasOpenProject, hotspotDraft, projectId]);

  const getCachedNetworkLogsForPrediction = useCallback(
    ({ projectId: requestedProjectId, sessionIds: requestedSessionIds } = {}) => {
      const requestedKey = (Array.isArray(requestedSessionIds) ? requestedSessionIds : [])
        .map((value) => Number(value))
        .filter((value) => Number.isFinite(value) && value > 0)
        .sort((a, b) => a - b)
        .join(",");
      const currentKey = (Array.isArray(sessionIds) ? sessionIds : [])
        .map((value) => Number(value))
        .filter((value) => Number.isFinite(value) && value > 0)
        .sort((a, b) => a - b)
        .join(",");
      const sameProject = String(requestedProjectId ?? "") === String(projectId ?? "");
      const cacheRows = Array.isArray(fetchedSamples) ? fetchedSamples : [];
      if (sameProject && requestedKey && requestedKey === currentKey && cacheRows.length > 0) {
        console.info("[LTE_PREDICTION_INPUT] UnifiedMapView memory cache hit", {
          projectId: requestedProjectId,
          sessionIds: requestedKey,
          rows: cacheRows.length,
        });
        return cacheRows;
      }
      console.info("[LTE_PREDICTION_INPUT] UnifiedMapView memory cache miss", {
        requestedProjectId,
        currentProjectId: projectId,
        requestedSessionIds: requestedKey,
        currentSessionIds: currentKey,
        rows: cacheRows.length,
      });
      return [];
    },
    [fetchedSamples, projectId, sessionIds],
  );

  const isDataPredictionMode = enableDataToggle && dataToggle === "prediction";
  const isSitePredictionMode =
    enableSiteToggle && siteToggle === "sites-prediction";
  const shouldFetchPredictionLogs = isDataPredictionMode || isSitePredictionMode;
  const isCellSiteGridMode =
    Boolean(enableSiteToggle) &&
    String(siteToggle || "").toLowerCase() === "cell";
  const isDeltaSiteGridMode =
    isCellSiteGridMode &&
    String(sitePredictionVersion || "").trim().toLowerCase() === "delta";
  const lteGridAvailable =
    Boolean(enableSiteToggle) &&
    (selectedSites.length > 0 || sectorPredictionGridPoints.length > 0 || isCellSiteGridMode);
  const shouldFetchLtePrediction =
    Boolean(enableSiteToggle && selectedSites.length > 0);
  const isDeltaGridCompleteMode =
    isDeltaSiteGridMode &&
    String(deltaGridScope || "").trim().toLowerCase() === "complete";

  useEffect(() => {
    if (!lteGridAvailable && lteGridEnabled) {
      setLteGridEnabled(false);
    }
  }, [lteGridAvailable, lteGridEnabled]);

  useEffect(() => {
    if (!isCellSiteGridMode || !lteGridAvailable) return;
    if (!lteGridEnabled) {
      setLteGridEnabled(true);
    }
  }, [isCellSiteGridMode, lteGridAvailable, lteGridEnabled]);

  useEffect(() => {
    if (!isDeltaSiteGridMode && deltaGridScope !== "selected") {
      setDeltaGridScope("selected");
    }
  }, [isDeltaSiteGridMode, deltaGridScope]);

  useEffect(() => {
    if (!isDeltaGridCompleteMode || !lteGridEnabled) return;
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("map:selectAllSectors"));
  }, [isDeltaGridCompleteMode, lteGridEnabled]);

  // Set below once handleDeltaGridComputeStore exists; lets a fetch that finds
  // no stored grid compute it. Each project/version/scenario/technology is
  // auto-computed at most once per session (no compute loops).
  const computeStoreGridRef = useRef(null);
  const autoComputedGridKeysRef = useRef(new Set());
  const handleDeltaGridFetchStored = useCallback(async ({ version, scenarioId, technology } = {}) => {
    const numericProjectId = Number(projectId);
    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
      toast.error("Select a valid project before fetching grid analytics.");
      return false;
    }

    const normalizedVersion = String(version || storedGridVersion || "original")
      .trim()
      .toLowerCase();
    const effectiveScenarioId = Number(scenarioId ?? storedGridScenarioId) || undefined;
    const effectiveTechnology = String(technology || storedGridTechnology || "ALL").trim().toUpperCase();
    const requestedGridSize = Math.max(5, Number(lteGridSizeMeters) || 50);
    const cacheKey = `${numericProjectId}:${normalizedVersion}:${effectiveScenarioId ?? ""}:${effectiveTechnology}`;
    const applyGridResult = (result, { showToast = false } = {}) => {
      clearSectorWiseGridData();
      setDeltaGridApiState((prev) => ({
        ...prev,
        fetching: false,
        firstFetchDone: true,
        lastStatus: "fetched",
        lastMessage: result.message,
        lastError: "",
        gridsCount: result.gridsCount,
        grids: result.grids,
        storedGridVersion: normalizedVersion,
        storedGridTechnology: effectiveTechnology,
        gridVisible: true,
        gridSizeMeters: result.fetchedGridSize,
        requestedGridSize,
        lastUpdatedAt: result.cachedAt || new Date().toISOString(),
      }));
      setLteGridSizeMeters((prev) =>
        Math.abs((Number(prev) || 0) - result.fetchedGridSize) < 0.001
          ? prev
          : result.fetchedGridSize,
      );
      if (showToast) {
        toast.success(`Grid fetched (${result.fetchedGridSize}m). ${result.gridsCount} grid(s).`);
      }
    };

    const cachedResult = storedGridAnalyticsCacheRef.current.get(cacheKey);
    if (cachedResult) {
      applyGridResult(cachedResult);
      return true;
    }

    storedGridAnalyticsAbortRef.current?.abort();
    const controller = new AbortController();
    const requestId = storedGridAnalyticsRequestRef.current + 1;
    storedGridAnalyticsRequestRef.current = requestId;
    storedGridAnalyticsAbortRef.current = controller;
    setDeltaGridApiState((prev) => ({
      ...prev,
      fetching: true,
      lastStatus: "fetching",
      lastError: "",
      lastMessage: "",
      requestedGridSize,
    }));

    try {
      const response = await gridAnalyticsApi.getGridAnalytics({
        projectId: numericProjectId,
        version: normalizedVersion,
        scenario_id:
          normalizedVersion === "updated" || normalizedVersion === "optimized" || normalizedVersion === "optimised" || normalizedVersion === "delta"
            ? effectiveScenarioId
            : undefined,
        technology: effectiveTechnology,
      }, { signal: controller.signal });
      const root =
        response?.data && typeof response.data === "object" ? response.data : response || {};
      const data =
        root?.Data && typeof root.Data === "object"
          ? root.Data
          : root?.data && typeof root.data === "object"
            ? root.data
            : null;
      const gridsCount = Array.isArray(data?.grids)
        ? data.grids.length
        : Number(data?.total_grids_with_data) || 0;
      const grids = Array.isArray(data?.grids) ? data.grids : [];
      const fetchedGridSize =
        Number(data?.grid_size_meters ?? data?.gridSizeMeters) || requestedGridSize;
      const message = String(root?.Message ?? root?.message ?? "Grid analytics fetched.").trim();
      if (controller.signal.aborted || requestId !== storedGridAnalyticsRequestRef.current) return false;
      const needsBestPciBackfill = grids.some((grid) => {
        const baseline = grid?.baseline || {};
        const optimized = grid?.optimized || {};
        return (
          (Number(baseline.point_count) > 0 && baseline.avg_pci != null && Number.isFinite(Number(baseline.avg_pci)) && baseline.best_pci_avg == null) ||
          (Number(optimized.point_count) > 0 && optimized.avg_pci != null && Number.isFinite(Number(optimized.avg_pci)) && optimized.best_pci_avg == null)
        );
      });
      const computeStore = computeStoreGridRef.current;
      if (needsBestPciBackfill && computeStore && !autoComputedGridKeysRef.current.has(cacheKey)) {
        autoComputedGridKeysRef.current.add(cacheKey);
        setDeltaGridApiState((prev) => ({ ...prev, fetching: false }));
        return computeStore({
          showGridAfterCompute: true,
          scenarioId: effectiveScenarioId,
          technology: effectiveTechnology,
        });
      }
      const result = {
        gridsCount,
        grids,
        fetchedGridSize,
        message,
        cachedAt: new Date().toISOString(),
      };
      // An empty answer usually means the grid has not been computed yet.
      // Caching it would keep showing "no grid" after the compute finishes.
      if (gridsCount > 0) storedGridAnalyticsCacheRef.current.set(cacheKey, result);
      // Grid analytics are stored per scenario and technology and are only
      // written by a compute. A scenario that was just produced (or a technology
      // never computed for it) therefore has no stored grid, and the map showed
      // "0 grids". Compute it once and show it instead.
      if (gridsCount === 0 && computeStore && !autoComputedGridKeysRef.current.has(cacheKey)) {
        autoComputedGridKeysRef.current.add(cacheKey);
        setDeltaGridApiState((prev) => ({ ...prev, fetching: false }));
        return computeStore({
          showGridAfterCompute: true,
          scenarioId: effectiveScenarioId,
          technology: effectiveTechnology,
        });
      }
      applyGridResult(result, { showToast: true });
      return true;
    } catch (error) {
      if (controller.signal.aborted || error?.name === "CanceledError" || error?.name === "AbortError") {
        return false;
      }
      const message =
        String(error?.message || "").trim() || "Failed to fetch stored grid analytics.";
      setDeltaGridApiState((prev) => ({
        ...prev,
        fetching: false,
        lastStatus: "error",
        lastError: message,
        lastMessage: "",
        // Keep the last successful grid visible when a refresh fails.
        grids: prev.grids,
        storedGridVersion: normalizedVersion,
        storedGridTechnology: effectiveTechnology,
        gridVisible: Boolean(prev.grids?.length),
        requestedGridSize,
        lastUpdatedAt: new Date().toISOString(),
      }));
      toast.error(message);
      return false;
    }
  }, [projectId, lteGridSizeMeters, setLteGridSizeMeters, storedGridVersion, storedGridScenarioId, storedGridTechnology, clearSectorWiseGridData]);

  useEffect(() => {
    if (
      !deltaGridApiState.gridVisible ||
      deltaGridApiState.computing ||
      deltaGridApiState.storedGridTechnology === storedGridTechnology
    ) return;

    void handleDeltaGridFetchStored({
      version: storedGridVersion,
      scenarioId: storedGridScenarioId,
      technology: storedGridTechnology,
    });
  }, [
    deltaGridApiState.gridVisible,
    deltaGridApiState.computing,
    deltaGridApiState.storedGridTechnology,
    storedGridTechnology,
    storedGridVersion,
    storedGridScenarioId,
    handleDeltaGridFetchStored,
  ]);

  useEffect(() => {
    storedGridAnalyticsCacheRef.current.clear();
    setStoredGridScenarioOptions([]);
    setStoredGridScenarioId(null);
    setSitePredictionScenarioOptions([]);
    setSitePredictionScenarioId(null);
    setCoverageScenario(null);
  }, [projectId]);

  useEffect(() => {
    const normalizedVersion = String(storedGridVersion || "original").trim().toLowerCase();
    const shouldLoadScenarios =
      normalizedVersion === "updated" ||
      normalizedVersion === "optimized" ||
      normalizedVersion === "optimised" ||
      normalizedVersion === "delta";
    if (!shouldLoadScenarios) {
      // Baseline does not use a scenario, but keep the selection for the return
      // to Optimized or Delta so their first grid request uses the same scenario.
      return;
    }

    const numericProjectId = Number(projectId);
    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
      setStoredGridScenarioOptions([]);
      setStoredGridScenarioId(null);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const response = await gridAnalyticsApi.getOptimizationScenarios({ projectId: numericProjectId });
        const root =
          response?.data && typeof response.data === "object" ? response.data : response || {};
        const rows = Array.isArray(root?.Data)
          ? root.Data
          : Array.isArray(root?.data?.Data)
            ? root.data.Data
            : Array.isArray(root?.data)
              ? root.data
              : [];
        const options = rows
          .map((row) => ({
            scenario_id: Number(row?.public_scenario_id ?? row?.publicScenarioId ?? row?.scenario_id ?? row?.id ?? 0),
            scenario_name: String(row?.scenario_name ?? row?.name ?? "").trim(),
            status: String(row?.status || "").trim(),
            target_type: String(row?.target_type ?? row?.targetType ?? "").trim(),
            target_id: String(row?.target_id ?? row?.targetId ?? "").trim(),
            site_prediction_scenario_id: Number(
              row?.site_prediction_scenario_id ?? row?.sitePredictionScenarioId ?? 0,
            ) || null,
            created_at: row?.created_at || null,
          }))
          .filter((row) => Number.isFinite(row.scenario_id) && row.scenario_id > 0);

        if (cancelled) return;
        setStoredGridScenarioOptions(options);
        const preferredScenarioId = Number(preferredStoredGridScenarioRef.current);
        const hasPreferredScenario =
          Number.isFinite(preferredScenarioId) &&
          preferredScenarioId > 0 &&
          options.some((option) => option.scenario_id === preferredScenarioId);
        if (hasPreferredScenario) {
          preferredStoredGridScenarioRef.current = null;
        }
        setStoredGridScenarioId((prev) => {
          if (hasPreferredScenario) return preferredScenarioId;
          if (
            Number.isFinite(Number(prev)) &&
            options.some((o) => o.scenario_id === Number(prev))
          ) {
            return Number(prev);
          }
          return options.some((option) => option.scenario_id === 1)
            ? 1
            : getLatestStoredGridScenarioId(options);
        });
      } catch {
        if (cancelled) return;
        setStoredGridScenarioOptions([]);
        setStoredGridScenarioId(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [projectId, storedGridVersion, storedGridScenarioRefreshKey]);

  const handleRenameStoredGridScenario = useCallback(async (scenarioId, scenarioName) => {
    const numericProjectId = Number(projectId);
    const numericScenarioId = Number(scenarioId);
    const name = String(scenarioName || "").trim();
    if (!(numericProjectId > 0) || !(numericScenarioId > 0) || !name) return;
    try {
      await mapViewApi.renameLtePredictionOptimisedScenario({
        ProjectId: numericProjectId,
        ScenarioId: numericScenarioId,
        ScenarioName: name,
      });
      setStoredGridScenarioOptions((prev) =>
        prev.map((option) =>
          option.scenario_id === numericScenarioId ? { ...option, scenario_name: name } : option,
        ),
      );
      toast.success(`Scenario ${numericScenarioId} renamed to "${name}".`);
    } catch (error) {
      toast.error(
        error?.response?.data?.Message || error?.message || "Failed to rename scenario.",
      );
    }
  }, [projectId]);

  const handleDeleteStoredGridScenario = useCallback(async (scenarioIdFromRow = null) => {
    const numericProjectId = Number(projectId);
    const numericScenarioId = Number(scenarioIdFromRow ?? storedGridScenarioId);
    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
      toast.error("Select a valid project before deleting scenario.");
      return;
    }
    if (!Number.isFinite(numericScenarioId) || numericScenarioId <= 0) {
      toast.error("Select a valid scenario to delete.");
      return;
    }

    const confirmed = window.confirm(
      `Delete stored grid Scenario ${numericScenarioId} for project ${numericProjectId}?`,
    );
    if (!confirmed) return;

    try {
      await mapViewApi.deleteLtePredictionOptimisedScenario({
        ProjectId: numericProjectId,
        ScenarioId: numericScenarioId,
      });
      toast.success(`Stored grid scenario ${numericScenarioId} deleted.`);

      const response = await gridAnalyticsApi.getOptimizationScenarios({ projectId: numericProjectId });
      const root =
        response?.data && typeof response.data === "object" ? response.data : response || {};
      const rows = Array.isArray(root?.Data)
        ? root.Data
        : Array.isArray(root?.data?.Data)
          ? root.data.Data
          : Array.isArray(root?.data)
            ? root.data
            : [];
      const options = rows
        .map((row) => ({
          scenario_id: Number(row?.public_scenario_id ?? row?.publicScenarioId ?? row?.scenario_id ?? row?.id ?? 0),
          scenario_name: String(row?.scenario_name ?? row?.name ?? "").trim(),
          status: String(row?.status || "").trim(),
          target_type: String(row?.target_type ?? row?.targetType ?? "").trim(),
          target_id: String(row?.target_id ?? row?.targetId ?? "").trim(),
          site_prediction_scenario_id: Number(
            row?.site_prediction_scenario_id ?? row?.sitePredictionScenarioId ?? 0,
          ) || null,
          created_at: row?.created_at || null,
        }))
        .filter(
          (row) =>
            Number.isFinite(row.scenario_id) &&
            row.scenario_id > 0 &&
            row.scenario_id !== numericScenarioId,
        );
      const currentScenarioId = Number(storedGridScenarioId);
      const nextScenarioId =
        Number.isFinite(currentScenarioId) &&
        currentScenarioId > 0 &&
        currentScenarioId !== numericScenarioId &&
        options.some((option) => option.scenario_id === currentScenarioId)
          ? currentScenarioId
          : getLatestStoredGridScenarioId(options);

      setStoredGridScenarioOptions(options);
      setStoredGridScenarioId(nextScenarioId);

      if (nextScenarioId) {
        await handleDeltaGridFetchStored({
          version: storedGridVersion,
          scenarioId: nextScenarioId,
        });
      } else {
        setDeltaGridApiState((prev) => ({
          ...prev,
          fetching: false,
          lastStatus: "idle",
          lastMessage: "",
          lastError: "",
          grids: [],
          gridsCount: 0,
          gridVisible: false,
          lastUpdatedAt: new Date().toISOString(),
        }));
      }
    } catch (error) {
      const message = String(error?.message || "").trim() || "Failed to delete stored grid scenario.";
      toast.error(message);
    }
  }, [projectId, storedGridScenarioId, storedGridVersion, handleDeltaGridFetchStored]);

  useEffect(() => {
    const shouldLoadScenarioOptions =
      enableSiteToggle &&
      String(siteToggle || "").toLowerCase() === "cell";

    if (!shouldLoadScenarioOptions) return;

    const numericProjectId = Number(projectId);
    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
      setSitePredictionScenarioOptions([]);
      setSitePredictionScenarioId(null);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const response = await sitePredictionApi.getScenarios({ projectId: numericProjectId });
        const root =
          response?.data && typeof response.data === "object" ? response.data : response || {};
        const rows = Array.isArray(root?.Data)
          ? root.Data
          : Array.isArray(root?.data?.Data)
            ? root.data.Data
            : Array.isArray(root?.data)
              ? root.data
              : [];

        const options = rows
          .map((row) => ({
            scenario_id: Number(row?.scenario_id ?? row?.id ?? 0),
            status: String(row?.status || "").trim(),
          }))
          .filter((row) => Number.isFinite(row.scenario_id) && row.scenario_id > 0)
          .sort((a, b) => a.scenario_id - b.scenario_id);

        if (cancelled) return;
        if (options.length > 0) {
          setSitePredictionScenarioOptions(options);
          setSitePredictionScenarioId((prev) => {
            const parsed = Number(prev);
            if (Number.isFinite(parsed) && parsed > 0 && options.some((o) => o.scenario_id === parsed)) {
              return parsed;
            }
            return options.find((option) => option.scenario_id === 1)?.scenario_id ??
              options[options.length - 1].scenario_id;
          });
          return;
        }

        setSitePredictionScenarioOptions([]);
        setSitePredictionScenarioId(null);
      } catch {
        if (cancelled) return;
        setSitePredictionScenarioOptions([]);
        setSitePredictionScenarioId(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [projectId, enableSiteToggle, siteToggle, siteScenarioListRevision]);

  

  const handleDeltaGridComputeStore = useCallback(
    async ({ showGridAfterCompute = false, scenarioId, technology } = {}) => {
    const numericProjectId = Number(projectId);
    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
      toast.error("Select a valid project before computing grid analytics.");
      return false;
    }

    const requestedGridSize = Math.max(5, Number(lteGridSizeMeters) || 50);
    const effectiveScenarioId = Number(scenarioId ?? storedGridScenarioId);
    const effectiveTechnology = String(technology || storedGridTechnology || "ALL").trim().toUpperCase();
    const computeToastId = toast.loading(`Computing grid (${requestedGridSize}m)...`);
    setDeltaGridApiState((prev) => ({
      ...prev,
      computing: true,
      lastStatus: "computing",
      lastError: "",
      lastMessage: "",
      requestedGridSize,
      gridVisible: false,
    }));

    try {
      const response = await gridAnalyticsApi.computeAndStoreGridAnalytics({
        projectId: numericProjectId,
        gridSize: requestedGridSize,
        scenario_id:
          Number.isFinite(effectiveScenarioId) && effectiveScenarioId > 0
            ? effectiveScenarioId
            : undefined,
        technology: effectiveTechnology,
      });
      const root =
        response?.data && typeof response.data === "object" ? response.data : response || {};
      const data =
        root?.Data && typeof root.Data === "object"
          ? root.Data
          : root?.data && typeof root.data === "object"
            ? root.data
            : null;
      const gridsCount = Number(data?.total_grids_with_data);
      const resolvedCount = Number.isFinite(gridsCount)
        ? gridsCount
        : Array.isArray(data?.grids)
          ? data.grids.length
          : 0;
      const grids = Array.isArray(data?.grids) ? data.grids : [];
      const message = String(
        root?.Message ?? root?.message ?? "Grid analytics computed and stored.",
      ).trim();
      const gridVisible = Boolean(showGridAfterCompute) && grids.length > 0;
      // A new grid was stored: any grid fetched earlier is now stale.
      storedGridAnalyticsCacheRef.current.clear();

      setDeltaGridApiState((prev) => ({
        ...prev,
        computing: false,
        firstFetchDone: true,
        lastStatus: showGridAfterCompute ? "fetched" : "computed",
        lastMessage: message,
        lastError: "",
        gridsCount: resolvedCount,
        grids: showGridAfterCompute ? grids : [],
        gridVisible,
        storedGridTechnology: effectiveTechnology,
        gridSizeMeters: requestedGridSize,
        requestedGridSize,
        lastUpdatedAt: new Date().toISOString(),
      }));
      setProject((prevProject) => {
        if (!prevProject) return prevProject;
        const prevSize = Number(
          prevProject?.grid_size ?? prevProject?.gridSize ?? prevProject?.GridSize,
        );
        if (Number.isFinite(prevSize) && Math.abs(prevSize - requestedGridSize) < 0.001) {
          return prevProject;
        }
          return { ...prevProject, grid_size: String(requestedGridSize) };
      });
      toast.update(computeToastId, {
        render: showGridAfterCompute
          ? `Grid computed (${requestedGridSize}m) and shown. ${resolvedCount} grid(s).`
          : `Grid computed (${requestedGridSize}m). ${resolvedCount} grid(s) ready.`,
        type: "success",
        isLoading: false,
        autoClose: 2800,
      });
      return true;
    } catch (error) {
      const message =
        String(error?.message || "").trim() || "Failed to compute/store grid analytics.";
      setDeltaGridApiState((prev) => ({
        ...prev,
        computing: false,
        lastStatus: "error",
        lastError: message,
        lastMessage: "",
        grids: [],
        gridVisible: false,
        requestedGridSize,
        lastUpdatedAt: new Date().toISOString(),
      }));
      toast.update(computeToastId, {
        render: message,
        type: "error",
        isLoading: false,
        autoClose: 3600,
      });
      return false;
    }
  }, [projectId, lteGridSizeMeters, setProject, storedGridScenarioId, storedGridTechnology]);
  computeStoreGridRef.current = handleDeltaGridComputeStore;

  const handleDeltaGridManualFetch = useCallback(async ({
    version,
    scenarioId,
    technology,
    forceFetch = false,
    visible,
  } = {}) => {
    if (deltaGridApiState?.computing || deltaGridApiState?.fetching) return false;

    const requestedVersion = String(version || "").trim().toLowerCase();
    const currentVersion = String(
      deltaGridApiState?.storedGridVersion || storedGridVersion || "original",
    )
      .trim()
      .toLowerCase();
    const requestedTechnology = String(
      technology || deltaGridApiState?.storedGridTechnology || storedGridTechnology || "ALL",
    )
      .trim()
      .toUpperCase();
    const currentTechnology = String(
      deltaGridApiState?.storedGridTechnology || storedGridTechnology || "ALL",
    )
      .trim()
      .toUpperCase();
    const desiredVisible =
      typeof visible === "boolean" ? Boolean(visible) : null;

    if (desiredVisible === false) {
      clearStoredGridOverlay(true);
      return true;
    }

    if (desiredVisible === true) {
      clearSectorWiseGridData();
      return handleDeltaGridFetchStored({
        version: requestedVersion || currentVersion,
        scenarioId,
        technology: requestedTechnology,
      });
    }

    const shouldRefreshVisibleGrid =
      Boolean(deltaGridApiState?.gridVisible) &&
      (forceFetch ||
        (requestedVersion && requestedVersion !== currentVersion) ||
        requestedTechnology !== currentTechnology);

    if (shouldRefreshVisibleGrid) {
      return handleDeltaGridFetchStored({
        version: requestedVersion || currentVersion,
        scenarioId,
        technology: requestedTechnology,
      });
    }

    if (Boolean(deltaGridApiState?.gridVisible)) {
      clearStoredGridOverlay(true);
      return true;
    }
    clearSectorWiseGridData();
    return handleDeltaGridFetchStored({
      version,
      scenarioId,
      technology: requestedTechnology,
    });
  }, [
    deltaGridApiState?.computing,
    deltaGridApiState?.fetching,
    deltaGridApiState?.gridVisible,
    deltaGridApiState?.storedGridVersion,
    deltaGridApiState?.storedGridTechnology,
    storedGridVersion,
    storedGridTechnology,
    handleDeltaGridFetchStored,
    clearSectorWiseGridData,
    clearStoredGridOverlay,
  ]);

  // A prediction run (baseline or optimized) stores new results. Drop every
  // cached grid, reload the scenario list, and refetch the grid if it is on,
  // so the new results show without reopening the project.
  const gridVisibleRef = useRef(false);
  gridVisibleRef.current = Boolean(deltaGridApiState?.gridVisible);
  const refetchVisibleGridRef = useRef(null);
  refetchVisibleGridRef.current = () =>
    handleDeltaGridFetchStored({
      version: storedGridVersion,
      scenarioId: storedGridScenarioId,
      technology: storedGridTechnology,
    });
  // After a run stores results, compute its grid right away at the project's
  // grid size (the same size the baseline grid uses), so nobody has to press
  // Compute. Baseline run -> baseline grid; optimized / tilt-recommendation run
  // -> the grid of the scenario it produced. "ALL" is always computed because
  // the tilt recommendation reads that grid; the selected technology too.
  const autoComputeAfterRunRef = useRef(null);
  autoComputeAfterRunRef.current = async ({ kind, scenarioId }) => {
    const computeStore = computeStoreGridRef.current;
    if (!computeStore) return false;
    const isOptimized = kind === "optimized";
    const runScenarioId = Number(scenarioId);
    if (isOptimized && !(Number.isFinite(runScenarioId) && runScenarioId > 0)) return false;
    // 0 = no scenario (baseline grid); see handleDeltaGridComputeStore.
    const targetScenarioId = isOptimized ? runScenarioId : 0;
    const selectedTechnology = String(storedGridTechnology || "ALL").trim().toUpperCase();
    const technologies = selectedTechnology === "ALL" ? ["ALL"] : ["ALL", selectedTechnology];
    const showGrid = gridVisibleRef.current;
    if (isOptimized) {
      setStoredGridScenarioId(runScenarioId);
    }
    let ok = true;
    for (const technology of technologies) {
      const isLast = technology === technologies[technologies.length - 1];
      ok =
        (await computeStore({
          showGridAfterCompute: showGrid && isLast,
          scenarioId: targetScenarioId,
          technology,
        })) && ok;
      const versionKey = isOptimized ? "optimized" : "original";
      autoComputedGridKeysRef.current.add(
        `${Number(projectId)}:${versionKey}:${isOptimized ? runScenarioId : ""}:${technology}`,
      );
    }
    return ok;
  };
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handlePredictionCompleted = (event) => {
      const eventProjectId = Number(event?.detail?.projectId);
      if (Number.isFinite(eventProjectId) && eventProjectId > 0 && eventProjectId !== Number(projectId)) {
        return;
      }
      storedGridAnalyticsCacheRef.current.clear();
      // New results: a grid that was auto-computed earlier is stale now.
      autoComputedGridKeysRef.current.clear();
      if (event?.detail?.kind === "optimized") {
        const completedScenarioId = Number(event?.detail?.scenarioId);
        if (Number.isFinite(completedScenarioId) && completedScenarioId > 0) {
          preferredStoredGridScenarioRef.current = completedScenarioId;
        }
      }
      setStoredGridScenarioRefreshKey((key) => key + 1);
      void (async () => {
        const computed = await autoComputeAfterRunRef.current?.({
          kind: event?.detail?.kind,
          scenarioId: event?.detail?.scenarioId,
        });
        // Compute not possible (no scenario id, or it failed): fall back to
        // refetching, which itself computes a missing grid once.
        if (!computed && gridVisibleRef.current) void refetchVisibleGridRef.current?.();
      })();
    };
    window.addEventListener("map:predictionCompleted", handlePredictionCompleted);
    return () => window.removeEventListener("map:predictionCompleted", handlePredictionCompleted);
  }, [projectId]);

  const storedDeltaGridCells = useMemo(() => {
    if (!Boolean(deltaGridApiState?.gridVisible)) return [];
    const rows = Array.isArray(deltaGridApiState?.grids) ? deltaGridApiState.grids : [];
    if (rows.length === 0) return [];

    const metricKey = String(selectedMetric || "rsrp").trim().toLowerCase();
    const normalizedStoredGridMetricMode = String(storedGridMetricMode || "max")
      .trim()
      .toLowerCase();
    const isBestOperatorGridMode =
      normalizedStoredGridMetricMode === "best_operator" ||
      normalizedStoredGridMetricMode === "operator_min" ||
      normalizedStoredGridMetricMode === "operator_max";
    const aggregateMode =
      normalizedStoredGridMetricMode === "best_operator"
        ? "avg"
        : normalizedStoredGridMetricMode === "operator_min"
          ? "min"
          : normalizedStoredGridMetricMode === "operator_max"
            ? "max"
            : normalizedStoredGridMetricMode === "avg" ||
                normalizedStoredGridMetricMode === "median" ||
                normalizedStoredGridMetricMode === "max" ||
                normalizedStoredGridMetricMode === "min"
              ? normalizedStoredGridMetricMode
              : "max";
    const metricMode = aggregateMode === "median" ? "avg" : aggregateMode;
    const bestOperatorMode = metricMode;
    const normalizedVersion = String(
      deltaGridApiState?.storedGridVersion || storedGridVersion || sitePredictionVersion || "",
    )
      .trim()
      .toLowerCase();
    const isDeltaView = normalizedVersion === "delta";
    const isOptimizedView =
      normalizedVersion === "updated" ||
      normalizedVersion === "optimized" ||
      normalizedVersion === "optimised";
    const hasDeltaThresholds =
      Array.isArray(baseThresholds?.delta) && baseThresholds.delta.length > 0;
    const isPciView = ["pci", "best_pci"].includes(metricKey);
    const expectedStoredGridSizeMeters = Math.max(
      5,
      Number(deltaGridApiState?.gridSizeMeters) ||
        Number(deltaGridApiState?.requestedGridSize) ||
        Number(lteGridSizeMeters) ||
        50,
    );

    const pickDiffValue = (row = {}) => {
      const diff = row?.difference || {};
      if (isPciView) {
        const baselinePci = pickBestPci(row?.baseline);
        const optimizedPci = pickBestPci(row?.optimized);
        return Number.isFinite(baselinePci) && Number.isFinite(optimizedPci)
          ? (baselinePci === optimizedPci ? 0 : 1)
          : null;
      }
      if (metricKey === "rsrq") {
        return toFiniteNumber(diff?.[`diff_${metricMode}_rsrq`]);
      }
      if (metricKey === "sinr" || metricKey === "snr") {
        return toFiniteNumber(diff?.[`diff_${metricMode}_sinr`]);
      }
      return toFiniteNumber(diff?.[`diff_${metricMode}_rsrp`]);
    };

    const pickBaselineAvg = (row = {}) => {
      const base = row?.baseline || {};
      if (isPciView) return pickBestPci(base);
      if (metricKey === "rsrq") return toFiniteNumber(base?.[`${metricMode}_rsrq`]);
      if (metricKey === "sinr" || metricKey === "snr") return toFiniteNumber(base?.[`${metricMode}_sinr`]);
      return toFiniteNumber(base?.[`${metricMode}_rsrp`]);
    };

    const pickOptimizedAvg = (row = {}) => {
      const opt = row?.optimized || {};
      if (isPciView) return pickBestPci(opt);
      if (metricKey === "rsrq") return toFiniteNumber(opt?.[`${metricMode}_rsrq`]);
      if (metricKey === "sinr" || metricKey === "snr") return toFiniteNumber(opt?.[`${metricMode}_sinr`]);
      return toFiniteNumber(opt?.[`${metricMode}_rsrp`]);
    };

    const pickPciMetrics = (metrics = {}) => ({
      avg: toFiniteNumber(metrics?.avg_pci),
      median: toFiniteNumber(metrics?.median_pci),
      min: toFiniteNumber(metrics?.min_pci),
      max: toFiniteNumber(metrics?.max_pci),
    });

    const pickBestPci = (metrics = {}) => {
      const explicit = toFiniteNumber(metrics?.[`best_pci_${bestOperatorMode}`]);
      if (Number.isInteger(explicit)) return explicit;
      const values = ["avg_pci", "median_pci", "min_pci", "max_pci"]
        .map((key) => toFiniteNumber(metrics?.[key]));
      return values.every(Number.isFinite) && values.every((value) => value === values[0]) &&
        Number.isInteger(values[0])
        ? values[0]
        : null;
    };

    const pickBestOperator = (row = {}, variant = "baseline") => {
      const source = variant === "optimized" ? row?.optimized || {} : row?.baseline || {};
      if (bestOperatorMode === "min") return String(source?.best_operator_min || "").trim() || null;
      if (bestOperatorMode === "max") return String(source?.best_operator_max || "").trim() || null;
      return String(source?.best_operator_avg || "").trim() || null;
    };

    const resolveGridColor = (value, metricName, isDeltaMetric) => {
      if (Number.isFinite(value) && typeof getMetricColorForLog === "function") {
        const color = effectiveGetMetricColorForLog(value, metricName);
        if (color && color !== "#808080") {
          return hexToRgbaArray(color, 190);
        }
      }

      if (isDeltaMetric && Number.isFinite(value) && !hasDeltaThresholds) {
        if (value > 0) return [22, 163, 74, 190];
        if (value < 0) return [220, 38, 38, 190];
      }
      return [107, 114, 128, 190];
    };

    const renderedCells = rows
      .map((row, idx) => {
        const minLat = Number(row?.min_lat);
        const minLon = Number(row?.min_lon);
        const maxLat = Number(row?.max_lat);
        const maxLon = Number(row?.max_lon);
        const centerLat = Number(row?.center_lat);
        const centerLon = Number(row?.center_lon);
        if (
          ![minLat, minLon, maxLat, maxLon, centerLat, centerLon].every(Number.isFinite)
        ) {
          return null;
        }

        const metersPerDegreeLat = 111320;
        const cellHeightMeters = Math.abs(maxLat - minLat) * metersPerDegreeLat;
        const centerLatRadians = (centerLat * Math.PI) / 180;
        const cellWidthMeters =
          Math.abs(maxLon - minLon) *
          metersPerDegreeLat *
          Math.max(Math.abs(Math.cos(centerLatRadians)), 1e-6);
        const maxExpectedCellSize = expectedStoredGridSizeMeters * 1.75;
        if (
          cellHeightMeters > maxExpectedCellSize ||
          cellWidthMeters > maxExpectedCellSize
        ) {
          return null;
        }

        const baselineAvg = pickBaselineAvg(row);
        const optimizedAvg = pickOptimizedAvg(row);
        const baselineBestPci = pickBestPci(row?.baseline);
        const optimizedBestPci = pickBestPci(row?.optimized);
        const baselinePciMetrics = pickPciMetrics(row?.baseline);
        const optimizedPciMetrics = pickPciMetrics(row?.optimized);
        const differencePciMetrics = {
          avg: toFiniteNumber(row?.difference?.diff_avg_pci),
          median: toFiniteNumber(row?.difference?.diff_median_pci),
          min: toFiniteNumber(row?.difference?.diff_min_pci),
          max: toFiniteNumber(row?.difference?.diff_max_pci),
        };
        const difference = pickDiffValue(row);
        const baselineBestOperator = pickBestOperator(row, "baseline");
        const optimizedBestOperator = pickBestOperator(row, "optimized");
        const resolvedBestOperator = isOptimizedView
          ? optimizedBestOperator
          : baselineBestOperator;
        const pciValue = isDeltaView
          ? (optimizedBestPci ?? baselineBestPci)
          : isOptimizedView ? optimizedBestPci : baselineBestPci;

        const displayValue = isPciView
          ? pciValue
          : isDeltaView
          ? Number.isFinite(difference)
            ? difference
            : null
          : isOptimizedView
            ? Number.isFinite(optimizedAvg)
              ? optimizedAvg
              : null
            : Number.isFinite(baselineAvg)
              ? baselineAvg
              : null;

        const rawBestOperator = String(resolvedBestOperator || "").trim();
        const normalizedBestOperator = normalizeProviderName(rawBestOperator) || null;
        const providerLabel = normalizedBestOperator || "Unknown";
        const color = isPciView
          ? (() => {
              const pciColor = Number.isFinite(pciValue)
                ? getRegisteredColor("pci", pciValue) || getPciColor(pciValue)
                : null;
              return pciColor ? hexToRgbaArray(pciColor, 190) : [107, 114, 128, 190];
            })()
          : isBestOperatorGridMode
          ? normalizedBestOperator
            ? hexToRgbaArray(getProviderColor(normalizedBestOperator), 190)
            : hexToRgbaArray(generateColorFromHash(providerLabel), 190)
          : resolveGridColor(
            displayValue,
            isDeltaView ? "delta" : selectedMetric,
            isDeltaView,
          );

        return {
          kind: "grid",
          id: String(row?.grid_id || `stored-grid-${idx}`),
          polygon: [
            [minLon, minLat],
            [maxLon, minLat],
            [maxLon, maxLat],
            [minLon, maxLat],
          ],
          value: Number.isFinite(displayValue) ? displayValue : null,
          pointCount:
            Number(row?.baseline?.point_count || 0) + Number(row?.optimized?.point_count || 0),
          sampleCount:
            Number(row?.baseline?.point_count || 0) + Number(row?.optimized?.point_count || 0),
          deltaCompare: isDeltaView,
          baselineAvg: Number.isFinite(baselineAvg) ? baselineAvg : null,
          optimizedAvg: Number.isFinite(optimizedAvg) ? optimizedAvg : null,
          baselinePciMetrics,
          optimizedPciMetrics,
          baselineBestPci,
          optimizedBestPci,
          pci: pciValue,
          best_pci: pciValue,
          differencePciMetrics,
          pciMetrics: isOptimizedView ? optimizedPciMetrics : baselinePciMetrics,
          difference: Number.isFinite(difference) ? difference : null,
          baselinePointCount: Number(row?.baseline?.point_count || 0),
          optimizedPointCount: Number(row?.optimized?.point_count || 0),
          baselineSampleCount: Number(row?.baseline?.point_count || 0),
          optimizedSampleCount: Number(row?.optimized?.point_count || 0),
          bestOperatorMode,
          baselineBestOperator,
          optimizedBestOperator,
          bestOperator: providerLabel,
          provider: providerLabel,
          colorByOperator: isBestOperatorGridMode,
          technology: row?.technology ?? row?.Technology ?? deltaGridApiState?.storedGridTechnology ?? storedGridTechnology ?? "ALL",
          lat: centerLat,
          lng: centerLon,
          color,
        };
      })
      .filter(Boolean);
    const visibleDeltaCells = renderedCells.filter(
      (cell) =>
        !cell.deltaCompare ||
        !Number.isFinite(cell.difference) ||
        Math.abs(cell.difference) > 1e-9,
    );

    const cellsByBounds = new Map();
    visibleDeltaCells.forEach((cell) => {
      const boundsKey = cell.polygon
        .flat()
        .map((value) => Number(value).toFixed(7))
        .join("|");
      const existing = cellsByBounds.get(boundsKey);
      if (!existing) {
        cellsByBounds.set(boundsKey, cell);
        return;
      }

      const existingHasValue = Number.isFinite(existing.value);
      const nextHasValue = Number.isFinite(cell.value);
      const existingSamples = Number(existing.sampleCount || existing.pointCount || 0);
      const nextSamples = Number(cell.sampleCount || cell.pointCount || 0);
      if (
        (!existingHasValue && nextHasValue) ||
        (existingHasValue === nextHasValue && nextSamples > existingSamples)
      ) {
        cellsByBounds.set(boundsKey, cell);
      }
    });

    return Array.from(cellsByBounds.values());
  }, [
    deltaGridApiState?.gridVisible,
    deltaGridApiState?.grids,
    deltaGridApiState?.storedGridVersion,
    deltaGridApiState?.gridSizeMeters,
    deltaGridApiState?.requestedGridSize,
    deltaGridApiState?.storedGridTechnology,
    selectedMetric,
    storedGridMetricMode,
    storedGridVersion,
    storedGridTechnology,
    sitePredictionVersion,
    lteGridSizeMeters,
    baseThresholds,
    effectiveGetMetricColorForLog,
  ]);

  const isFetchedStoredGridVisible = useMemo(
    () =>
      Boolean(deltaGridApiState?.gridVisible) &&
      storedDeltaGridCells.length > 0,
    [deltaGridApiState?.gridVisible, storedDeltaGridCells.length],
  );
  const isStoredGridOverlayVisible = useMemo(
    () => Boolean(isFetchedStoredGridVisible),
    [isFetchedStoredGridVisible],
  );
  const filteredStoredDeltaGridCells = useMemo(() => {
    if (!Array.isArray(storedDeltaGridCells) || storedDeltaGridCells.length === 0) {
      return EMPTY_LIST;
    }
    if (!siteLegendFilter?.value) {
      return storedDeltaGridCells;
    }

    const effectiveStoredGridVersion =
      deltaGridApiState?.storedGridVersion || storedGridVersion || sitePredictionVersion || "";

    return storedDeltaGridCells.filter((cell) =>
      matchesStoredGridSiteLegendFilter(
        cell,
        siteLegendFilter,
        siteLegendColorMode,
        effectiveStoredGridVersion,
      ),
    );
  }, [
    storedDeltaGridCells,
    siteLegendFilter,
    siteLegendColorMode,
    deltaGridApiState?.storedGridVersion,
    storedGridVersion,
    sitePredictionVersion,
  ]);

  const effectiveSiteFiltersForMap = siteFilters || DEFAULT_SITE_FILTERS;

  
  useEffect(() => {
    if (!isStoredGridOverlayVisible) {
      setBuildingBorderEnabled(false);
    }
  }, [isStoredGridOverlayVisible]);

  // Prediction overlays should preserve the user's log grid selection.
  const mapGridEnabled = Boolean(enableGrid);

  const {
    locations: predictionLocations,
    colorSettings: predictionColorSettings,
    loading: predictionLoading,
    error: predictionError,
    outcome: predictionOutcome,
    complete: predictionComplete,
    hasFetched: predictionHasFetched,
    hasData: predictionHasData,
    refetch: refetchPrediction,
  } = usePredictionData(
    projectId,
    selectedMetric,
    shouldFetchPredictionLogs,
  );

  const predictionDataUnavailable = useMemo(
    () =>
      Boolean(predictionHasFetched) &&
      !predictionLoading &&
      !predictionHasData,
    [predictionHasFetched, predictionLoading, predictionHasData],
  );

  useEffect(() => {
    if (!isDataPredictionMode || !predictionDataUnavailable) return;
    setDataToggle("sample");
  }, [isDataPredictionMode, predictionDataUnavailable]);

  const {
    locations: ltePredictionLocations,
    loading: ltePredictionLoading,
  } = useLtePrediction({
    projectId,
    siteId: selectedSites.join(","),
    metric: selectedMetric,
    sitePredictionVersion,
    enabled: shouldFetchLtePrediction,
    filterEnabled: false,
    polygons: EMPTY_POLYGONS,
  });

  const shouldFetchNeighbors = !hasPassedNeighborsForSelection && sessionIds.length > 0;

  const {
    dataset: fetchedNeighborDataset,
    loading: sessionNeighborLoading,
    error: sessionNeighborError,
    refetch: refetchSessionNeighbors,
  } = useSessionNeighbors(
    sessionIds,
    shouldFetchNeighbors,
    false,
    EMPTY_POLYGONS,
    300000,
    projectId,
  );

  const deferredNeighborDataset = useDeferredValue(fetchedNeighborDataset);
  const renderedNeighborDataset = useMemo(() => {
    if (deferredNeighborDataset.identity === fetchedNeighborDataset.identity) {
      return deferredNeighborDataset;
    }
    return {
      ...deferredNeighborDataset,
      rows: EMPTY_LIST,
      stats: null,
      identity: fetchedNeighborDataset.identity,
      complete: false,
    };
  }, [deferredNeighborDataset, fetchedNeighborDataset.identity]);

  const sessionNeighborData = hasPassedNeighborsForSelection
    ? passedNeighbors
    : renderedNeighborDataset.rows;
  const sessionNeighborStats = hasPassedNeighborsForSelection
    ? passedState?.neighborStats || null
    : renderedNeighborDataset.stats;

  const ioFallbackFromLogs = useMemo(
    () => buildIndoorOutdoorFromLogs(sampleLocations || EMPTY_LIST),
    [sampleLocations],
  );

   // data hook calling for subsession 
  const {
    sessions: subSessionData,
    summary: subSessionSummary,
    requestedSessionIds: subSessionRequestedIds,
    markers: subSessionMarkers,
    loading: subSessionLoading,
    error: subSessionError,
    refetch: refetchSubSessionAnalytics,
  } = useSubSessionAnalytics(sessionIds, showSubSession, projectId);

  const visibleSubSessionMarkers = useMemo(() => {
    if (subSessionTypeFilter === "all") return subSessionMarkers;

    return (Array.isArray(subSessionMarkers) ? subSessionMarkers : []).filter(
      (marker) => {
        const markerType = String(marker?.subSessionType ?? "").trim().toUpperCase();
        return subSessionTypeFilter === "CS"
          ? markerType === "2" || markerType === "CS"
          : markerType === "1" || markerType === "PS";
      },
    );
  }, [subSessionMarkers, subSessionTypeFilter]);

  useEffect(() => {
    if (!isSampleMode || sessionIds.length > 0) return;
    console.warn(
      "[UnifiedMap] Sample mode is active but no session IDs were resolved from URL/state/project. Sample and PCI APIs will not be called.",
      {
        querySessionParam,
        querySessionPairs: Array.from(searchParams.entries()).filter(([k, v]) =>
          k.toLowerCase().includes("session") && String(v ?? "").trim(),
        ),
        stateSessionParam,
        projectSessionParam,
        fallbackSessionParam,
      },
    );
  }, [
    isSampleMode,
    sessionIds,
    searchParams,
    querySessionParam,
    stateSessionParam,
    projectSessionParam,
    fallbackSessionParam,
  ]);

  const {
    siteData: rawSiteData,
    loading: siteLoading,
    error: siteError,
    outcome: siteOutcome,
    complete: siteComplete,
    refetch: refetchSites,
  } = useSiteData({
    enableSiteToggle,
    siteToggle,
    sitePredictionVersion,
    sitePredictionScenarioId,
    defaultBeamwidth: defaultSiteBeamwidth,
    projectId,
    sessionIds,
    autoFetch: true,
    filterEnabled: siteLayerPolygonFiltering,
    polygons: siteLayerPolygonFiltering ? rawFilteringPolygons : EMPTY_POLYGONS,
  });
  const handleDeleteSitePredictionScenario = useCallback(async (scenarioIdFromRow = null) => {
    const numericProjectId = Number(projectId);
    const numericScenario = Number(scenarioIdFromRow ?? sitePredictionScenarioId);
    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
      toast.error("Select a valid project before deleting scenario.");
      return;
    }
    if (!Number.isFinite(numericScenario) || numericScenario <= 0) {
      toast.error("Select a valid scenario to delete.");
      return;
    }

    const confirmed = window.confirm(
      `Delete Scenario ${numericScenario} for project ${numericProjectId}?`,
    );
    if (!confirmed) return;

    try {
      await sitePredictionApi.deleteScenario({
        ProjectId: numericProjectId,
        Scenario: numericScenario,
      });
      toast.success(`Scenario ${numericScenario} deleted.`);

      const response = await sitePredictionApi.getScenarios({ projectId: numericProjectId });
      const root = response?.data && typeof response.data === "object" ? response.data : response || {};
      const rows = Array.isArray(root?.Data)
        ? root.Data
        : Array.isArray(root?.data?.Data)
          ? root.data.Data
          : Array.isArray(root?.data)
            ? root.data
            : [];

      const options = rows
        .map((row) => ({
          scenario_id: Number(row?.scenario_id ?? row?.id ?? 0),
          status: String(row?.status || "").trim(),
        }))
        .filter(
          (row) =>
            Number.isFinite(row.scenario_id) &&
            row.scenario_id > 0 &&
            row.scenario_id !== numericScenario,
        )
        .sort((a, b) => a.scenario_id - b.scenario_id);
      const currentScenarioId = Number(sitePredictionScenarioId);
      const nextScenarioId =
        Number.isFinite(currentScenarioId) &&
        currentScenarioId > 0 &&
        currentScenarioId !== numericScenario &&
        options.some((option) => option.scenario_id === currentScenarioId)
          ? currentScenarioId
          : options.length > 0
            ? options[options.length - 1].scenario_id
            : null;

      setSitePredictionScenarioOptions(options);
      setSitePredictionScenarioId(nextScenarioId);
    } catch (error) {
      const message = String(error?.message || "").trim() || "Failed to delete site prediction scenario.";
      toast.error(message);
    }
  }, [projectId, sitePredictionScenarioId]);

  const siteData = rawSiteData || EMPTY_LIST;
  const {
    stats: neighborStats,
    loading: neighborLoading,
    refetch: refetchNeighbors,
  } = useNeighborCollisions({
    sessionIds,
    enabled: showNeighbors,
  });


  // Effect hooks for distance and IO — each with active guards to prevent stale state updates
  useEffect(() => {
    if (!sessionIds?.length) return;
    let active = true;
    const fetchDistance = async () => {
      try {
        const res = await mapViewApi.getDistanceSession({
          sessionIds: sessionIds.join(","),
        });
        if (active) setDistance(res?.TotalDistanceKm || null);
      } catch (error) { }
    };
    fetchDistance();
    return () => { active = false; };
  }, [sessionIds]);

  useEffect(() => {
    if (!sessionIds?.length) {
      setIndoor([]);
      setOutdoor([]);
      return;
    }
    let active = true;
    const fetchIO = async () => {
      try {
        const sessionCsv = sessionIds.join(",");
        const res = await mapViewApi.getIOAnalysis({
          SessionIds: sessionCsv,
        });

        const payload =
          res?.Data && typeof res.Data === "object"
            ? res.Data
            : res?.data && typeof res.data === "object"
              ? res.data
              : res;

        const indoorRows = Array.isArray(payload?.Indoor)
          ? payload.Indoor
          : Array.isArray(payload?.indoor)
            ? payload.indoor
            : [];
        const outdoorRows = Array.isArray(payload?.Outdoor)
          ? payload.Outdoor
          : Array.isArray(payload?.outdoor)
            ? payload.outdoor
            : [];

        if (active) {
          setIndoor(indoorRows);
          setOutdoor(outdoorRows);
        }
      } catch (error) {
        if (active) {
          setIndoor([]);
          setOutdoor([]);
        }
      }
    };
    fetchIO();
    return () => { active = false; };
  }, [sessionIds]);

  useEffect(() => {
    const hasIoApiData = (indoor?.length || 0) > 0 || (outdoor?.length || 0) > 0;
    if (hasIoApiData) return;

    if (
      (ioFallbackFromLogs.indoor?.length || 0) > 0 ||
      (ioFallbackFromLogs.outdoor?.length || 0) > 0
    ) {
      setIndoor(ioFallbackFromLogs.indoor);
      setOutdoor(ioFallbackFromLogs.outdoor);
    }
  }, [indoor, outdoor, ioFallbackFromLogs]);

  useEffect(() => {
    if (!isSampleMode) {
      setPciDistData(null);
      return;
    }

    if (!sessionKey) {
      setPciDistData(null);
      return;
    }

    const currentSessionIds = sessionKey.split(",").filter(Boolean);
    let active = true;
    const requestId = ++pciDistributionRequestRef.current;
    const controller = new AbortController();
    runPciDistributionRequest({
      sessionIds: currentSessionIds,
      signal: controller.signal,
      load: (ids, signal) => mapViewApi.getPciDistribution(ids, { signal }),
      isCurrent: () => active && requestId === pciDistributionRequestRef.current,
      onData: setPciDistData,
      onError: (error) => {
        setPciDistData(null);
        console.error("Failed to fetch PCI distribution", error);
      },
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [sessionKey, isSampleMode]);

  const shouldFetchDominanceDetails =
    isSampleMode &&
    Boolean(sessionKey) &&
    (dominanceThreshold !== null || coverageViolationThreshold !== null);

  const refetchDominanceDetails = useCallback(async () => {
    if (!isSampleMode) {
      setDominanceData([]);
      return;
    }

    if (!sessionKey) {
      setDominanceData([]);
      return;
    }

    const currentSessionIds = sessionKey.split(",").filter(Boolean);
    const requestId = ++dominanceRequestRef.current;

    try {
      const res = await mapViewApi.getDominanceDetails(currentSessionIds);
      if (requestId !== dominanceRequestRef.current) return;

      const payload = Array.isArray(res?.data)
        ? res.data
        : Array.isArray(res?.Data)
          ? res.Data
          : Array.isArray(res)
            ? res
            : [];
      const isSuccess =
        res?.success === true ||
        res?.Status === 1 ||
        Array.isArray(payload);

      if (isSuccess && Array.isArray(payload) && payload.length > 0) {
        setDominanceData(payload);
      } else {
        setDominanceData([]);
      }
    } catch (err) {
      if (requestId !== dominanceRequestRef.current) return;
      setDominanceData([]);
      console.error("Failed to fetch dominance details", err);
    }
  }, [sessionKey, isSampleMode]);

  useEffect(() => {
    if (!shouldFetchDominanceDetails) {
      setDominanceData([]);
      return;
    }

    refetchDominanceDetails();
  }, [
    shouldFetchDominanceDetails,
    refetchDominanceDetails,
    isSampleMode,
    sessionKey,
  ]);

  // ... (Rest of Derived State & Computations logic is same) ...
  const pciAppearanceByKey = useMemo(() => {
    const result = new Map();
    if (!pciDistData || typeof pciDistData !== "object") return result;
    Object.entries(pciDistData).forEach(([rawPci, pciGroup]) => {
      const key = normalizeKey(rawPci);
      if (!key || !pciGroup || typeof pciGroup !== "object") return;
      const totalWeight = Object.values(pciGroup).reduce(
        (sum, value) => sum + (parseFloat(value) || 0),
        0,
      );
      result.set(key, totalWeight * 100);
    });
    return result;
  }, [pciDistData]);

  const pciRange = useMemo(() => {
    const percentages = [...pciAppearanceByKey.values()].filter((v) =>
      Number.isFinite(v),
    );
    if (!percentages.length) {
      return { min: 0, max: 100 };
    }
    const min = Math.min(...percentages);
    const max = Math.max(...percentages);
    return {
      min: Number.isFinite(min) ? Math.floor(min) : 0,
      max: Number.isFinite(max) ? Math.ceil(max) : 100,
    };
  }, [pciAppearanceByKey]);

  const locations = useMemo(() => {
    if (!enableDataToggle && !enableSiteToggle) return [];
    let mainLogs = [];
    if (enableDataToggle) {
      mainLogs =
        dataToggle === "sample"
          ? sampleLocations || []
          : predictionLocations || [];
    } else if (enableSiteToggle && siteToggle === "sites-prediction") {
      mainLogs = predictionLocations || [];
    }

    if (!onlyInsidePolygons || !hasFilteringPolygons) return mainLogs;
    if (!filteringPolygonChecker) return mainLogs;
    return filterPointsInsidePolygons(mainLogs, filteringPolygonChecker);
  }, [
    enableDataToggle,
    enableSiteToggle,
    dataToggle,
    siteToggle,
    sampleLocations,
    predictionLocations,
    onlyInsidePolygons,
    hasFilteringPolygons,
    filteringPolygonChecker,
  ]);

  useEffect(() => {
    if (!sessionIds?.length || !Array.isArray(locations) || locations.length < 2) {
      setDurationTime([]);
      return;
    }
    setDurationTime(buildDurationRowsFromNetworkLogs(locations));
  }, [locations, sessionIds]);

 
  const isLoading =
    (shouldFetchSamples && sampleLoading) ||
    predictionLoading ||
    siteLoading ||
    neighborLoading ||
    polygonLoading ||
    areaLoading ||
    (shouldFetchNeighbors && sessionNeighborLoading);

  // Once the map has mounted for the first time, it must stay mounted.
  // Swapping it for a spinner on every later session/log switch (whenever
  // a query key change briefly empties locations/siteData while isLoading
  // is true) unmounts <GoogleMap>, its WebGL context and the deck.gl
  // overlay, then rebuilds all of it from scratch on the next load — which
  // is the root cause behind the WebGL-context churn, duplicate
  // useColorForLog() threshold fetches, and growing DOM node/listener
  // counts seen while profiling. The spinner should only ever gate the
  // genuine first load.
  const hasMountedMapRef = useRef(false);
  const showInitialMapSpinner = shouldShowInitialMapSpinner({
    isLoading: isLoading && !(shouldFetchSamples && (checkingSampleCache || fetchedSampleDataset.complete)),
    hasRows: (locations?.length || 0) > 0 || (fetchedSamples?.length || 0) > 0 || (siteData?.length || 0) > 0,
    hasMounted: hasMountedMapRef.current,
  });
  if (!showInitialMapSpinner && !(shouldFetchSamples && checkingSampleCache)) {
    hasMountedMapRef.current = true;
  }

  const mapDatasetIdentity = useMemo(
    () => JSON.stringify([projectId, (Array.isArray(sessionIds) ? sessionIds : []).map(String).sort(), dataToggle, isDataPredictionMode]),
    [projectId, sessionIds, dataToggle, isDataPredictionMode],
  );
  const activeDatasetComplete = isDataPredictionMode
    ? predictionComplete
    : shouldFetchSamples ? sampleComplete : true;
  const activeDatasetLoading = isDataPredictionMode ? predictionLoading : sampleLoading;
  const activeDatasetOutcome = isDataPredictionMode ? predictionOutcome : sampleOutcome;
  const activeDatasetRevision = isDataPredictionMode ? 0 : renderedSampleDataset.revision;

  useEffect(() => {
    if (!isRestoringFromStorage) return undefined;
    if (isLoading) return undefined;

    const timeoutId = window.setTimeout(() => {
      setIsRestoringFromStorage(false);
    }, 250);

    return () => window.clearTimeout(timeoutId);
  }, [isRestoringFromStorage, isLoading]);

  const error = sampleError || predictionError;
  const displayDataError = useMemo(
    () => sanitizeUnifiedMapError(error, "Failed to load map data."),
    [error],
  );
  const displaySiteError = useMemo(
    () => sanitizeUnifiedMapError(siteError?.message || siteError, "Failed to load site data."),
    [siteError],
  );

  const polygonFilteredNeighborData = useMemo(() => {
    const data = sessionNeighborData || [];
    if (!onlyInsidePolygons || !hasFilteringPolygons) return data;
    if (!filteringPolygonChecker) return data;
    return filterPointsInsidePolygons(data, filteringPolygonChecker);
  }, [
    sessionNeighborData,
    onlyInsidePolygons,
    hasFilteringPolygons,
    filteringPolygonChecker,
  ]);

  const shouldUsePredictionThresholds = useMemo(() => {
    if (enableDataToggle) return dataToggle === "prediction";
    return isSitePredictionMode;
  }, [enableDataToggle, dataToggle, isSitePredictionMode]);

  const technologyAwareThresholds = useMemo(
    () => resolveThresholdsForTechnologies(dataFilters?.technologies || []),
    [resolveThresholdsForTechnologies, dataFilters?.technologies],
  );

  const effectiveThresholds = useMemo(() => {
    if (!predictionColorSettings?.length || !shouldUsePredictionThresholds) {
      return technologyAwareThresholds;
    }

    const thresholdKey = getThresholdKey(selectedMetric);
    const normalizedPredictionThresholds = predictionColorSettings
      .map((s) => ({
        min: parseFloat(s.min),
        max: parseFloat(s.max),
        color: s.color,
      }))
      .filter((range) => Number.isFinite(range.min) && Number.isFinite(range.max))
      .sort((a, b) => a.min - b.min);

    if (!normalizedPredictionThresholds.length) return technologyAwareThresholds;

    return {
      ...technologyAwareThresholds,
      [thresholdKey]: normalizedPredictionThresholds,
    };
  }, [
    predictionColorSettings,
    selectedMetric,
    shouldUsePredictionThresholds,
    technologyAwareThresholds,
  ]);

  const {
    processedPolygons: bestNetworkPolygons,
    stats: bestNetworkStats,
    providerColors: bestNetworkProviderColors,
  } = useBestNetworkCalculation(
    locations,
    bestNetworkWeights,
    bestNetworkEnabled,
    bestNetworkOptions,
    areaData,
  );

  const dominanceByLogId = useMemo(() => {
    if (
      dominanceThreshold === null ||
      !dominanceData ||
      !Array.isArray(dominanceData)
    ) {
      return null;
    }
    const idMap = new Map();
    const limit = Math.abs(Number(dominanceThreshold));
    if (!Number.isFinite(limit)) return null;
    dominanceData.forEach((item) => {
      const logId = normalizeKey(
        item?.LogId ?? item?.log_id ?? item?.id ?? item?.Id,
      );
      const values = Array.isArray(item?.dominance) ? item.dominance : [];
      const countInRange = values.filter((val) => {
        const num = parseFloat(val);
        return Number.isFinite(num) && num >= -limit && num <= limit;
      }).length;
      if (countInRange > 0) {
        if (logId) {
          setLookupCount(idMap, `id:${logId}`, countInRange);
        }
        const coordKey = toCoordinateKey(item?.lat, item?.lon);
        if (coordKey) {
          setLookupCount(idMap, `coord:${coordKey}`, countInRange);
        }
      }
    });
    return idMap;
  }, [dominanceData, dominanceThreshold]);

  const coverageViolationByLogId = useMemo(() => {
    if (
      coverageViolationThreshold === null ||
      !dominanceData ||
      !Array.isArray(dominanceData)
    ) {
      return null;
    }
    const start = Number(coverageViolationThreshold);
    if (!Number.isFinite(start)) return null;
    const idMap = new Map();
    dominanceData.forEach((item) => {
      const logId = normalizeKey(
        item?.LogId ?? item?.log_id ?? item?.id ?? item?.Id,
      );
      const values = Array.isArray(item?.dominance) ? item.dominance : [];
      const rawDetails = Array.isArray(item?.dominanceDetails)
        ? item.dominanceDetails
        : Array.isArray(item?.coverageNeighbours)
          ? item.coverageNeighbours
          : [];
      const detailCandidates = rawDetails.length
        ? rawDetails
        : values.map((value) => ({ dominance: value }));
      const detailsInRange = detailCandidates
        .map((detail) => {
          const dominanceValue =
            detail?.dominance ??
            detail?.DominanceValue ??
            detail?.dominanceValue ??
            detail;
          const num = parseFloat(dominanceValue);
          if (!Number.isFinite(num) || num < start || num > 0) return null;
          return {
            dominance: num,
            primaryRsrp:
              detail?.primaryRsrp ??
              detail?.primary_rsrp ??
              detail?.PrimaryRsrp ??
              item?.primaryRsrp ??
              item?.primary_rsrp,
            neighbourPci:
              detail?.neighbourPci ??
              detail?.neighborPci ??
              detail?.neighbour_pci ??
              detail?.neighbor_pci ??
              detail?.NeighbourPci,
            neighbourRsrp:
              detail?.neighbourRsrp ??
              detail?.neighborRsrp ??
              detail?.neighbour_rsrp ??
              detail?.neighbor_rsrp ??
              detail?.NeighbourRsrp,
          };
        })
        .filter(Boolean);
      const countInRange = detailsInRange.length || values.filter((val) => {
        const num = parseFloat(val);
        return Number.isFinite(num) && num >= start && num <= 0;
      }).length;
      if (countInRange > 0) {
        const lookupValue = {
          count: countInRange,
          details: detailsInRange,
        };
        if (logId) {
          setLookupValue(idMap, `id:${logId}`, lookupValue);
        }
        const coordKey = toCoordinateKey(item?.lat, item?.lon);
        if (coordKey) {
          setLookupValue(idMap, `coord:${coordKey}`, lookupValue);
        }
      }
    });
    return idMap;
  }, [dominanceData, coverageViolationThreshold]);

  const filteredLocations = useMemo(() => {
    let result = [...(locations || [])];
    const activeCoverageFilters = Object.entries(coverageHoleFilters).filter(
      ([, config]) => config.enabled,
    );
    if (activeCoverageFilters.length > 0) {
      result = result.filter((loc) =>
        activeCoverageFilters.every(([metric, { threshold }]) => {
          const val = getMetricValueFromLog(loc, metric);
          const limit = Number.parseFloat(threshold);
          return Number.isFinite(val) && Number.isFinite(limit) && val < limit;
        }),
      );
    }
    const { providers, bands, technologies, cellIds, nodeIds, apps, indoorOutdoor } = dataFilters;
    if (providers?.length)
      result = result.filter((l) => {
        const providerName = getProviderDisplayName(l);
        return providerName ? providers.includes(providerName) : false;
      });
    if (bands?.length)
      result = result.filter((l) => bands.includes(String(l.band)));
    if (technologies?.length)
      result = result.filter((l) =>
        technologies.includes(
          normalizeTechName(
            l?.technology ?? l?.networkType ?? l?.network ?? "",
            l?.band ?? l?.Band,
          ),
        ),
      );
    if (cellIds?.length)
      result = result.filter((l) =>
        cellIds.includes(String(l?.cell_id ?? l?.cellId ?? l?.CellId ?? "").trim()),
      );
    if (nodeIds?.length)
      result = result.filter((l) =>
        nodeIds.includes(String(l?.node_id ?? l?.nodeId ?? l?.nodeb_id ?? l?.nodebId ?? l?.nodebid ?? l?.node_b_id ?? l?.NodeBId ?? "").trim()),
      );
    if (apps?.length)
      result = result.filter((l) => locationMatchesSelectedApps(l, apps));
    if (indoorOutdoor?.length > 0) {
      const lowerFilters = indoorOutdoor.map((v) => v.toLowerCase());
      result = result.filter(
        (l) => lowerFilters.includes(formatIndoorOutdoorValue(l?.indoor_outdoor)),
      );
    }
    const excludedMetricValue = Number.parseFloat(dataFilters?.excludedMetricValue);
    if (Number.isFinite(excludedMetricValue)) {
      result = result.filter(
        (loc) => Number(colorBy === "mac_detail"
          ? getMacDetailValueFromLog(loc, selectedMetric)
          : getMetricValueFromLog(loc, selectedMetric)) !== excludedMetricValue,
      );
    }
    if (isSampleMode && pciThreshold > 0) {
      let pciLookup = pciAppearanceByKey;
      if (pciLookup.size === 0 && result.length > 0) {
        const total = result.length;
        const counts = new Map();
        result.forEach((loc) => {
          const key = getLocationPciKey(loc);
          if (!key) return;
          counts.set(key, (counts.get(key) || 0) + 1);
        });
        pciLookup = new Map();
        counts.forEach((count, key) => {
          pciLookup.set(key, (count / total) * 100);
        });
      }
      result = result.filter((loc) => {
        const logPci = getLocationPciKey(loc);
        if (!logPci) return true;
        const totalPercentage = pciLookup.get(logPci);
        if (totalPercentage !== undefined) {
          return totalPercentage >= pciThreshold;
        }
        return true;
      });
    }
    if (
      isSampleMode &&
      dominanceThreshold !== null &&
      dominanceByLogId instanceof Map
    ) {
      result = result
        .filter((loc) => {
          const count = getLookupCountForLocation(loc, dominanceByLogId);
          return Number.isFinite(count) && count > 0;
        })
        .map((loc) => ({
          ...loc,
          dominance: getLookupCountForLocation(loc, dominanceByLogId),
        }));
    }
    if (
      isSampleMode &&
      coverageViolationThreshold !== null &&
      coverageViolationByLogId instanceof Map
    ) {
      result = result
        .filter((loc) => {
          const count = getLookupCountForLocation(loc, coverageViolationByLogId);
          return Number.isFinite(count) && count > 0;
        })
        .map((loc) => {
          const count = getLookupCountForLocation(loc, coverageViolationByLogId);
          const coverageViolationNeighbors = getLookupDetailsForLocation(
            loc,
            coverageViolationByLogId,
          );
          const strongestViolation = coverageViolationNeighbors
            .map((neighbor) => Number.parseFloat(neighbor?.dominance))
            .filter(Number.isFinite)
            .sort((a, b) => a - b)[0];

          return {
            ...loc,
            coverage_violation: Number.isFinite(strongestViolation)
              ? strongestViolation
              : count,
            coverage_violation_count: count,
            coverageViolationNeighbors,
          };
        });
    }
    return result;
  }, [
    locations,
    coverageHoleFilters,
    dataFilters,
    isSampleMode,
    pciAppearanceByKey,
    pciThreshold,
    dominanceByLogId,
    dominanceThreshold,
    coverageViolationByLogId,
    coverageViolationThreshold,
    selectedMetric,
  ]);

  const preDrawingDisplayLocations = useMemo(() => {
    let prioritized = filteredLocations;
    if (Array.isArray(highlightedLogs)) {
      if (highlightedLogs.length === 0) {
        prioritized = filteredLocations;
      } else {
        const allowedKeys = new Set(
          (filteredLocations || [])
            .map(getLocationIdentityKey)
            .filter(Boolean),
        );
        prioritized = highlightedLogs.filter((loc) => {
          const key = getLocationIdentityKey(loc);
          return key ? allowedKeys.has(key) : true;
        });
      }
    }
    if (!onlyInsidePolygons || !hasFilteringPolygons) return prioritized;
    if (!filteringPolygonChecker) return prioritized;
    return filterPointsInsidePolygons(prioritized, filteringPolygonChecker);
  }, [
    highlightedLogs,
    filteredLocations,
    onlyInsidePolygons,
    hasFilteringPolygons,
    filteringPolygonChecker,
  ]);

  const finalDisplayLocations = useMemo(() => {
    const base = drawnPoints !== null ? drawnPoints : preDrawingDisplayLocations;
    if (!Array.isArray(generatedMapLogs) || generatedMapLogs.length === 0) return base;
    return [...(base || []), ...generatedMapLogs];
  }, [drawnPoints, generatedMapLogs, preDrawingDisplayLocations]);

  const mapEventDisplayLocations = useMemo(() => {
    if (!Array.isArray(finalDisplayLocations) || finalDisplayLocations.length === 0) {
      return EMPTY_LIST;
    }
    return finalDisplayLocations.filter(shouldRenderLogOnMap);
  }, [finalDisplayLocations]);

  // Deferred so filter clicks paint the sidebar/legend immediately; the
  // expensive raster/grid rebuild (generateGridCellsOptimized, grid
  // aggregation) then runs as a lower-priority, interruptible update.
  // Defer coordinates and their completion metadata as one value. Deferring
  // these independently can let a sampling worker see old coordinates with a
  // new dataset revision/completion flag.
  const mapDisplayDataset = useMemo(() => ({
    rows: mapEventDisplayLocations,
    identity: mapDatasetIdentity,
    revision: activeDatasetRevision,
    complete: activeDatasetComplete,
  }), [
    mapEventDisplayLocations,
    mapDatasetIdentity,
    activeDatasetRevision,
    activeDatasetComplete,
  ]);
  const deferredMapDisplayDataset = useDeferredValue(mapDisplayDataset);
  const renderedMapDisplayDataset = useMemo(() => {
    if (deferredMapDisplayDataset.identity === mapDatasetIdentity) {
      return deferredMapDisplayDataset;
    }
    return {
      rows: EMPTY_LIST,
      identity: mapDatasetIdentity,
      revision: activeDatasetRevision,
      complete: false,
    };
  }, [deferredMapDisplayDataset, mapDatasetIdentity, activeDatasetRevision]);
  const deferredGridDisplayLocations = renderedMapDisplayDataset.rows;
  const deferredGridFilteredLocations = useDeferredValue(filteredLocations);

  const renderedLegendFilteredLocations = useMemo(() => {
    const baseLocations = Array.isArray(finalDisplayLocations)
      ? finalDisplayLocations
      : EMPTY_LIST;
    const activeLegendFilters = getLegendFilterItems(legendFilter);

    if (!activeLegendFilters.length) return baseLocations;

    return baseLocations.filter((log) =>
      activeLegendFilters.some((filter) => matchesUnifiedLegendFilter(log, filter)),
    );
  }, [finalDisplayLocations, legendFilter]);

  const availableFilterOptions = useMemo(() => {
    const providers = new Set();
    const bands = new Set();
    const technologies = new Set();
    const technologyRawValues = new Map();
    const cellIds = new Set();
    const nodeIds = new Set();
    const apps = new Set();
    const macDetailFields = new Set();
    const invalidMacDetailFields = new Set();
    const wifiMetricKeys = new Set();
    let wifiRowCount = 0;
    let cellularRowCount = 0;
    const wifiMetricFields = {
      rsrp: ["wifi_rssi_dbm", "wifiRssiDbm", "wifi_rssi", "rssi", "signal_value", "level"],
      dl_thpt: ["dl_tpt", "dl_thpt", "dl_rpt"],
      ul_thpt: ["ul_tpt", "ul_thpt", "ul_rpt"],
      wifi_frequency: ["wifi_frequency", "wifi_frequency_mhz", "wifiFrequencyMhz"],
      wifi_channel: ["wifi_channel", "wifiChannel", "channel", "channel_number"],
    };

    // Keep log technology choices available regardless of active map filters.
    (locations || []).forEach((loc) => {
      const logType = getNetworkLogType(loc);
      if (logType === "wifi") {
        wifiRowCount += 1;
        Object.entries(wifiMetricFields).forEach(([metricKey, fieldNames]) => {
          if (fieldNames.some((field) => {
            const value = loc?.[field];
            return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
          })) {
            wifiMetricKeys.add(metricKey);
          }
        });
      } else if (logType === "cellular") {
        cellularRowCount += 1;
      }

      const rawTechnology = String(
        loc?.technology ?? loc?.networkType ?? loc?.network ?? "",
      ).trim();
      const technologyName = normalizeTechName(
        rawTechnology,
        loc?.band ?? loc?.Band,
      );
      if (technologyName && !isUnknownOption(technologyName)) {
        technologies.add(technologyName);
        if (rawTechnology) {
          if (!technologyRawValues.has(technologyName)) {
            technologyRawValues.set(technologyName, new Set());
          }
          technologyRawValues.get(technologyName).add(rawTechnology);
        }
      }
    });

    (renderedLegendFilteredLocations || []).forEach((loc) => {
      if (loc?.extra_fields && typeof loc.extra_fields === "object") {
        Object.keys(loc.extra_fields).forEach((key) => {
          const fieldName = String(key).toLowerCase();
          const value = loc.extra_fields[key];
          const normalizedValue = typeof value === "string"
            ? value.trim().replace(/[\[\],]/g, " ").replace(/\s+/g, " ").trim()
            : "";
          const isObjectPlaceholder = /^object(?: object)*$/i.test(normalizedValue);

          if ((value !== null && typeof value === "object") || isObjectPlaceholder) {
            invalidMacDetailFields.add(key);
            macDetailFields.delete(key);
            return;
          }

          if (
            !invalidMacDetailFields.has(key) &&
            !HIDDEN_MAC_DETAIL_FIELDS.has(fieldName)
          ) {
            macDetailFields.add(key);
          }
        });
      }
      const providerName = getProviderDisplayName(loc);
      if (providerName && !isUnknownOption(providerName)) {
        providers.add(providerName);
      }
      if (loc.band) {
        const norm = normalizeBandName(loc.band);
        if (norm && norm !== "Unknown") bands.add(norm);
      }
      const cellId = String(
        loc?.cell_id ?? loc?.cellId ?? loc?.CellId ?? "",
      ).trim();
      if (cellId && !isUnknownOption(cellId)) {
        cellIds.add(cellId);
      }
      const nodeId = String(
        loc?.node_id ?? loc?.nodeId ?? loc?.nodeb_id ?? loc?.nodebId ?? loc?.nodebid ?? loc?.node_b_id ?? loc?.NodeBId ?? "",
      ).trim();
      if (nodeId && !isUnknownOption(nodeId)) {
        nodeIds.add(nodeId);
      }
      splitAppNames(
        loc?.apps ??
          loc?.app ??
          loc?.appName ??
          loc?.AppName ??
          loc?.application ??
          loc?.Application,
      ).forEach((app) => {
        if (!isUnknownOption(app)) apps.add(app);
      });
    });

    (polygonFilteredNeighborData || []).forEach((n) => {
      const providerName = normalizeProviderName(n?.provider ?? "");
      if (providerName && !isUnknownOption(providerName)) {
        providers.add(providerName);
      }
    });

    return {
      providers: [...providers].sort(),
      bands: [...bands].sort((a, b) => {
        const numA = parseInt(a.replace(/\D/g, "")) || 0;
        const numB = parseInt(b.replace(/\D/g, "")) || 0;
        return numA - numB;
      }),
      technologies: [...technologies].sort(),
      technologyRawValues: Object.fromEntries(
        [...technologyRawValues].map(([label, values]) => [label, [...values]]),
      ),
      networkMode: wifiRowCount > 0 && cellularRowCount === 0
        ? "wifi"
        : cellularRowCount > 0 && wifiRowCount === 0
          ? "cellular"
          : wifiRowCount > 0 && cellularRowCount > 0
            ? "mixed"
            : "unknown",
      wifiMetricKeys: [...wifiMetricKeys],
      cellIds: [...cellIds].sort((a, b) => {
        const numA = Number(a);
        const numB = Number(b);
        if (Number.isFinite(numA) && Number.isFinite(numB)) return numA - numB;
        return a.localeCompare(b);
      }),
      nodeIds: [...nodeIds].sort((a, b) => {
        const numA = Number(a);
        const numB = Number(b);
        if (Number.isFinite(numA) && Number.isFinite(numB)) return numA - numB;
        return a.localeCompare(b);
      }),
      apps: [...apps].sort((a, b) => a.localeCompare(b)),
      macDetailFields: [...macDetailFields].sort((a, b) => a.localeCompare(b)),
    };
  }, [locations, renderedLegendFilteredLocations, polygonFilteredNeighborData]);
  const effectiveGridColorBy = useMemo(() => colorBy, [colorBy]);

  // Filtered grids feed analytics, the open sidebar, and polygon-color fallbacks.
  // Stored-grid mode only needs log-grid data for the open sidebar's log summary.
  const needsFilteredGrid = showAnalytics || isSideOpen || (
    (showPolygons || buildingBorderEnabled || areaEnabled) &&
    renderedGridLegendLogs.length === 0
  );
  const { displayData: gridDisplayData, filteredData: gridFilteredData } = useUnifiedGridViewDataPair({
    enabled: mapGridEnabled || (enableGrid && isSideOpen),
    displayLocations: deferredGridDisplayLocations,
    filteredLocations: deferredGridFilteredLocations,
    filteredEnabled: needsFilteredGrid,
    selectedMetric,
    colorBy: effectiveGridColorBy,
    gridSizeMeters,
    aggregationMethod: normalizedLteGridAggregationMethod,
  });

  const isUnifiedGridView = useMemo(
    () => Boolean(mapGridEnabled),
    [mapGridEnabled],
  );

  

  const lteLayerLocations = useMemo(() => {
    const baseLocations = Array.isArray(ltePredictionLocations)
      ? ltePredictionLocations
      : EMPTY_LIST;
    const sectorPoints = Array.isArray(sectorPredictionGridPoints)
      ? sectorPredictionGridPoints
      : EMPTY_LIST;

    if (isDataPredictionMode) return finalDisplayLocations || EMPTY_LIST;
    if (lteGridEnabled && sectorPoints.length > 0) {
      return sectorPoints;
    }

    if (isDeltaSiteGridMode) {
      // Delta grid compares baseline vs optimized from sector prediction points.
      if (isDeltaGridCompleteMode) {
        return sectorPoints;
      }

      if (!Array.isArray(selectedSites) || selectedSites.length === 0) {
        return sectorPoints;
      }

      const selectedSiteSet = new Set(
        selectedSites.map((siteId) => String(siteId || "").trim()).filter(Boolean),
      );
      if (selectedSiteSet.size === 0) return sectorPoints;

      const filtered = sectorPoints.filter((point) => {
        const rowSiteId = String(point?.siteId ?? point?.site_id ?? point?.site ?? "").trim();
        return rowSiteId && selectedSiteSet.has(rowSiteId);
      });
      return filtered.length > 0 ? filtered : sectorPoints;
    }

    if (!enableSiteToggle || sectorPoints.length === 0) {
      return baseLocations;
    }

    const merged = [...baseLocations, ...sectorPoints];
    const seen = new Set();
    return merged.filter((point) => {
      const key = [
        Number(point?.lat ?? point?.latitude).toFixed(6),
        Number(point?.lng ?? point?.lon ?? point?.longitude).toFixed(6),
        Number.isFinite(Number(point?.value)) ? Number(point.value).toFixed(2) : "na",
        String(point?.siteId ?? point?.site_id ?? "").trim(),
        String(point?.deltaVariant ?? point?.delta_variant ?? "").trim().toLowerCase(),
      ].join("|");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [
    enableSiteToggle,
    finalDisplayLocations,
    isDataPredictionMode,
    isDeltaGridCompleteMode,
    isDeltaSiteGridMode,
    lteGridEnabled,
    ltePredictionLocations,
    selectedSites,
    sectorPredictionGridPoints,
  ]);

  const legendLogs = useMemo(() => {
    const shouldRenderDataCircles =
      enableDataToggle || (enableSiteToggle && siteToggle === "sites-prediction");
    const shouldRenderLtePredictionLayer =
      isDataPredictionMode ||
      lteGridEnabled ||
      isStoredGridOverlayVisible ||
      (enableSiteToggle && selectedSites.length > 0) ||
      sectorPredictionGridPoints.length > 0;

    if (isStoredGridOverlayVisible) {
      const selectedMetricKey = String(selectedMetric || "rsrp").trim().toLowerCase();
      const normalizedVersion = String(
        deltaGridApiState?.storedGridVersion || storedGridVersion || sitePredictionVersion || "",
      )
        .trim()
        .toLowerCase();
      const isDeltaView = normalizedVersion === "delta";
      const isOptimizedView =
        normalizedVersion === "updated" ||
        normalizedVersion === "optimized" ||
        normalizedVersion === "optimised";

      return filteredStoredDeltaGridCells.map((cell) => {
        const deltaValue = Number(cell?.difference);
        const deltaClass = isDeltaView
          ? Number.isFinite(deltaValue)
            ? deltaValue > 0
              ? "upgraded"
              : deltaValue < 0
                ? "degraded"
                : "no_change"
            : "unknown"
          : isOptimizedView
            ? "optimized"
            : "baseline";

        return {
          id: cell.id,
          lat: cell.lat,
          lng: cell.lng,
          provider: String(cell.provider || cell.bestOperator || "Unknown").trim() || "Unknown",
          bestOperator:
            String(cell.bestOperator || cell.provider || "Unknown").trim() || "Unknown",
          delta: cell.difference,
          difference: cell.difference,
          value: Number.isFinite(cell.value) ? cell.value : null,
          metric_value: Number.isFinite(cell.value) ? cell.value : null,
          rsrp: Number.isFinite(cell.value) ? cell.value : null,
          pci: cell?.pci ?? cell?.PCI ?? cell?.Pci ?? cell?.best_pci ?? cell?.bestPci ?? null,
          best_pci: cell?.best_pci ?? cell?.bestPci ?? cell?.pci ?? cell?.PCI ?? null,
          [selectedMetricKey]: Number.isFinite(cell.value) ? cell.value : null,
          deltaVariant: deltaClass,
          delta_class: deltaClass,
        };
      });
    }

    if (isUnifiedGridView) {
      return renderedGridLegendLogs.length > 0
        ? renderedGridLegendLogs
        : gridDisplayData.gridLocations || EMPTY_LIST;
    }

    // Keep the normal logs legend while sample logs are still drawn, even if
    // the site layer also renders markers/sectors.
    if (enableDataToggle && !isDataPredictionMode) {
      return finalDisplayLocations || EMPTY_LIST;
    }

    // Legend should represent only map-drawn data/grid layers (not site marker/sector layer).
    if (shouldRenderLtePredictionLayer) {
      return lteLayerLocations || EMPTY_LIST;
    }

    if (shouldRenderDataCircles) {
      return finalDisplayLocations || EMPTY_LIST;
    }

    return EMPTY_LIST;
  }, [
    enableDataToggle,
    enableSiteToggle,
    siteToggle,
    isDataPredictionMode,
    lteGridEnabled,
    selectedSites,
    sectorPredictionGridPoints.length,
    lteLayerLocations,
    finalDisplayLocations,
    isUnifiedGridView,
    gridDisplayData.gridLocations,
    renderedGridLegendLogs,
    isStoredGridOverlayVisible,
    filteredStoredDeltaGridCells,
    deltaGridApiState?.storedGridVersion,
    storedGridVersion,
    sitePredictionVersion,
    selectedMetric,
  ]);

  const analyticsPanelLocations = useMemo(
    () =>
      isStoredGridOverlayVisible
        ? legendLogs
        : isUnifiedGridView
          ? gridDisplayData.gridLocations
          : finalDisplayLocations,
    [isStoredGridOverlayVisible, isUnifiedGridView, legendLogs, gridDisplayData.gridLocations, finalDisplayLocations],
  );

  const analyticsPanelFilteredLocations = useMemo(
    () =>
      isStoredGridOverlayVisible
        ? legendLogs
        : isUnifiedGridView
          ? gridFilteredData.gridLocations
          : filteredLocations,
    [isStoredGridOverlayVisible, isUnifiedGridView, legendLogs, gridFilteredData.gridLocations, filteredLocations],
  );
  const deferredAnalyticsPanelLocations = useDeferredValue(analyticsPanelLocations);
  const deferredAnalyticsPanelFilteredLocations = useDeferredValue(
    analyticsPanelFilteredLocations,
  );
  const deferredRawAnalyticsLocations = useDeferredValue(finalDisplayLocations);
  const deferredRawAnalyticsFilteredLocations = useDeferredValue(filteredLocations);

  const legendSelectedMetric = useMemo(
    () => {
      const predictionPciView =
        !isStoredGridOverlayVisible &&
        (isDataPredictionMode ||
          lteGridEnabled ||
          (enableSiteToggle && selectedSites.length > 0) ||
          sectorPredictionGridPoints.length > 0) &&
        String(selectedMetric || "").trim().toLowerCase() === "pci";
      if (predictionPciView || ["pci", "best_pci"].includes(String(selectedMetric || "").trim().toLowerCase())) return "best_pci";
      if (!isStoredGridOverlayVisible) return selectedMetric;
      const normalizedVersion = String(
        deltaGridApiState?.storedGridVersion || storedGridVersion || sitePredictionVersion || "",
      )
        .trim()
        .toLowerCase();
      return normalizedVersion === "delta" ? "delta" : selectedMetric;
    },
    [
      isStoredGridOverlayVisible,
      isDataPredictionMode,
      lteGridEnabled,
      enableSiteToggle,
      selectedSites,
      sectorPredictionGridPoints.length,
      selectedMetric,
      sitePredictionVersion,
      storedGridVersion,
      deltaGridApiState?.storedGridVersion,
    ],
  );
  const legendColorBy = useMemo(() => {
    const predictionPciView =
      !isStoredGridOverlayVisible &&
      (isDataPredictionMode ||
        lteGridEnabled ||
        (enableSiteToggle && selectedSites.length > 0) ||
        sectorPredictionGridPoints.length > 0) &&
      ["pci", "best_pci"].includes(String(selectedMetric || "").trim().toLowerCase());
      if (predictionPciView || ["pci", "best_pci"].includes(String(selectedMetric || "").trim().toLowerCase())) return null;
    const isBestOperatorGridMode =
      ["best_operator", "operator_min", "operator_max"].includes(
        String(storedGridMetricMode || "").trim().toLowerCase(),
      );
    if (isStoredGridOverlayVisible && isBestOperatorGridMode) return "provider";
    if (!effectiveGridColorBy && String(selectedMetric || "").trim().toLowerCase() === "nodebid") {
      return "nodebid";
    }
    return effectiveGridColorBy;
  }, [
    isStoredGridOverlayVisible,
    storedGridMetricMode,
    effectiveGridColorBy,
    selectedMetric,
    isDataPredictionMode,
    lteGridEnabled,
    enableSiteToggle,
    selectedSites,
    sectorPredictionGridPoints.length,
  ]);

  const handoverEligibleLogs = useMemo(
    () => (renderedLegendFilteredLocations || []).filter(shouldRenderLogOnMap),
    [renderedLegendFilteredLocations],
  );

  const orderedDriveLogs = useMemo(
    () => buildOrderedDriveLogs(locations || EMPTY_LIST),
    [locations],
  );

  const baseHandoverTransitions = useMemo(() => {
    if (!orderedDriveLogs.length) {
      return {
        technologyTransitions: [],
        bandTransitions: [],
        pciTransitions: [],
      };
    }

    // Build once from the complete raw log sequence. Active data/legend
    // filters are applied to the resulting transition list below.
    return buildHandoverTransitionsFromOrdered(orderedDriveLogs, {
      neighborLogs: polygonFilteredNeighborData,
    });
  }, [
    orderedDriveLogs,
    polygonFilteredNeighborData,
  ]);

  const visibleHandoverLogKeys = useMemo(() => {
    const keys = new Set();
    (handoverEligibleLogs || []).forEach((log) => {
      const idKey = getLocationIdKey(log);
      if (idKey) keys.add(`id:${idKey}`);
      const coordinateKey = getLocationCoordinateKey(log);
      if (coordinateKey) keys.add(`coord:${coordinateKey}`);
    });
    return keys;
  }, [handoverEligibleLogs]);

  const filterHandoverTransitionsToVisibleLogs = useCallback(
    (transitions = []) => transitions.filter((transition) => {
      const endpointKeys = [
        transition?.sequenceLogId
          ? `id:${normalizeKey(transition.sequenceLogId)}`
          : null,
        transition?.previousSequenceLogId
          ? `id:${normalizeKey(transition.previousSequenceLogId)}`
          : null,
        Number.isFinite(Number(transition?.lat)) && Number.isFinite(Number(transition?.lng))
          ? `coord:${toCoordinateKey(transition.lat, transition.lng)}`
          : null,
        Number.isFinite(Number(transition?.fromLat)) && Number.isFinite(Number(transition?.fromLng))
          ? `coord:${toCoordinateKey(transition.fromLat, transition.fromLng)}`
          : null,
      ].filter(Boolean);
      return endpointKeys.length > 0 && endpointKeys.every((key) => visibleHandoverLogKeys.has(key));
    }),
    [visibleHandoverLogKeys],
  );

  const [handoverTargetObservations, setHandoverTargetObservations] = useState(
    () => new Map(),
  );

  useEffect(() => {
    const allTransitions = [
      ...(techHandOver ? baseHandoverTransitions.technologyTransitions || [] : []),
      ...(bandHandover ? baseHandoverTransitions.bandTransitions || [] : []),
      ...(pciHandover ? baseHandoverTransitions.pciTransitions || [] : []),
    ];
    const descriptorsByKey = new Map();

    allTransitions.forEach((transition) => {
      const sessionId = Number(transition?.sessionGroup ?? transition?.session_id);
      const sourcePci = String(transition?.pci ?? "").trim();
      const targetPci = String(transition?.nextPci ?? "").trim();
      const timestampMs = Number(transition?.sequenceTimestamp);
      const fallbackTimestampMs = Date.parse(String(transition?.timestamp ?? ""));
      const effectiveTimestampMs = Number.isFinite(timestampMs)
        ? timestampMs
        : fallbackTimestampMs;
      const rawTimestamp = String(transition?.timestamp ?? "").trim();
      if (
        !Number.isFinite(sessionId) ||
        sessionId <= 0 ||
        !sourcePci ||
        !targetPci ||
        !Number.isFinite(effectiveTimestampMs)
      ) {
        return;
      }

      const observationKey = getHandoverObservationKey(transition);
      if (!descriptorsByKey.has(observationKey)) {
        descriptorsByKey.set(observationKey, {
          observation_key: observationKey,
          session_id: sessionId,
          source_pci: sourcePci,
          target_pci: targetPci,
          source_earfcn: String(transition?.fromFrequency ?? "").trim(),
          target_earfcn: String(transition?.toFrequency ?? "").trim(),
          // Keep the database wall-clock value when available. Converting an
          // offset-less DB timestamp to UTC shifts the neighbour lookup window.
          timestamp: rawTimestamp || new Date(effectiveTimestampMs).toISOString(),
        });
      }
    });

    const descriptors = Array.from(descriptorsByKey.values()).slice(0, 5000);
    if (!descriptors.length) {
      setHandoverTargetObservations(new Map());
      return undefined;
    }

    const controller = new AbortController();
    setHandoverTargetObservations(new Map());
    mapViewApi.getHandoverTargetObservations({
      sessionIds,
      project_id: projectId,
      transitions: descriptors,
      lookbackSeconds: 30,
      lookaheadSeconds: 30,
      signal: controller.signal,
    }).then((response) => {
      if (controller.signal.aborted) return;
      const rows = response?.Data ?? response?.data ?? [];
      setHandoverTargetObservations(
        new Map(
          (Array.isArray(rows) ? rows : [])
            .filter((row) => row?.observation_key)
            .map((row) => [String(row.observation_key), row]),
        ),
      );
    }).catch((error) => {
      if (controller.signal.aborted) return;
      console.warn("Handover target observation lookup failed:", error?.message || error);
    });

    return () => controller.abort();
  }, [
    baseHandoverTransitions,
    bandHandover,
    pciHandover,
    projectId,
    sessionIds,
    techHandOver,
  ]);

  const {
    technologyTransitions,
    bandTransitions,
    pciTransitions,
  } = useMemo(() => {
    const enrichTransitions = (transitions = []) => transitions.map((transition) => {
      const observation = handoverTargetObservations.get(
        getHandoverObservationKey(transition),
      );
      if (!observation) return transition;
      return {
        ...transition,
        targetSeenAsNeighbor: observation.observed === true,
        forwardNeighborObserved: observation.forward_observed === true,
        reverseNeighborObserved: observation.reverse_observed === true,
        neighborRelation: observation.neighbour_relation ?? "not_observed",
        neighborObservedDirection: observation.observed_direction ?? "none",
        targetNeighborTimestamp: observation.observed_at ?? null,
        reverseNeighborTimestamp: observation.reverse_observed_at ?? null,
        targetNeighborRsrp: observation.rsrp ?? null,
        forwardNeighborRsrp:
          observation.forward_neighbour_rsrp ?? observation.rsrp ?? null,
        reverseNeighborRsrp: observation.reverse_neighbour_rsrp ?? null,
        targetNeighborRsrq: observation.rsrq ?? null,
        targetNeighborSinr: observation.sinr ?? null,
        targetNeighborEarfcn: observation.earfcn ?? null,
        targetNeighborNodebId: observation.nodeb_id ?? null,
        targetNeighborCellId: observation.cell_id ?? null,
      };
    });

    return {
      technologyTransitions: enrichTransitions(baseHandoverTransitions.technologyTransitions),
      bandTransitions: enrichTransitions(baseHandoverTransitions.bandTransitions),
      pciTransitions: enrichTransitions(baseHandoverTransitions.pciTransitions),
    };
  }, [baseHandoverTransitions, handoverTargetObservations]);

  // From-to pairs selected in the handover legend; empty list = show all of that type.
  const [handoverLegendSelectedPairs, setHandoverLegendSelectedPairs] = useState(
    EMPTY_HANDOVER_LEGEND_SELECTION,
  );

  const handleHandoverLegendPairToggle = useCallback((type, pair) => {
    setHandoverLegendSelectedPairs((prev) => {
      const current = Array.isArray(prev[type]) ? prev[type] : [];
      const next = current.includes(pair)
        ? current.filter((value) => value !== pair)
        : [...current, pair];
      return { ...prev, [type]: next };
    });
  }, []);

  const handleHandoverLegendTypeClear = useCallback((type) => {
    setHandoverLegendSelectedPairs((prev) =>
      Array.isArray(prev[type]) && prev[type].length > 0
        ? { ...prev, [type]: [] }
        : prev,
    );
  }, []);

  // Drop selections whose pair no longer exists (e.g. sessions or filters changed),
  // so a stale selection can't silently hide every marker.
  useEffect(() => {
    setHandoverLegendSelectedPairs((prev) => {
      const pruneType = (transitions, selected) => {
        if (!Array.isArray(selected) || selected.length === 0) return selected || [];
        const available = new Set(transitions.map(getHandoverPairLabel));
        return selected.filter((pair) => available.has(pair));
      };

      const technology = pruneType(technologyTransitions, prev.technology);
      const band = pruneType(bandTransitions, prev.band);
      const pci = pruneType(pciTransitions, prev.pci);

      if (
        technology.length === (prev.technology?.length || 0) &&
        band.length === (prev.band?.length || 0) &&
        pci.length === (prev.pci?.length || 0)
      ) {
        return prev;
      }
      return { technology, band, pci };
    });
  }, [technologyTransitions, bandTransitions, pciTransitions]);

  const visibleTechnologyTransitions = useMemo(
    () => filterHandoverTransitionsByPairs(
      filterHandoverTransitionsToVisibleLogs(technologyTransitions),
      handoverLegendSelectedPairs.technology,
    ),
    [technologyTransitions, filterHandoverTransitionsToVisibleLogs, handoverLegendSelectedPairs.technology],
  );
  const visibleBandTransitions = useMemo(
    () => filterHandoverTransitionsByPairs(
      filterHandoverTransitionsToVisibleLogs(bandTransitions),
      handoverLegendSelectedPairs.band,
    ),
    [bandTransitions, filterHandoverTransitionsToVisibleLogs, handoverLegendSelectedPairs.band],
  );
  const visiblePciTransitions = useMemo(
    () => filterHandoverTransitionsByPairs(
      filterHandoverTransitionsToVisibleLogs(pciTransitions),
      handoverLegendSelectedPairs.pci,
    ),
    [pciTransitions, filterHandoverTransitionsToVisibleLogs, handoverLegendSelectedPairs.pci],
  );

  const polygonGridColorSource = useMemo(() => {
    if (isStoredGridOverlayVisible) {
      return filteredStoredDeltaGridCells;
    }

    if (isUnifiedGridView) {
      if (Array.isArray(renderedGridLegendLogs) && renderedGridLegendLogs.length > 0) {
        return renderedGridLegendLogs;
      }
      if (Array.isArray(gridFilteredData?.gridLocations) && gridFilteredData.gridLocations.length > 0) {
        return gridFilteredData.gridLocations;
      }
      return Array.isArray(gridDisplayData?.gridLocations) ? gridDisplayData.gridLocations : EMPTY_LIST;
    }

    return EMPTY_LIST;
  }, [
    isStoredGridOverlayVisible,
    filteredStoredDeltaGridCells,
    isUnifiedGridView,
    renderedGridLegendLogs,
    gridFilteredData?.gridLocations,
    gridDisplayData?.gridLocations,
  ]);

  const polygonsWithColors = useMemo(() => {
    const needsBuildingPolygons = Boolean(showPolygons || buildingBorderEnabled);
    if (!needsBuildingPolygons || !effectiveProjectPolygons?.length) return [];
    const useGridForPolygonColor =
      Boolean(isUnifiedGridView) || Boolean(isStoredGridOverlayVisible);
    const polygonColorSource = useGridForPolygonColor
      ? polygonGridColorSource
      : (Array.isArray(locations) ? locations : []);
    if (!polygonColorSource.length) {
      return effectiveProjectPolygons.map((p) => ({
        ...p,
        fillColor: "#ccc",
        fillOpacity: polygonOpacity,
        pointCount: 0,
      }));
    }
    const thresholdKey = getThresholdKey(selectedMetric);
    const currentThresholds = effectiveThresholds[thresholdKey] || [];
    return effectiveProjectPolygons.map((poly) => {
      if (useGridForPolygonColor) {
        const weighted = getWeightedGridAverageForPolygon(
          poly,
          polygonColorSource,
          selectedMetric,
          true,
        );
        if (!Number.isFinite(weighted.average)) {
          return {
            ...poly,
            fillColor: "#ccc",
            fillOpacity: GRID_POLYGON_FILL_OPACITY,
            strokeOpacity: GRID_POLYGON_STROKE_OPACITY,
            pointCount: weighted.count,
            medianValue: null,
          };
        }
        return {
          ...poly,
          fillColor: getColorFromValueOrMetric(
            weighted.average,
            currentThresholds,
            selectedMetric,
          ),
          fillOpacity: GRID_POLYGON_FILL_OPACITY,
          strokeOpacity: GRID_POLYGON_STROKE_OPACITY,
          pointCount: weighted.count,
          medianValue: weighted.average,
          averageValue: weighted.average,
        };
      }

      const pointsInside = polygonColorSource.filter((pt) => isPointInPolygon(pt, poly));
      const values = pointsInside
        .map((p) => {
          const direct = getMetricValueFromLog(p, selectedMetric);
          if (!Number.isNaN(direct)) return direct;
          const metricValue = parseFloat(p?.metric_value ?? p?.value);
          return Number.isNaN(metricValue) ? NaN : metricValue;
        })
        .filter((v) => !isNaN(v));
      if (!values.length) {
        return {
          ...poly,
          fillColor: "#ccc",
          fillOpacity: polygonOpacity,
          pointCount: pointsInside.length,
        };
      }
      const median = calculateMedian(values);
      const fillColor = getColorFromValueOrMetric(
        useGridForPolygonColor ? calculateAverage(values) : median,
        currentThresholds,
        selectedMetric,
      );
      return {
        ...poly,
        fillColor,
        fillOpacity: polygonOpacity,
        pointCount: pointsInside.length,
        medianValue: useGridForPolygonColor ? calculateAverage(values) : median,
      };
    });
  }, [
    showPolygons,
    buildingBorderEnabled,
    effectiveProjectPolygons,
    locations,
    isUnifiedGridView,
    isStoredGridOverlayVisible,
    polygonGridColorSource,
    selectedMetric,
    effectiveThresholds,
    polygonOpacity,
  ]);

  const areaPolygonsWithColors = useMemo(() => {
    if (!areaEnabled || !areaData?.length) return [];
    const useGridForPolygonColor =
      Boolean(isUnifiedGridView) || Boolean(isStoredGridOverlayVisible);
    const polygonColorSource = useGridForPolygonColor
      ? polygonGridColorSource
      : (Array.isArray(filteredLocations) ? filteredLocations : []);
    if (!polygonColorSource?.length) {
      return areaData.map((p) => ({
        ...p,
        fillColor: "#ccc",
        fillOpacity: polygonOpacity,
        pointCount: 0,
        medianValue: null,
        categoryStats: null,
        bestProvider: null,
        bestBand: null,
        bestTechnology: null,
      }));
    }
    const thresholdKey = getThresholdKey(selectedMetric);
    const currentThresholds = baseThresholds[thresholdKey] || [];
    const useCategorical =
      colorBy && ["provider", "band", "technology"].includes(colorBy);
    const metricConfig = METRIC_CONFIG[normalizeMetric(selectedMetric)] || {
      higherIsBetter: true,
    };
    return areaData.map((poly) => {
      if (useGridForPolygonColor) {
        const weighted = getWeightedGridAverageForPolygon(
          poly,
          polygonColorSource,
          selectedMetric,
          true,
        );
        const averageValue = weighted.average;
        return {
          ...poly,
          fillColor: Number.isFinite(averageValue)
            ? getColorFromValueOrMetric(
              averageValue,
              currentThresholds,
              selectedMetric,
            )
            : "#ccc",
          fillOpacity: GRID_POLYGON_FILL_OPACITY,
          strokeOpacity: GRID_POLYGON_STROKE_OPACITY,
          strokeWeight: 1,
          pointCount: weighted.count,
          medianValue: averageValue,
          averageValue,
          categoryStats: null,
          bestProvider: null,
          bestBand: null,
          bestTechnology: null,
        };
      }

      const pointsInside = polygonColorSource.filter((pt) =>
        isPointInPolygon(pt, poly),
      );
      if (!pointsInside.length) {
        return {
          ...poly,
          fillColor: "#ccc",
          fillOpacity: polygonOpacity,
          pointCount: 0,
          medianValue: null,
          categoryStats: null,
          bestProvider: null,
          bestBand: null,
          bestTechnology: null,
        };
      }
      const providerStats = calculateCategoryStats(
        pointsInside,
        "provider",
        selectedMetric,
      );
      const bandStats = calculateCategoryStats(
        pointsInside,
        "band",
        selectedMetric,
      );
      const technologyStats = calculateCategoryStats(
        pointsInside,
        "technology",
        selectedMetric,
      );
      const values = pointsInside
        .map((p) => {
          const direct = getMetricValueFromLog(p, selectedMetric);
          if (!Number.isNaN(direct)) return direct;
          const metricValue = parseFloat(p?.metric_value ?? p?.value);
          return Number.isNaN(metricValue) ? NaN : metricValue;
        })
        .filter((v) => !isNaN(v) && v != null);
      const medianValue = useGridForPolygonColor
        ? calculateAverage(values)
        : calculateMedian(values);
      const findBestByMetric = (stats) => {
        if (!stats?.stats?.length) return { best: null, value: null };
        let best = null;
        let bestValue = metricConfig.higherIsBetter ? -Infinity : Infinity;
        stats.stats.forEach((stat) => {
          const median = stat.medianValue ?? stat.avgValue;
          if (median != null) {
            const isBetter = metricConfig.higherIsBetter
              ? median > bestValue
              : median < bestValue;
            if (isBetter) {
              bestValue = median;
              best = stat.name;
            }
          }
        });
        return {
          best,
          value:
            bestValue === -Infinity || bestValue === Infinity
              ? null
              : bestValue,
        };
      };
      const { best: bestProvider, value: bestProviderValue } =
        findBestByMetric(providerStats);
      const { best: bestBand, value: bestBandValue } =
        findBestByMetric(bandStats);
      const { best: bestTechnology, value: bestTechnologyValue } =
        findBestByMetric(technologyStats);
      let fillColor;
      if (useCategorical) {
        switch (colorBy) {
          case "provider":
            fillColor = bestProvider
              ? getProviderColor(bestProvider)
              : providerStats?.dominant
                ? getProviderColor(providerStats.dominant.name)
                : "#ccc";
            break;
          case "band":
            fillColor = bestBand
              ? getBandColor(bestBand)
              : bandStats?.dominant
                ? getBandColor(bandStats.dominant.name)
                : "#ccc";
            break;
          case "technology":
            fillColor = bestTechnology
              ? getTechnologyColor(bestTechnology)
              : technologyStats?.dominant
                ? getTechnologyColor(technologyStats.dominant.name)
                : "#ccc";
            break;
          default:
            fillColor = "#ccc";
        }
      } else {
        fillColor =
          medianValue !== null
            ? getColorFromValueOrMetric(
              medianValue,
              currentThresholds,
              selectedMetric,
            )
            : "#ccc";
      }
      return {
        ...poly,
        fillColor,
        fillOpacity: polygonOpacity,
        strokeWeight: 1,
        pointCount: pointsInside.length,
        medianValue,
        bestProvider,
        bestProviderValue,
        bestBand,
        bestBandValue,
        bestTechnology,
        bestTechnologyValue,
        categoryStats: {
          provider: providerStats,
          band: bandStats,
          technology: technologyStats,
        },
      };
    });
  }, [
    areaEnabled,
    areaData,
    filteredLocations,
    isUnifiedGridView,
    isStoredGridOverlayVisible,
    polygonGridColorSource,
    selectedMetric,
    baseThresholds,
    colorBy,
    polygonOpacity,
  ]);

  const buildPolygonBBoxFromPaths = useCallback((paths = []) => {
    let north = -Infinity;
    let south = Infinity;
    let east = -Infinity;
    let west = Infinity;

    paths.forEach((ring) => {
      ring.forEach((point) => {
        const lat = Number(point?.lat);
        const lng = Number(point?.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        north = Math.max(north, lat);
        south = Math.min(south, lat);
        east = Math.max(east, lng);
        west = Math.min(west, lng);
      });
    });

    if (![north, south, east, west].every(Number.isFinite)) return null;
    return { north, south, east, west };
  }, []);

  const handleProjectPolygonPathChange = useCallback(
    (uid, nextPaths) => {
      if (!uid || !Array.isArray(nextPaths) || nextPaths.length === 0) return;

      setEditedProjectPolygons((prev) => ({
        ...prev,
        [uid]: {
          paths: nextPaths,
          bbox: buildPolygonBBoxFromPaths(nextPaths),
        },
      }));
    },
    [buildPolygonBBoxFromPaths],
  );

  const editedProjectPolygonEntries = useMemo(
    () => Object.entries(editedProjectPolygons),
    [editedProjectPolygons],
  );

  const editedProjectPolygonCount = editedProjectPolygonEntries.length;

  const handleDiscardEditedProjectPolygons = useCallback(() => {
    setEditedProjectPolygons({});
  }, []);

  const handleSaveEditedProjectPolygons = useCallback(async () => {
    const numericProjectId = Number(projectId);
    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
      toast.warn("Open a valid project before saving polygon edits.");
      return;
    }

    if (!editedProjectPolygonEntries.length) {
      toast.info("No polygon edits to save.");
      return;
    }

    const polygonsByUid = new Map(
      effectiveProjectPolygons.map((poly) => [poly.uid, poly]),
    );

    const updates = editedProjectPolygonEntries.map(([uid, edit]) => {
      const polygon = polygonsByUid.get(uid);
      const polygonId = Number(polygon?.id);
      const wkt = coordinatesToWktPolygon(edit?.paths?.[0]);

      if (!Number.isFinite(polygonId) || polygonId <= 0 || !wkt) {
        return null;
      }

      return {
        PolygonId: polygonId,
        ProjectId: numericProjectId,
        Name: polygon?.name || "",
        WKT: wkt,
        Area: Number.isFinite(Number(polygon?.area)) ? Number(polygon.area) : null,
      };
    });

    if (updates.some((payload) => !payload)) {
      toast.error("One or more edited polygons could not be prepared for saving.");
      return;
    }

    setIsSavingEditedProjectPolygons(true);
    try {
      for (const payload of updates) {
        const response = await mapViewApi.updateProjectPolygon(payload);
        if (!(response?.Status === 1 || response?.status === 1)) {
          throw new Error(response?.Message || response?.message || "Failed to save polygon edits.");
        }
      }

      toast.success(
        `${updates.length} polygon${updates.length === 1 ? "" : "s"} updated successfully.`,
      );
      setEditedProjectPolygons({});
      await refetchPolygons?.();
    } catch (error) {
      toast.error(error?.message || "Failed to save polygon edits.");
    } finally {
      setIsSavingEditedProjectPolygons(false);
    }
  }, [
    editedProjectPolygonEntries,
    effectiveProjectPolygons,
    projectId,
    refetchPolygons,
  ]);

  useEffect(() => {
    setEditedProjectPolygons({});
  }, [projectId, polygonSource]);

  useEffect(() => {
    if (polygonSource !== "map") {
      setProjectPolygonEditEnabled(false);
    }
  }, [polygonSource]);

  const displayPolygons = useMemo(
    () => polygonsWithColors,
    [polygonsWithColors],
  );

  const mapBoundaryPolygons = useMemo(
    () => (showPolygons && displayPolygons?.length ? displayPolygons : rawFilteringPolygons),
    [displayPolygons, rawFilteringPolygons, showPolygons],
  );

  const editableBoundaryPolygonIds = useMemo(() => {
    if (!(projectPolygonEditEnabled && polygonSource === "map")) return [];
    return effectiveProjectPolygons.map((poly) => poly.uid).filter(Boolean);
  }, [effectiveProjectPolygons, projectPolygonEditEnabled, polygonSource]);

  const hasExistingProjectPolygonBoundary = effectiveProjectPolygons.length > 0;

  const latestDrawnProjectPolygon = useMemo(() => {
    const saveableShapes = (drawnShapeAnalytics || []).filter(
      (item) => getSaveableShapeCoordinates(item).length >= 3,
    );
    return saveableShapes.length ? saveableShapes[saveableShapes.length - 1] : null;
  }, [drawnShapeAnalytics]);

  const canSaveDrawnPolygonToProject = useMemo(() => {
    return Boolean(latestDrawnProjectPolygon && !hasExistingProjectPolygonBoundary);
  }, [hasExistingProjectPolygonBoundary, latestDrawnProjectPolygon]);

  const saveDrawnPolygonTargetLabel = useMemo(() => {
    const numericProjectId = Number(projectId);
    return Number.isFinite(numericProjectId) && numericProjectId > 0
      ? "this project and selected session"
      : "the opened session";
  }, [projectId]);

  const handleSaveDrawnPolygonToProject = useCallback(async () => {
    const numericProjectId = Number(projectId);
    const hasProject = Number.isFinite(numericProjectId) && numericProjectId > 0;
    const activeSessionIds = (Array.isArray(sessionIds) ? sessionIds : [])
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id) && id > 0);

    if (!hasProject && activeSessionIds.length === 0) {
      toast.warn("Open a valid project or session before saving a shape.");
      return;
    }
    if (hasExistingProjectPolygonBoundary) {
      toast.info("A project polygon already exists. New drawn shapes are for analysis only.");
      return;
    }
    const saveableShapeCoordinates = getSaveableShapeCoordinates(latestDrawnProjectPolygon);
    if (saveableShapeCoordinates.length < 3) {
      toast.warn("Draw a polygon, square, or circle on the map first.");
      return;
    }
    if (!newProjectPolygonName.trim()) {
      toast.warn("Enter a shape name first.");
      return;
    }

    const wkt = coordinatesToWktPolygon(saveableShapeCoordinates);
    if (!wkt) {
      toast.error("Could not convert the drawn shape into a savable boundary.");
      return;
    }

    const drawnPolygonSessionIds = Array.isArray(latestDrawnProjectPolygon.session)
      ? latestDrawnProjectPolygon.session
      : [];
    const normalizedDrawnSessionIds = drawnPolygonSessionIds
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id) && id > 0);
    const resolvedSessionIds = normalizedDrawnSessionIds.length
      ? normalizedDrawnSessionIds
      : activeSessionIds;

    const payload = {
      ProjectId: hasProject ? numericProjectId : null,
      Name: newProjectPolygonName.trim(),
      WKT: wkt,
      SessionIds: resolvedSessionIds,
      Area: Number.isFinite(Number(latestDrawnProjectPolygon.area))
        ? Number(latestDrawnProjectPolygon.area)
        : null,
    };

    setIsSavingProjectPolygon(true);
    try {
      const saveResponse = await mapViewApi.savePolygon(payload);
      if (!(saveResponse?.Status === 1 || saveResponse?.status === 1)) {
        toast.error(saveResponse?.Message || "Failed to save the drawn shape.");
        return;
      }

      if (!hasProject) {
        toast.success(`Shape "${newProjectPolygonName.trim()}" saved to session ${resolvedSessionIds.join(", ")}.`);
        setNewProjectPolygonName("");
        return;
      }

      const polygonId = extractPolygonIdFromSaveResponse(saveResponse);
      if (!polygonId) {
        toast.warning("Shape was saved, but assignment to the project could not be confirmed automatically.");
        return;
      }

      const assignResponse = await mapViewApi.assignPolygonToProject(
        polygonId,
        numericProjectId,
      );
      if (!(assignResponse?.Status === 1 || assignResponse?.status === 1)) {
        toast.error(assignResponse?.Message || "Shape saved, but project assignment failed.");
        return;
      }

      toast.success(`Shape "${newProjectPolygonName.trim()}" saved to this project.`);
      setNewProjectPolygonName("");
      setShowPolygons(true);
      setPolygonSource("map");
      await refetchPolygons?.();
    } catch (error) {
      toast.error(error?.message || "Failed to save polygon to project.");
    } finally {
      setIsSavingProjectPolygon(false);
    }
  }, [
    latestDrawnProjectPolygon,
    newProjectPolygonName,
    projectId,
    refetchPolygons,
    sessionIds,
    hasExistingProjectPolygonBoundary,
    setPolygonSource,
    setShowPolygons,
  ]);

  const visiblePolygons = useMemo(() => {
    if (!displayPolygons?.length) return [];
    if (!viewport) return displayPolygons;
    return displayPolygons.filter((poly) => {
      if (!poly.bbox) return true;
      return !(
        poly.bbox.west > viewport.east ||
        poly.bbox.east < viewport.west ||
        poly.bbox.south > viewport.north ||
        poly.bbox.north < viewport.south
      );
    });
  }, [displayPolygons, viewport]);

  const buildingBorderSegments = useMemo(() => {
    if (
      !buildingBorderEnabled ||
      polygonSource !== "save" ||
      !isStoredGridOverlayVisible ||
      !Array.isArray(visiblePolygons) ||
      visiblePolygons.length === 0 ||
      !Array.isArray(storedDeltaGridCells) ||
      storedDeltaGridCells.length === 0
    ) {
      return [];
    }

    const thresholdKey = getThresholdKey(legendSelectedMetric);
    const currentThresholds = effectiveThresholds[thresholdKey] || [];
    const segments = [];

    visiblePolygons.forEach((poly, polyIndex) => {
      const path = getPolygonPath(poly);
      if (!Array.isArray(path) || path.length < 2) return;

      for (let i = 0; i < path.length; i += 1) {
        const start = path[i];
        const end = path[(i + 1) % path.length];
        const startPoint = { lat: Number(start?.lat), lng: Number(start?.lng) };
        const endPoint = { lat: Number(end?.lat), lng: Number(end?.lng) };
        if (![startPoint.lat, startPoint.lng, endPoint.lat, endPoint.lng].every(Number.isFinite)) {
          continue;
        }

        const edgeBounds = {
          south: Math.min(startPoint.lat, endPoint.lat),
          north: Math.max(startPoint.lat, endPoint.lat),
          west: Math.min(startPoint.lng, endPoint.lng),
          east: Math.max(startPoint.lng, endPoint.lng),
        };
        const edgeFragments = [];

        storedDeltaGridCells.forEach((cell) => {
          const bounds = getGridCellBounds(cell);
          if (
            !bounds ||
            bounds.east < edgeBounds.west ||
            bounds.west > edgeBounds.east ||
            bounds.north < edgeBounds.south ||
            bounds.south > edgeBounds.north
          ) {
            return;
          }

          const clipped = clipSegmentToBounds(startPoint, endPoint, bounds);
          if (!clipped) return;
          const tStart = getSegmentProgress(clipped[0], startPoint, endPoint);
          const tEnd = getSegmentProgress(clipped[1], startPoint, endPoint);
          if (Math.abs(tEnd - tStart) < 1e-5) return;
          edgeFragments.push({
            id: `${poly.uid || poly.id || polyIndex}-${i}-${cell.id}`,
            path: clipped,
            color: getGridCellCssColor(cell, legendSelectedMetric, currentThresholds),
            tStart: Math.min(tStart, tEnd),
            tEnd: Math.max(tStart, tEnd),
          });
        });

        if (edgeFragments.length > 0) {
          edgeFragments
            .sort((a, b) => a.tStart - b.tStart || a.tEnd - b.tEnd)
            .forEach(({ tStart, tEnd, ...segment }) => {
              segments.push(segment);
            });
          continue;
        }

        {
          const midpoint = {
            lat: (startPoint.lat + endPoint.lat) / 2,
            lng: (startPoint.lng + endPoint.lng) / 2,
          };
          const cell = storedDeltaGridCells.find((candidate) => {
            const bounds = getGridCellBounds(candidate);
            return (
              bounds &&
              midpoint.lat >= bounds.south &&
              midpoint.lat <= bounds.north &&
              midpoint.lng >= bounds.west &&
              midpoint.lng <= bounds.east
            );
          });
          if (cell) {
            segments.push({
              id: `${poly.uid || poly.id || polyIndex}-${i}-midpoint`,
              path: [startPoint, endPoint],
              color: getGridCellCssColor(cell, legendSelectedMetric, currentThresholds),
            });
          }
        }
      }
    });

    return segments;
  }, [
    buildingBorderEnabled,
    polygonSource,
    isStoredGridOverlayVisible,
    visiblePolygons,
    storedDeltaGridCells,
    legendSelectedMetric,
    effectiveThresholds,
  ]);

  const mapCenter = useMemo(() => {
    if (!locations?.length) return mapCenterFallback || DEFAULT_CENTER;
    const sum = locations.reduce(
      (acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lng }),
      { lat: 0, lng: 0 },
    );
    return { lat: sum.lat / locations.length, lng: sum.lng / locations.length };
  }, [locations, mapCenterFallback]);

  const showDataCircles =
    enableDataToggle || (enableSiteToggle && siteToggle === "sites-prediction");
  const shouldRenderLtePredictionLayer = useMemo(
    () =>
      isDataPredictionMode ||
      lteGridEnabled ||
      isStoredGridOverlayVisible ||
      (enableSiteToggle && selectedSites.length > 0) ||
      sectorPredictionGridPoints.length > 0,
    [
      isDataPredictionMode,
      lteGridEnabled,
      isStoredGridOverlayVisible,
      enableSiteToggle,
      selectedSites.length,
      sectorPredictionGridPoints.length,
    ],
  );
  const shouldRenderSiteLayer = Boolean(showSiteMarkers || showSiteSectors);
  const triangleSizeAvailable =
    Boolean(enableSiteToggle) && Boolean(showSiteSectors) && shouldRenderSiteLayer;
  const shouldShowLegend = useMemo(() => {
    if ((!Array.isArray(legendLogs) || legendLogs.length === 0) && !showSessionNeighbors) {
      return false;
    }
    return Boolean(
      showDataCircles || shouldRenderLtePredictionLayer || showSessionNeighbors,
    );
  }, [legendLogs, showDataCircles, shouldRenderLtePredictionLayer, showSessionNeighbors]);

  const locationsToDisplay = useMemo(() => {
    if (!showDataCircles) return [];
    return finalDisplayLocations;
  }, [showDataCircles, finalDisplayLocations]);

  const mapOptions = useMemo(
    () => ({
      mapTypeId: ui.basemapStyle,
      mapId: GOOGLE_MAP_ID,
      disableDefaultUI: false,
      streetViewControl: false,
      zoomControl: false,
      isFractionalZoomEnabled: true,
      scrollwheel: !isZoomLocked,
      draggableCursor: hotspotPicking ? "crosshair" : undefined,
      disableDoubleClickZoom: isZoomLocked,
      keyboardShortcuts: !isZoomLocked,
    }),
    [ui.basemapStyle, isZoomLocked, hotspotPicking],
  );

  const updateViewportRef = useCallback((newViewport) => {
    viewportRef.current = newViewport;
    setViewport(newViewport);
  }, []);

  const debouncedSetViewport = useMemo(
    () => debounce(updateViewportRef, 300),
    [updateViewportRef],
  );

  const mapListenerHandlesRef = useRef([]);
  const [isZoomMemoryArmed, setIsZoomMemoryArmed] = useState(false);
  const zoomMemoryArmedRef = useRef(false);
  const storedZoomMemoryRef = useRef(null);
  const storedCenterMemoryRef = useRef(null);
  const zoomLockControlRef = useRef({
    map: null,
    rootButton: null,
    storeButton: null,
    lockButton: null,
    container: null,
    storeHandler: null,
    lockHandler: null,
  });
  const zoomStepControlRef = useRef(null);

  // Lock icon as inline SVG: it does not depend on an emoji font, and cannot be
  // corrupted by a file-encoding round trip the way the old emoji was.
  const setZoomLockIcon = (button) => {
    button.innerHTML =
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  };

  const applyZoomLockControlStyle = useCallback(() => {
    const { rootButton, storeButton, lockButton } = zoomLockControlRef.current;
    if (rootButton) {
      rootButton.style.background = isZoomMemoryArmed ? "#2563eb" : "#ffffff";
      rootButton.style.color = isZoomMemoryArmed ? "#ffffff" : "#1f2937";
      rootButton.style.borderColor = isZoomMemoryArmed ? "#1d4ed8" : "#cbd5e1";
      if (isZoomMemoryArmed) {
        rootButton.textContent = "ON";
      } else {
        setZoomLockIcon(rootButton);
      }
    }
    if (storeButton) {
      storeButton.textContent = isZoomMemoryArmed ? "On" : "Set";
      storeButton.style.background = isZoomMemoryArmed ? "#dbeafe" : "#ffffff";
      storeButton.style.color = isZoomMemoryArmed ? "#1d4ed8" : "#1f2937";
      storeButton.style.fontWeight = isZoomMemoryArmed ? "700" : "600";
      storeButton.title = isZoomMemoryArmed ? "Clear stored map zoom" : "Store current map zoom";
      storeButton.setAttribute(
        "aria-label",
        isZoomMemoryArmed ? "Clear stored map zoom" : "Store current map zoom",
      );
    }
    if (lockButton) {
      lockButton.textContent = "Zoom";
      lockButton.style.background = "#ffffff";
      lockButton.style.color = isZoomMemoryArmed ? "#1d4ed8" : "#94a3b8";
      lockButton.style.fontWeight = "700";
      lockButton.title = "Rezoom to stored map view";
      lockButton.setAttribute("aria-label", "Rezoom to stored map view");
    }
  }, [isZoomMemoryArmed]);

  const storeCurrentZoomMemory = useCallback((map) => {
    if (!map) return null;
    const currentZoom = map.getZoom?.();
    const currentCenter = map.getCenter?.();
    const zoomToStore = Number.isFinite(currentZoom) ? currentZoom : mapZoom;
    const centerToStore =
      currentCenter &&
        Number.isFinite(currentCenter.lat?.()) &&
        Number.isFinite(currentCenter.lng?.())
        ? { lat: currentCenter.lat(), lng: currentCenter.lng() }
        : null;

    if (Number.isFinite(zoomToStore)) {
      storedZoomMemoryRef.current = zoomToStore;
      setMapZoom((prev) => (prev === zoomToStore ? prev : zoomToStore));
    } else {
      storedZoomMemoryRef.current = null;
    }
    storedCenterMemoryRef.current = centerToStore;
    zoomMemoryArmedRef.current = Number.isFinite(zoomToStore);
    setIsZoomMemoryArmed(Number.isFinite(zoomToStore));
    return Number.isFinite(zoomToStore) ? zoomToStore : null;
  }, [mapZoom]);

  const teardownZoomLockControl = useCallback(() => {
    const current = zoomLockControlRef.current;
    if (current.storeButton && current.storeHandler) {
      current.storeButton.removeEventListener("click", current.storeHandler);
    }
    if (current.lockButton && current.lockHandler) {
      current.lockButton.removeEventListener("click", current.lockHandler);
    }

    const map = current.map;
    const container = current.container;
    if (map && container && window.google?.maps?.ControlPosition) {
      const controls = map.controls[window.google.maps.ControlPosition.RIGHT_TOP];
      if (controls?.getLength) {
        for (let i = controls.getLength() - 1; i >= 0; i -= 1) {
          if (controls.getAt(i) === container) {
            controls.removeAt(i);
            break;
          }
        }
      }
    }

    zoomLockControlRef.current = {
      map: null,
      rootButton: null,
      storeButton: null,
      lockButton: null,
      container: null,
      storeHandler: null,
      lockHandler: null,
    };
  }, []);

  useEffect(() => {
    applyZoomLockControlStyle();
  }, [applyZoomLockControlStyle]);

  useEffect(() => {
    zoomMemoryArmedRef.current = Boolean(isZoomMemoryArmed);
  }, [isZoomMemoryArmed]);

  const handleMapLoad = useCallback(
    (map) => {
      mapRef.current = map;
      teardownZoomLockControl();
      zoomStepControlRef.current?.dispose?.();
      zoomStepControlRef.current = createZoomStepControl(map);
      zoomStepControlRef.current?.setDisabled(zoomLockEnabledRef.current);
      // Store all listener handles so we can remove them on unmount / re-mount
      const handles = [];

      handles.push(map.addListener("maptypeid_changed", () => {
        const currentType = map.getMapTypeId();
        setUi((prev) => {
          if (prev.basemapStyle === currentType) return prev;
          return { ...prev, basemapStyle: currentType };
        });
      }));

      const updateViewport = () => {
        const bounds = map.getBounds();
        if (!bounds) return;
        const newViewport = {
          north: bounds.getNorthEast().lat(),
          south: bounds.getSouthWest().lat(),
          east: bounds.getNorthEast().lng(),
          west: bounds.getSouthWest().lng(),
        };
        debouncedSetViewport(newViewport);

        const center = map.getCenter?.();
        if (center) {
          const nextCenter = { lat: center.lat(), lng: center.lng() };
          if (Number.isFinite(nextCenter.lat) && Number.isFinite(nextCenter.lng)) {
            setMapCenterFallback((prev) =>
              areCentersEqual(prev, nextCenter) ? prev : nextCenter,
            );
          }
        }

        const currentZoom = map.getZoom?.();
        if (Number.isFinite(currentZoom)) {
          if (
            zoomLockEnabledRef.current &&
            Number.isFinite(lockedZoomRef.current) &&
            currentZoom !== lockedZoomRef.current
          ) {
            logMapPlot("updateViewport: zoom-lock reverting zoom", {
              currentZoom,
              lockedZoom: lockedZoomRef.current,
            });
            map.setZoom(lockedZoomRef.current);
          } else {
            setMapZoom((prev) => (prev === currentZoom ? prev : currentZoom));
          }
        }
      };

      handles.push(map.addListener("zoom_changed", () => {
        const currentZoom = map.getZoom?.();
        if (!Number.isFinite(currentZoom)) return;

        if (
          zoomLockEnabledRef.current &&
          Number.isFinite(lockedZoomRef.current) &&
          currentZoom !== lockedZoomRef.current
        ) {
          logMapPlot("zoom_changed: zoom-lock reverting zoom", {
            currentZoom,
            lockedZoom: lockedZoomRef.current,
          });
          map.setZoom(lockedZoomRef.current);
          return;
        }

        logMapPlot("zoom_changed: passthrough", { currentZoom });
        setMapZoom((prev) => (prev === currentZoom ? prev : currentZoom));
      }));

      handles.push(map.addListener("idle", updateViewport));
      updateViewport();

      // Add site click listener
      handles.push(map.addListener("click", (e) => {
        if (
          zoomLockEnabledRef.current &&
          Number.isFinite(lockedZoomRef.current)
        ) {
          const currentZoom = map.getZoom?.();
          if (
            Number.isFinite(currentZoom) &&
            currentZoom !== lockedZoomRef.current
          ) {
            logMapPlot("click: zoom-lock reverting zoom", {
              currentZoom,
              lockedZoom: lockedZoomRef.current,
            });
            map.setZoom(lockedZoomRef.current);
          }
        }

        if (hotspotPickingRef.current) {
          hotspotMapClickRef.current?.(e.latLng);
          return;
        }

        if (addSiteModeRef.current) {
          const lat = e.latLng.lat();
          const lng = e.latLng.lng();
          setPickedLatLng({ lat, lng });
          setAddSiteMode(false);
          addSiteModeRef.current = false;
          setShowAddSiteDialog(true);
        }
      }));

      const lockContainer = document.createElement("div");
      lockContainer.style.margin = "10px";

      const lockButton = document.createElement("button");
      lockButton.type = "button";
      lockButton.title = "Zoom Memory";
      lockButton.setAttribute("aria-label", "Zoom Memory");
      setZoomLockIcon(lockButton);
      // 40px square with a 2px radius: the same size and look as Google's own
      // map controls next to it.
      Object.assign(lockButton.style, {
        width: "40px",
        height: "40px",
        padding: "0",
        borderRadius: "2px",
        border: "1px solid #cbd5e1",
        boxShadow: "0 1px 4px rgba(0, 0, 0, 0.3)",
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        transition: "background 0.2s ease, color 0.2s ease",
        fontFamily: "Roboto, Arial, sans-serif",
        fontSize: "12px",
        fontWeight: "700",
        letterSpacing: "0",
        userSelect: "none",
      });
      lockContainer.style.position = "relative";
      lockContainer.style.width = "40px";

      const splitPanel = document.createElement("div");
      splitPanel.style.position = "absolute";
      splitPanel.style.top = "0";
      splitPanel.style.right = "0";
      splitPanel.style.width = "40px";
      splitPanel.style.height = "40px";
      splitPanel.style.display = "none";
      splitPanel.style.flexDirection = "column";
      splitPanel.style.overflow = "hidden";
      splitPanel.style.border = "1px solid #cbd5e1";
      splitPanel.style.borderRadius = "2px";
      splitPanel.style.boxShadow = "0 1px 4px rgba(0, 0, 0, 0.3)";
      splitPanel.style.background = "#ffffff";

      const makeSplitButton = (label, title) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.title = title;
        button.setAttribute("aria-label", title);
        button.style.flex = "1 1 0";
        button.style.border = "0";
        button.style.background = "#ffffff";
        button.style.color = "#1f2937";
        button.style.cursor = "pointer";
        button.style.fontSize = "10px";
        button.style.padding = "0";
        button.style.fontFamily = "Roboto, Arial, sans-serif";
        button.style.letterSpacing = "0";
        button.style.display = "flex";
        button.style.alignItems = "center";
        button.style.justifyContent = "center";
        button.style.transition = "background 0.15s ease, color 0.15s ease";
        return button;
      };

      const storeButton = makeSplitButton("Set", "Store current map zoom");
      const splitLockButton = makeSplitButton("Zoom", "Rezoom to stored map view");
      storeButton.style.borderBottom = "1px solid #e2e8f0";

      lockContainer.addEventListener("mouseenter", () => {
        splitPanel.style.display = "flex";
      });
      lockContainer.addEventListener("mouseleave", () => {
        splitPanel.style.display = "none";
      });

      const storeClickHandler = () => {
        if (zoomMemoryArmedRef.current) {
          storedZoomMemoryRef.current = null;
          storedCenterMemoryRef.current = null;
          zoomMemoryArmedRef.current = false;
          setIsZoomMemoryArmed(false);
          return;
        }
        storeCurrentZoomMemory(map);
      };

      const lockClickHandler = () => {
        if (zoomLockEnabledRef.current) {
          zoomLockEnabledRef.current = false;
          lockedZoomRef.current = null;
          setIsZoomLocked(false);
        }

        const savedZoom = Number(storedZoomMemoryRef.current);
        const savedCenter = storedCenterMemoryRef.current;
        if (
          savedCenter &&
          Number.isFinite(savedCenter.lat) &&
          Number.isFinite(savedCenter.lng)
        ) {
          map.setCenter(savedCenter);
          setMapCenterFallback((prev) =>
            areCentersEqual(prev, savedCenter) ? prev : savedCenter,
          );
        }
        if (Number.isFinite(savedZoom)) {
          map.setZoom(savedZoom);
          setMapZoom((prev) => (prev === savedZoom ? prev : savedZoom));
        }
      };

      storeButton.addEventListener("click", storeClickHandler);
      splitLockButton.addEventListener("click", lockClickHandler);
      lockContainer.appendChild(lockButton);
      splitPanel.appendChild(storeButton);
      splitPanel.appendChild(splitLockButton);
      lockContainer.appendChild(splitPanel);
      map.controls[window.google.maps.ControlPosition.RIGHT_TOP].push(lockContainer);

      zoomLockControlRef.current = {
        map,
        rootButton: lockButton,
        storeButton,
        lockButton: splitLockButton,
        container: lockContainer,
        storeHandler: storeClickHandler,
        lockHandler: lockClickHandler,
      };
      applyZoomLockControlStyle();

      mapListenerHandlesRef.current = handles;
    },
    [
      applyZoomLockControlStyle,
      debouncedSetViewport,
      storeCurrentZoomMemory,
      teardownZoomLockControl,
    ],
  );

  useEffect(() => {
    zoomStepControlRef.current?.setDisabled(isZoomLocked);
  }, [isZoomLocked]);

  // Clean up Google Maps listeners when the component unmounts
  useEffect(() => {
    return () => {
      mapListenerHandlesRef.current.forEach((handle) => {
        if (handle && window.google?.maps?.event) {
          window.google.maps.event.removeListener(handle);
        }
      });
      mapListenerHandlesRef.current = [];
      teardownZoomLockControl();
      zoomStepControlRef.current?.dispose?.();
      zoomStepControlRef.current = null;
    };
  }, [teardownZoomLockControl]);

  const handleResetZoom = useCallback(() => {
    setMapFitRequestId((current) => current + 1);
    const map = mapRef.current;
    if (!map) {
      setMapZoom(DEFAULT_MAP_ZOOM);
      if (isZoomLocked) {
        lockedZoomRef.current = DEFAULT_MAP_ZOOM;
      }
      return;
    }

    const center = map.getCenter?.();
    if (center) {
      const nextCenter = { lat: center.lat(), lng: center.lng() };
      setMapCenterFallback((prev) =>
        areCentersEqual(prev, nextCenter) ? prev : nextCenter,
      );
    }

    map.setZoom(DEFAULT_MAP_ZOOM);
    setMapZoom(DEFAULT_MAP_ZOOM);
    if (isZoomLocked) {
      lockedZoomRef.current = DEFAULT_MAP_ZOOM;
    }
  }, [isZoomLocked]);

  const handleUIChange = useCallback((newUI) => {
    setUi((prev) => {
      const updated = { ...prev, ...newUI };
      return updated;
    });
  }, []);

  const handleDrawingsChange = useCallback((drawings) => {
    // If drawings array is empty/null â†’ clear the filter (show all logs)
    if (!drawings || drawings.length === 0) {
      setDrawnPoints(null);
      setDrawnShapeAnalytics([]);
      setGeneratedMapLogs([]);
      return;
    }

    // Check whether any drawing has a computed `logs` array (even empty).
    // Geometry-only snapshots have `logs: undefined` (key absent).
    // Skip updating if this is a geometry-only call — the log-enriched update arrives next.
    const hasLogsKey = drawings.some((drawing) => Object.prototype.hasOwnProperty.call(drawing, "logs"));
    if (!hasLogsKey) return;

    const filterDrawings = drawings.filter((drawing) => drawing?.type !== "polyline");

    // Collect all unique logs from inside all area drawings. Polylines are kept for
    // generated-log filling but do not become a map filter.
    const uniqueLogs = new Map();
    filterDrawings.forEach((drawing) => {
      if (Array.isArray(drawing.logs)) {
        drawing.logs.forEach((log) => {
          const key = log.id || `${log.lat}-${log.lng}-${log.timestamp}`;
          uniqueLogs.set(key, log);
        });
      }
    });

    const newPoints = Array.from(uniqueLogs.values());
    if (filterDrawings.length > 0) {
      setDrawnPoints((prev) => {
        if (prev === null) return newPoints;
        if (prev.length !== newPoints.length) return newPoints;
        const prevKeys = new Set(prev.map(getLocationIdentityKey).filter(Boolean));
        const hasDiff = newPoints.some((p) => {
          const key = getLocationIdentityKey(p);
          return key ? !prevKeys.has(key) : true;
        });
        return hasDiff ? newPoints : prev;
      });
    } else {
      // Measurement drawings remain in analytics, but never keep an area log filter active.
      setDrawnPoints(null);
    }

    const drawingAnalytics = drawings.map((drawing) => {
      const areaMeters = Number(drawing?.area);
      const areaSqKmFromMeters =
        Number.isFinite(areaMeters) && areaMeters > 0 ? areaMeters / 1e6 : null;
      const areaSqKmFromField = Number(drawing?.areaInSqKm);
      const areaInSqKm = Number.isFinite(areaSqKmFromMeters)
        ? areaSqKmFromMeters
        : Number.isFinite(areaSqKmFromField)
          ? areaSqKmFromField
          : null;

      const grid = drawing?.grid || null;
      const gridCells = Number(grid?.cells);
      const gridCellsWithLogs = Number(grid?.cellsWithLogs);

      return {
        id: drawing?.id ?? null,
        type: drawing?.type ?? "shape",
        geometry: drawing?.geometry ?? null,
        geometryRevision: Number.isFinite(Number(drawing?.geometryRevision))
          ? Number(drawing.geometryRevision)
          : 0,
        profileRevision: Number.isFinite(Number(drawing?.profileRevision))
          ? Number(drawing.profileRevision)
          : 0,
        session: Array.isArray(drawing?.session) ? drawing.session : [],
        count: Number(drawing?.count) || 0,
        area: Number.isFinite(areaMeters) ? areaMeters : null,
        areaInSqKm,
        length: Number.isFinite(Number(drawing?.length)) ? Number(drawing.length) : null,
        lengthInKm: Number.isFinite(Number(drawing?.lengthInKm))
          ? Number(drawing.lengthInKm)
          : null,
        terrainMode: drawing?.terrainMode === true,
        terrainDistance: Number.isFinite(Number(drawing?.terrainDistance))
          ? Number(drawing.terrainDistance)
          : null,
        terrainLengthInKm: Number.isFinite(Number(drawing?.terrainLengthInKm))
          ? Number(drawing.terrainLengthInKm)
          : null,
        elevationGain: Number.isFinite(Number(drawing?.elevationGain))
          ? Number(drawing.elevationGain)
          : null,
        elevationLoss: Number.isFinite(Number(drawing?.elevationLoss))
          ? Number(drawing.elevationLoss)
          : null,
        minElevation: Number.isFinite(Number(drawing?.minElevation))
          ? Number(drawing.minElevation)
          : null,
        maxElevation: Number.isFinite(Number(drawing?.maxElevation))
          ? Number(drawing.maxElevation)
          : null,
        elevationSamples: Number.isFinite(Number(drawing?.samples))
          ? Number(drawing.samples)
          : null,
        elevationProfile: normalizeElevationProfile(drawing?.elevationProfile),
        grid: grid
          ? {
            cells: Number.isFinite(gridCells) ? gridCells : 0,
            cellsWithLogs: Number.isFinite(gridCellsWithLogs) ? gridCellsWithLogs : 0,
            gridRows: Number.isFinite(Number(grid?.gridRows))
              ? Number(grid.gridRows)
              : 0,
            gridCols: Number.isFinite(Number(grid?.gridCols))
              ? Number(grid.gridCols)
              : 0,
            cellSizeMeters: Number.isFinite(Number(grid?.cellSizeMeters))
              ? Number(grid.cellSizeMeters)
              : null,
          }
          : null,
      };
    });

    setDrawnShapeAnalytics(drawingAnalytics);
  }, []);

  const handleDrawingDeleteRequest = useCallback((id) => {
    setDrawingDeleteRequest({ id, sequence: ++drawingDeleteSequenceRef.current });
  }, []);

  const drawingShapesForMap = useMemo(
    () => [...(drawnShapeAnalytics || []), ...(activeDrawingPreview || [])],
    [drawnShapeAnalytics, activeDrawingPreview],
  );

  const handleFillWithLogs = useCallback(() => {
    const latestDrawing = [...(drawnShapeAnalytics || [])]
      .reverse()
      .find((drawing) => drawing?.geometry);

    if (!latestDrawing?.geometry) {
      toast.warn("Draw a polygon, rectangle, circle, or line first.");
      return;
    }

    const sourceLogs = Array.isArray(preDrawingDisplayLocations)
      ? preDrawingDisplayLocations.filter((log) => !log?.is_generated_log)
      : [];
    if (!sourceLogs.length) {
      toast.warn("No nearby real logs are available to copy values from.");
      return;
    }

    const geometryType = latestDrawing.geometry?.type || latestDrawing.type;
    const spacingMeters = Math.max(5, Number(ui.drawCellSizeMeters) || projectLogGridSizeMeters || 50);
    const maxPoints = geometryType === "polyline" ? 500 : 1200;
    const MAX_LINE_LENGTH_METERS = 1000; // Log generation on a line is capped to 1 km.
    let sampledPoints;
    if (geometryType === "polyline") {
      const lineLength = getPolylineLengthMeters(getPolylinePath(latestDrawing.geometry));
      if (lineLength > MAX_LINE_LENGTH_METERS) {
        toast.warn(
          `Line is ${(lineLength / 1000).toFixed(2)} km — generating logs for the first 1 km only.`,
          { position: "bottom-right", autoClose: 3000 },
        );
      }
      sampledPoints = samplePolylineGeometry(
        latestDrawing.geometry,
        spacingMeters,
        maxPoints,
        MAX_LINE_LENGTH_METERS,
      );
    } else {
      sampledPoints = sampleAreaGeometry(latestDrawing.geometry, spacingMeters, maxPoints);
    }

    if (!sampledPoints.length) {
      toast.warn("Could not place logs inside the latest drawing.");
      return;
    }

    const drawingId = latestDrawing.id || Date.now();
    const nextGenerated = sampledPoints.map((point, index) =>
      buildGeneratedLog({ point, sourceLogs, index, drawingId }),
    );

    setGeneratedMapLogs((prev) => {
      const retained = (prev || []).filter(
        (log) => String(log?.generated_from_drawing_id) !== String(drawingId),
      );
      return [...retained, ...nextGenerated];
    });

    toast.success(
      `Filled ${nextGenerated.length} generated log${nextGenerated.length === 1 ? "" : "s"}.`,
      { position: "bottom-right", autoClose: 2500 },
    );
  }, [drawnShapeAnalytics, preDrawingDisplayLocations, projectLogGridSizeMeters, ui.drawCellSizeMeters]);

  const handleMapSnapshot = useCallback(async () => {
    if (!hasFilteringPolygons) {
      toast.warn("Raw filter polygon is required before taking a snapshot.");
      return;
    }

    const target = mapSnapshotContainerRef.current;
    if (!target) {
      toast.error("Map area not ready for snapshot.");
      return;
    }

    try {
      const map = mapRef.current;
      if (!map) {
        toast.error("Map is not ready yet.");
        return;
      }

      const html2canvas = (await import("html2canvas")).default;
      const canvas = await html2canvas(target, {
        backgroundColor: null,
        useCORS: true,
        scale: Math.min(2, window.devicePixelRatio || 1),
      });

      const mapBounds = map.getBounds?.();
      const zoom = Number(map.getZoom?.());
      if (!mapBounds || !Number.isFinite(zoom)) {
        toast.error("Map bounds not available for polygon snapshot.");
        return;
      }

      const toMercatorY = (lat) => {
        const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, Number(lat)));
        const rad = (clampedLat * Math.PI) / 180;
        return Math.log(Math.tan(Math.PI / 4 + rad / 2));
      };

      const ne = mapBounds.getNorthEast();
      const sw = mapBounds.getSouthWest();
      const westLng = sw.lng();
      const eastLng = ne.lng();
      const northY = toMercatorY(ne.lat());
      const southY = toMercatorY(sw.lat());
      const viewWidth = Math.max(1, target.clientWidth);
      const viewHeight = Math.max(1, target.clientHeight);

      const normalizeLng = (lng) => {
        let value = Number(lng);
        while (value < westLng) value += 360;
        return value;
      };

      const lngRange = (() => {
        let range = eastLng - westLng;
        if (range <= 0) range += 360;
        return range;
      })();

      const latLngToPixel = (pt) => {
        const lat = Number(pt?.lat);
        const lng = Number(pt?.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

        const xRatio = (normalizeLng(lng) - westLng) / lngRange;
        const yMerc = toMercatorY(lat);
        const yRatio = (northY - yMerc) / (northY - southY);

        return {
          x: xRatio * viewWidth,
          y: yRatio * viewHeight,
        };
      };

      const polygonRings = rawFilteringPolygons
        .map((poly) => {
          const ring = Array.isArray(poly?.paths?.[0])
            ? poly.paths[0]
            : Array.isArray(poly?.paths)
              ? poly.paths
              : [];
          return ring
            .map((pt) =>
              latLngToPixel({
                lat: pt?.lat ?? pt?.latitude,
                lng: pt?.lng ?? pt?.longitude,
              }),
            )
            .filter(Boolean);
        })
        .filter((ring) => ring.length >= 3);

      if (polygonRings.length === 0) {
        toast.error("No valid raw filter polygon found for snapshot.");
        return;
      }

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      polygonRings.forEach((ring) => {
        ring.forEach((pt) => {
          minX = Math.min(minX, pt.x);
          minY = Math.min(minY, pt.y);
          maxX = Math.max(maxX, pt.x);
          maxY = Math.max(maxY, pt.y);
        });
      });

      minX = Math.max(0, Math.floor(minX));
      minY = Math.max(0, Math.floor(minY));
      maxX = Math.min(viewWidth, Math.ceil(maxX));
      maxY = Math.min(viewHeight, Math.ceil(maxY));

      const cropWidth = Math.max(1, maxX - minX);
      const cropHeight = Math.max(1, maxY - minY);
      const scaleX = canvas.width / viewWidth;
      const scaleY = canvas.height / viewHeight;

      const outCanvas = document.createElement("canvas");
      outCanvas.width = Math.max(1, Math.round(cropWidth * scaleX));
      outCanvas.height = Math.max(1, Math.round(cropHeight * scaleY));
      const outCtx = outCanvas.getContext("2d");
      if (!outCtx) {
        toast.error("Unable to create snapshot canvas.");
        return;
      }

      outCtx.save();
      outCtx.beginPath();
      polygonRings.forEach((ring) => {
        ring.forEach((pt, index) => {
          const x = (pt.x - minX) * scaleX;
          const y = (pt.y - minY) * scaleY;
          if (index === 0) outCtx.moveTo(x, y);
          else outCtx.lineTo(x, y);
        });
        outCtx.closePath();
      });
      outCtx.clip();

      outCtx.drawImage(
        canvas,
        minX * scaleX,
        minY * scaleY,
        cropWidth * scaleX,
        cropHeight * scaleY,
        0,
        0,
        outCanvas.width,
        outCanvas.height,
      );
      outCtx.restore();

      const dataUrl = outCanvas.toDataURL("image/png");
      const link = document.createElement("a");
      const safeProjectName = String(project?.project_name || "unified-map")
        .trim()
        .replace(/[^a-z0-9_-]+/gi, "_")
        .replace(/^_+|_+$/g, "")
        .toLowerCase();
      link.href = dataUrl;
      link.download = `${safeProjectName || "unified-map"}_snapshot_${Date.now()}.png`;
      link.click();
      toast.success("Polygon-only map snapshot downloaded.");
    } catch (error) {
      console.error("Map snapshot failed:", error);
      toast.error("Failed to capture map snapshot.");
    }
  }, [hasFilteringPolygons, project?.project_name, rawFilteringPolygons]);

  const reloadData = useCallback(() => {
    refetchColors();
    setPdfSiteRevision((revision) => revision + 1);
    if (enableSiteToggle && typeof refetchSites === "function") refetchSites();
    if (enableDataToggle && dataToggle === "sample") refetchSample();
    if (
      (enableDataToggle && dataToggle === "prediction") ||
      (enableSiteToggle && siteToggle === "sites-prediction")
    ) {
      refetchPrediction();
    }
    if (showPolygons) refetchPolygons();
    if (areaEnabled) refetchAreaPolygons();
    if (showNeighbors) refetchNeighbors();
    if (showSessionNeighbors) refetchSessionNeighbors();
    if (showSubSession) refetchSubSessionAnalytics();
    if (shouldFetchDominanceDetails) refetchDominanceDetails();
  }, [
    enableDataToggle,
    enableSiteToggle,
    dataToggle,
    siteToggle,
    showPolygons,
    areaEnabled,
    showNeighbors,
    showSessionNeighbors,
    showSubSession,
    refetchSample,
    refetchPrediction,
    refetchPolygons,
    refetchAreaPolygons,
    refetchSites,
    refetchNeighbors,
    refetchSessionNeighbors,
    refetchSubSessionAnalytics,
    shouldFetchDominanceDetails,
    refetchDominanceDetails,
  ]);

  // Sites were added from outside the map (file upload or copy from another
  // project in the header's Import Site dialog): reload them.
  const reloadDataRef = useRef(reloadData);
  reloadDataRef.current = reloadData;
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleSitesChanged = (event) => {
      const eventProjectId = Number(event?.detail?.projectId);
      if (eventProjectId > 0 && eventProjectId !== Number(projectId)) return;
      if (typeof refetchSites === "function") refetchSites();
      reloadDataRef.current?.();
    };
    window.addEventListener("map:sitesChanged", handleSitesChanged);
    return () => window.removeEventListener("map:sitesChanged", handleSitesChanged);
  }, [projectId, refetchSites]);

  const filteredNeighbors = useMemo(() => {
    let data = polygonFilteredNeighborData || [];
    if (!data.length) return [];
    const { providers, bands, technologies } = dataFilters;
    const hasProviderFilter = providers?.length > 0;
    const hasBandFilter = bands?.length > 0;
    const hasTechFilter = technologies?.length > 0;
    if (hasProviderFilter || hasBandFilter || hasTechFilter) {
      data = data.filter((item) => {
        if (
          hasProviderFilter &&
          !providers.includes(getProviderDisplayName(item))
        )
          return false;
        if (
          hasTechFilter &&
          !technologies.includes(
            normalizeTechName(item?.networkType ?? item?.network ?? "", item?.neighbourBand ?? item?.primaryBand),
          )
        )
          return false;
        if (hasBandFilter) {
          const nb = String(item.neighbourBand);
          const pb = String(item.primaryBand);
          if (!bands.includes(nb) && !bands.includes(pb)) return false;
        }
        return true;
      });
    }
    return data;
  }, [
    polygonFilteredNeighborData,
    dataFilters,
  ]);

  const secondaryLegendLogs = useMemo(() => {
    if (!showSessionNeighbors || !Array.isArray(filteredNeighbors) || filteredNeighbors.length === 0) {
      return EMPTY_LIST;
    }

    return filteredNeighbors.map((neighbor, index) => {
      const neighborRsrp = Number.parseFloat(
        neighbor?.neighbourRsrp ?? neighbor?.neighbour_rsrp,
      );
      const neighborRsrq = Number.parseFloat(
        neighbor?.neighbourRsrq ?? neighbor?.neighbour_rsrq,
      );
      const neighborSinr = Number.parseFloat(
        neighbor?.neighbourSinr ?? neighbor?.neighbour_sinr,
      );
      const pci = neighbor?.neighbourPci ?? neighbor?.neighbour_pci ?? neighbor?.pci;
      const band =
        neighbor?.neighbourBand ?? neighbor?.neighborBand ?? neighbor?.neighbour_band ?? neighbor?.band;
      const technology =
        neighbor?.technology ?? neighbor?.networkType ?? neighbor?.network ?? "";

      return {
        ...neighbor,
        id: neighbor?.id ?? `secondary-legend-${index}`,
        rsrp: Number.isFinite(neighborRsrp) ? neighborRsrp : null,
        rsrq: Number.isFinite(neighborRsrq) ? neighborRsrq : null,
        sinr: Number.isFinite(neighborSinr) ? neighborSinr : null,
        pci,
        band,
        technology,
        networkType: technology,
        neighbourBand: band,
      };
    });
  }, [showSessionNeighbors, filteredNeighbors]);

  const secondaryMetricAvailability = useMemo(() => {
    const hasFiniteNumber = (value) => Number.isFinite(Number.parseFloat(value));
    const hasPciValue = (value) => {
      if (value === null || value === undefined) return false;
      const text = String(value).trim();
      if (!text || text.toLowerCase() === "n/a" || text.toLowerCase() === "null") return false;
      return Number.isFinite(Number.parseInt(text, 10));
    };

    return {
      rsrp: Array.isArray(filteredNeighbors) && filteredNeighbors.some((neighbor) =>
        hasFiniteNumber(neighbor?.neighbourRsrp ?? neighbor?.neighbour_rsrp),
      ),
      rsrq: Array.isArray(filteredNeighbors) && filteredNeighbors.some((neighbor) =>
        hasFiniteNumber(neighbor?.neighbourRsrq ?? neighbor?.neighbour_rsrq),
      ),
      sinr: Array.isArray(filteredNeighbors) && filteredNeighbors.some((neighbor) =>
        hasFiniteNumber(neighbor?.neighbourSinr ?? neighbor?.neighbour_sinr),
      ),
      pci: Array.isArray(filteredNeighbors) && filteredNeighbors.some((neighbor) =>
        hasPciValue(neighbor?.neighbourPci ?? neighbor?.neighbour_pci),
      ),
    };
  }, [filteredNeighbors]);

  const effectiveLegendLogs = useMemo(() => {
    if (Array.isArray(legendLogs) && legendLogs.length > 0) return legendLogs;
    if (showSessionNeighbors) return secondaryLegendLogs;
    return EMPTY_LIST;
  }, [legendLogs, showSessionNeighbors, secondaryLegendLogs]);

  const neighborLogsAvailable = useMemo(() => {
    const statsTotal =
      Number(sessionNeighborStats?.total) ||
      Number(sessionNeighborStats?.count) ||
      Number(sessionNeighborStats?.totalNeighbors) ||
      0;

    return Boolean(
      hasPassedNeighborsForSelection ||
        statsTotal > 0 ||
        (Array.isArray(sessionNeighborData) && sessionNeighborData.length > 0) ||
        (Array.isArray(filteredNeighbors) && filteredNeighbors.length > 0),
    );
  }, [
    hasPassedNeighborsForSelection,
    sessionNeighborStats,
    sessionNeighborData,
    filteredNeighbors,
  ]);

  useEffect(() => {
    if (colorBy === "mac_detail" && showSessionNeighbors) {
      setShowSessionNeighbors(false);
      return;
    }
    if (!sessionNeighborLoading && !neighborLogsAvailable && showSessionNeighbors) {
      setShowSessionNeighbors(false);
    }
  }, [colorBy, neighborLogsAvailable, sessionNeighborLoading, showSessionNeighbors]);

  useEffect(() => {
    if (colorBy !== "mac_detail" && autoShowSessionNeighbors && neighborLogsAvailable) {
      setShowSessionNeighbors(true);
    }
  }, [autoShowSessionNeighbors, colorBy, neighborLogsAvailable]);

  useEffect(() => {
    setOpacity(buildingsVisible ? 0 : 0.8);
  }, [buildingsVisible]);

  const handlePolygonMouseOver = useCallback((poly, e) => {
    setHoveredPolygon(poly);
    setHoverPosition({ x: e.domEvent.clientX, y: e.domEvent.clientY });
  }, []);

  const handlePolygonMouseMove = useCallback((e) => {
    setHoverPosition({ x: e.domEvent.clientX, y: e.domEvent.clientY });
  }, []);

  const handlePolygonMouseOut = useCallback(() => {
    setHoveredPolygon(null);
    setHoverPosition(null);
  }, []);

  const handleNavigateToMultiView = useCallback(() => {
    const url = `/multi-map?session=${sessionIds.join(",")}&project_id=${projectId || ""}`;
    navigate(url, {
      state: {
        // Pass the unfiltered session samples so Multi Map starts with all
        // initial samples instead of whatever attribute filter was active here.
        locations: locations,
        neighborData: polygonFilteredNeighborData,
        thresholds: effectiveThresholds,
        project: project,
        // Let Multi Map preselect the same filter/KPI that was active here,
        // so the initial view still matches what the user was looking at.
        initialFilters: dataFilters,
        initialMetric: selectedMetric,
      },
    });
  }, [
    sessionIds,
    projectId,
    navigate,
    locations,
    polygonFilteredNeighborData,
    effectiveThresholds,
    project,
    dataFilters,
    selectedMetric,
  ]);

  const handleBack = useCallback(() => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      navigate(-1);
      return;
    }
    navigate("/viewProject", { replace: true });
  }, [navigate]);

  const handleToggleControls = useCallback(() => {
    setIsSideOpen((prev) => !prev);
  }, []);

  const handleToggleAnalytics = useCallback(() => {
    setShowAnalytics((prev) => !prev);
  }, []);

  const handleCloseAnalytics = useCallback(() => {
    setShowAnalytics(false);
  }, []);

  const handleSidebarOpenChange = useCallback((isOpen) => {
    setIsSideOpen(isOpen);
  }, []);

  const handleAddSiteClick = useCallback(() => {
    if (!Number.isFinite(Number(projectId)) || Number(projectId) <= 0) {
      toast.error("Please select a valid project before adding a site.");
      return;
    }
    setHotspotPicking(null);
    setHotspotDraft(null);
    setAddSiteMode(true);
    addSiteModeRef.current = true;
    toast.info("Click on the map to pick a location for the new site", {
      autoClose: 4000,
    });
  }, [projectId]);



  const applyHoveredLog = useCallback(() => {
    const log = pendingHoverLogRef.current;

    if (!log) {
      if (lastHoverIdentityRef.current !== null) {
        lastHoverIdentityRef.current = null;
        setHoveredLog(null);
        setHoveredCellId(null);
      }
      return;
    }

    const pci = log?.pci ?? log?.PCI ?? log?.cell_id ?? log?.physical_cell_id;
    const normalizedPci = pci !== null && pci !== undefined ? String(pci).trim() : null;
    const normalizedLat =
      log?.lat ?? log?.latitude ?? log?.Lat ?? log?.Latitude ?? null;
    const normalizedLng =
      log?.lng ?? log?.lon ?? log?.longitude ?? log?.Lng ?? log?.Longitude ?? null;
    const hoverIdentity = [
      String(log?.id ?? log?.Id ?? ""),
      String(log?.session_id ?? log?.sessionId ?? ""),
      String(log?.timestamp ?? ""),
      String(normalizedLat ?? ""),
      String(normalizedLng ?? ""),
      String(normalizedPci ?? ""),
    ].join("|");

    if (hoverIdentity === lastHoverIdentityRef.current) {
      return;
    }

    lastHoverIdentityRef.current = hoverIdentity;
    setHoveredLog({
      lat: normalizedLat,
      lng: normalizedLng,
      latitude: normalizedLat,
      longitude: normalizedLng,
      pci: log?.pci ?? log?.PCI ?? null,
      PCI: log?.PCI ?? log?.pci ?? null,
      cell_id: log?.cell_id ?? null,
      physical_cell_id: log?.physical_cell_id ?? null,
    });
    setHoveredCellId(normalizedPci);
  }, []);

  const handleMarkerHover = useCallback((hoverInfo) => {
    pendingHoverLogRef.current = hoverInfo?.object || hoverInfo || null;
    if (hoverRafRef.current != null || typeof window === "undefined") return;

    hoverRafRef.current = window.requestAnimationFrame(() => {
      hoverRafRef.current = null;
      applyHoveredLog();
    });
  }, [applyHoveredLog]);

  const handleSubSessionSelect = useCallback((target) => {
    if (!target) {
      setSelectedSubSessionTarget(null);
      setSelectedSubSessionTargets([]);
      return;
    }

    const normalizedTarget = {
      sessionId: target.sessionId ?? null,
      subSessionId: target.subSessionId ?? null,
      markerId: target.markerId ?? null,
      position: target.position ?? null,
      source: target.source ?? "sub-session",
    };

    const targetKey =
      normalizedTarget.markerId != null
        ? `marker:${String(normalizedTarget.markerId)}`
        : `session:${String(normalizedTarget.sessionId)}|sub:${String(normalizedTarget.subSessionId)}`;

    let nextTargets = [];
    let shouldPan = true;

    setSelectedSubSessionTargets((previous) => {
      const existing = Array.isArray(previous) ? previous : [];
      const exists = existing.some((item) => {
        const itemKey =
          item?.markerId != null
            ? `marker:${String(item.markerId)}`
            : `session:${String(item?.sessionId)}|sub:${String(item?.subSessionId)}`;
        return itemKey === targetKey;
      });

      if (target.toggle) {
        nextTargets = exists
          ? existing.filter((item) => {
              const itemKey =
                item?.markerId != null
                  ? `marker:${String(item.markerId)}`
                  : `session:${String(item?.sessionId)}|sub:${String(item?.subSessionId)}`;
              return itemKey !== targetKey;
            })
          : [...existing, normalizedTarget];
        shouldPan = !exists;
      } else {
        nextTargets = [normalizedTarget];
      }

      return nextTargets;
    });

    setSelectedSubSessionTarget((previous) => {
      if (target.toggle && previous?.markerId != null && previous.markerId === normalizedTarget.markerId) {
        const stillSelected = nextTargets.some((item) => item.markerId === previous.markerId);
        return stillSelected ? normalizedTarget : nextTargets[nextTargets.length - 1] ?? null;
      }

      if (target.toggle && target.markerId == null && previous?.markerId == null) {
        const sameSession =
          previous?.sessionId === normalizedTarget.sessionId &&
          previous?.subSessionId === normalizedTarget.subSessionId;
        if (sameSession) {
          const stillSelected = nextTargets.some(
            (item) =>
              item.markerId == null &&
              item.sessionId === previous.sessionId &&
              item.subSessionId === previous.subSessionId,
          );
          return stillSelected ? normalizedTarget : nextTargets[nextTargets.length - 1] ?? null;
        }
      }

      return nextTargets[nextTargets.length - 1] ?? null;
    });

    if (!shouldPan) {
      return;
    }

    const position = normalizedTarget.position;
    const lat = Number(position?.lat);
    const lng = Number(position?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (!mapRef.current) return;

    if (nextTargets.length > 1 && window?.google?.maps?.LatLngBounds) {
      const bounds = new window.google.maps.LatLngBounds();
      nextTargets.forEach((item) => {
        const itemLat = Number(item?.position?.lat);
        const itemLng = Number(item?.position?.lng);
        if (Number.isFinite(itemLat) && Number.isFinite(itemLng)) {
          bounds.extend({ lat: itemLat, lng: itemLng });
        }
      });

      if (!bounds.isEmpty()) {
        mapRef.current.fitBounds(bounds, 80);
        return;
      }
    }

    mapRef.current.panTo({ lat, lng });
    const currentZoom = mapRef.current.getZoom?.();
    if (!Number.isFinite(currentZoom) || currentZoom < 17) {
      mapRef.current.setZoom(17);
    }
  }, []);

  const handleSubSessionMarkerSelect = useCallback((marker) => {
    if (!marker) {
      setSelectedSubSessionTarget(null);
      return;
    }

    handleSubSessionSelect({
      sessionId: marker.sessionId,
      subSessionId: marker.subSessionId,
      markerId: marker.id,
      position: marker.position,
      resultStatus: marker.resultStatus,
      source: "marker",
      toggle: false,
    });
  }, [handleSubSessionSelect]);

  const uniqueBands = useMemo(() => {
    if (!siteData || !siteData.length) return [];
    const paramSet = new Set();
    siteData.forEach((s) => {
      const bandVal = s.Band || s.band;
      if (bandVal) {
        const normalized = normalizeBandName(bandVal);
        if (normalized && normalized !== "Unknown") {
          paramSet.add(normalized);
        }
      }
    });
    return Array.from(paramSet).sort();
  }, [siteData]);

  const uniquePcis = useMemo(() => {
    if (!siteData || !siteData.length) return [];
    const paramSet = new Set();
    siteData.forEach((s) => {
      // Check various casing for PCI
      const val = s.Pci !== undefined ? s.Pci : (s.pci !== undefined ? s.pci : s.PCI);
      if (val !== undefined && val !== null && val !== "") {
        const num = Number(val);
        if (!isNaN(num)) paramSet.add(num);
      }
    });
    return Array.from(paramSet).sort((a, b) => a - b);
  }, [siteData]);

  const uniquePcisFromLogs = useMemo(() => {
    const pciSet = new Set();
    const processItem = (item) => {
      const pci = item.pci ?? item.PCI ?? item.cell_id ?? item.physical_cell_id;
      if (pci !== undefined && pci !== null && pci !== "") {
        const num = Number(pci);
        if (!isNaN(num)) pciSet.add(num);
      }
    };
    (locations || []).forEach(processItem);
    (polygonFilteredNeighborData || []).forEach(processItem);
    return pciSet;
  }, [locations, polygonFilteredNeighborData]);

  const combinedBands = useMemo(() => {
    // Merge bands from logs (availableFilterOptions) and sites (uniqueBands)
    const set = new Set([...(availableFilterOptions?.bands || []), ...uniqueBands]);
    return Array.from(set).sort((a, b) => {
      const numA = parseInt(a.replace(/\D/g, '')) || 0;
      const numB = parseInt(b.replace(/\D/g, '')) || 0;
      return numA - numB;
    });
  }, [availableFilterOptions, uniqueBands]);

  const combinedPcis = useMemo(() => {
    // Merge PCIs from logs and sites
    const set = new Set([...uniquePcisFromLogs, ...uniquePcis]);
    return Array.from(set).sort((a, b) => a - b);
  }, [uniquePcisFromLogs, uniquePcis]);

  const siteOperatorOptions = useMemo(() => {
    if (!Array.isArray(siteData) || siteData.length === 0) return [];
    const set = new Set();
    siteData.forEach((s) => {
      const providerName = normalizeProviderName(
        s?.provider ??
          s?.Provider ??
          s?.cluster ??
          s?.Cluster ??
          s?.operator ??
          s?.Operator ??
          s?.network ??
          s?.Network ??
          "",
      );
      if (providerName && !isUnknownOption(providerName)) {
        set.add(providerName);
      }
    });
    return Array.from(set).sort();
  }, [siteData]);

  const siteFilterOptions = useMemo(() => {
    const technologies = new Set();
    const operators = new Set();
    const bands = new Set();
    const pcis = new Set();

    (siteData || []).forEach((site) => {
      const technologyName = normalizeTechName(
        site?.technology ?? site?.Technology ?? site?.network ?? site?.Network ?? "",
        site?.band ?? site?.Band,
      );
      if (technologyName && !isUnknownOption(technologyName)) {
        technologies.add(technologyName);
      }

      const operatorName = normalizeProviderName(
        site?.provider ??
          site?.Provider ??
          site?.cluster ??
          site?.Cluster ??
          site?.operator ??
          site?.Operator ??
          site?.network ??
          site?.Network ??
          "",
      );
      if (operatorName && !isUnknownOption(operatorName)) {
        operators.add(operatorName);
      }

      const bandName = normalizeBandName(site?.band ?? site?.Band ?? "");
      if (bandName && !isUnknownOption(bandName)) {
        bands.add(bandName);
      }

      const pciValue = site?.pci ?? site?.Pci ?? site?.PCI;
      if (pciValue !== undefined && pciValue !== null && String(pciValue).trim() !== "") {
        pcis.add(String(pciValue).trim());
      }
    });

    return {
      technologies: Array.from(technologies).sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: "base" }),
      ),
      operators: Array.from(operators).sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: "base" }),
      ),
      bands: Array.from(bands).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
      ),
      pcis: Array.from(pcis).sort((a, b) => Number(a) - Number(b)),
    };
  }, [siteData]);

  if (mapsConfigError)
    return (
      <div className="flex items-center justify-center h-screen text-red-500">
        Map loading error: {mapsConfigError}
      </div>
    );
  if (loadError && viewMode !== "indoor")
    return (
      <div className="flex items-center justify-center h-screen text-red-500">
        Map loading error: {getGoogleMapsErrorMessage(loadError)}
      </div>
    );
  if (!isLoaded && viewMode !== "indoor")
    return (
      <div className="flex items-center justify-center h-screen">
        <Spinner />
      </div>
    );

  return (
    <div className="h-full min-h-0 w-full overflow-hidden flex flex-col bg-gray-800">
      <UnifiedHeader
        onSettingsSaved={refetchColors}
        onBack={handleBack}
        onToggleControls={handleToggleControls}
        onLeftToggle={handleToggleAnalytics}
        isControlsOpen={isSideOpen}
        showAnalytics={showAnalytics}
        projectId={projectId}
        sessionIds={sessionIds}
        project={project}
        setProject={setProject}
        opacity={opacity}
        setOpacity={setOpacity}
        logRadius={logRadius}
        setLogRadius={setLogRadius}
        neighborLogsAvailable={neighborLogsAvailable}
        neighborSquareSize={neighborSquareSize}
        setNeighborSquareSize={setNeighborSquareSize}
        triangleSizeAvailable={triangleSizeAvailable}
        triangleScaleMultiplier={triangleScaleMultiplier}
        setTriangleScaleMultiplier={handleTriangleScaleMultiplierChange}
        defaultSiteBeamwidth={defaultSiteBeamwidth}
        setDefaultSiteBeamwidth={setDefaultSiteBeamwidth}
        ui={ui}
        onUIChange={handleUIChange}
        onFillWithLogs={handleFillWithLogs}
        onOpenMultiView={handleNavigateToMultiView}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        gridViewEnabled={enableGrid}
        onGridViewToggle={setEnableGrid}
        canEnableGridView={canEnableUnifiedGridView}
        onMapSnapshot={handleMapSnapshot}
        onAddSiteClick={handleAddSiteClick}
        onHotspotClick={handleHotspotToggle}
        hotspotMode={Boolean(hotspotPicking)}
        enableSiteToggle={enableSiteToggle}
        siteToggle={siteToggle}
        setSiteToggle={setSiteToggle}
        sitePredictionVersion={sitePredictionVersion}
        setSitePredictionVersion={setUnifiedSitePredictionVersion}
        sitePredictionScenarioId={sitePredictionScenarioId}
        setSitePredictionScenarioId={setSitePredictionScenarioId}
        sitePredictionScenarioOptions={sitePredictionScenarioOptions}
        onDeleteSitePredictionScenario={handleDeleteSitePredictionScenario}
        siteLabelField={siteLabelField}
        setSiteLabelField={setSiteLabelField}
        storedGridOpacity={storedGridOpacity}
        setStoredGridOpacity={setStoredGridOpacity}
        isRestoringFromStorage={isRestoringFromStorage}
      />

      {showAnalytics && (
        <Suspense
          fallback={
            <div className="fixed right-4 top-20 z-[1000] rounded-lg bg-slate-900/90 p-3 shadow-lg">
              <Spinner />
            </div>
          }
        >
          <UnifiedDetailLogs
            pdfSiteNamesAvailable={pdfSiteNamesAvailable}
            locations={deferredAnalyticsPanelLocations}
            allFilteredLocations={deferredAnalyticsPanelFilteredLocations}
            rawLocations={deferredRawAnalyticsLocations}
            rawFilteredLocations={deferredRawAnalyticsFilteredLocations}
            mapPlotLocations={isDataPredictionMode ? EMPTY_LIST : deferredGridDisplayLocations}
            onHighlightLogs={setHighlightedLogs}
            totalLocations={locations?.length || 0}
            filteredCount={finalDisplayLocations?.length || 0}
            dataToggle={dataToggle}
            enableDataToggle={enableDataToggle}
            selectedMetric={selectedMetric}
            siteData={siteData}
            durationTime={durationTime}
            siteToggle={siteToggle}
            enableSiteToggle={enableSiteToggle}
            showSiteMarkers={showSiteMarkers}
            showSiteSectors={showSiteSectors}
            polygons={displayPolygons}
            visiblePolygons={visiblePolygons}
            polygonSource={polygonSource}
            showPolygons={showPolygons}
            onlyInsidePolygons={onlyInsidePolygons}
            coverageHoleFilters={coverageHoleFilters}
            viewport={viewport}
            distance={distance}
            mapCenter={mapCenter}
            projectId={projectId}
            l3Enabled={l3Enabled}
            sessionIds={sessionIds}
            isLoading={isLoading}
            thresholds={effectiveThresholds}
            appSummary={appSummary}
            InpSummary={inpSummary}
            tptVolume={tptVolume}
            logArea={inpSummary}
            indoor={indoor}
            outdoor={outdoor}
            technologyTransitions={technologyTransitions}
            bandTransitions={bandTransitions}
            pciTransitions={pciTransitions}
            techHandOver={techHandOver}
            bandHandover={bandHandover}
            pciHandover={pciHandover}
            dataFilters={dataFilters}
            availableBands={availableFilterOptions?.bands || []}
            availableTechnologies={availableFilterOptions?.technologies}
            availableL3Kpis={availableFilterOptions?.macDetailFields || []}
            reportTechnologyRawValues={availableFilterOptions?.technologyRawValues}
            hasProjectPolygon={hasExistingProjectPolygonBoundary}
            bestNetworkEnabled={bestNetworkEnabled}
            bestNetworkStats={bestNetworkStats}
            onClose={handleCloseAnalytics}
            n78NeighborLoading={sessionNeighborLoading}
            showN78Neighbors={showSessionNeighbors}
            n78NeighborStats={sessionNeighborStats}
            n78NeighborData={filteredNeighbors}
            showSubSession={showSubSession}
            subSessionData={subSessionData}
            subSessionSummary={subSessionSummary}
            subSessionLoading={subSessionLoading}
            subSessionRequestedIds={subSessionRequestedIds}
            selectedSubSessionTarget={selectedSubSessionTarget}
            selectedSubSessionTargets={selectedSubSessionTargets}
            onSubSessionSelect={handleSubSessionSelect}
            drawnShapeAnalytics={drawnShapeAnalytics}
            activeTabExternal={analyticsActiveTab}
            onActiveTabExternalChange={setAnalyticsActiveTab}
            showInsights={showInsights}
            insights={insights}
            selectedInsightId={selectedInsightId}
            onInsightSelect={setSelectedInsightId}
            predictionExportContext={predictionExportContext}
            projectName={project?.project_name}
            sitePredictionVersion={sitePredictionVersion}
            enableGrid={enableGrid}
            gridCellStats={gridCellStats}
            canEnableGridView={canEnableUnifiedGridView}
            lteGridEnabled={lteGridEnabled}
            lteGridSizeMeters={lteGridSizeMeters}
            isCellSiteGridMode={isCellSiteGridMode}
            isDeltaSiteGridMode={isDeltaSiteGridMode}
            deltaGridScope={deltaGridScope}
            storedGridMetricMode={storedGridMetricMode}
            comparisonGridScenarioId={projectCoverageScenario?.gridScenarioId}
            comparisonSiteScenarioId={projectCoverageScenario?.siteScenarioId}
            storedGridTechnology={storedGridTechnology}
            storedGridUpdatedAt={deltaGridApiState.lastUpdatedAt}
            siteScenarioListRevision={siteScenarioListRevision}
            conditionLogsLocations={legendLogs}
            conditionSectorLocations={finalDisplayLocations}
            gridViewEnabled={isUnifiedGridView}
            gridViewSummary={gridFilteredData.summary}
          />
        </Suspense>
      )}

      <div className="flex flex-1 min-h-0">
        {shouldRenderSidebar && (
          <Suspense fallback={null}>
            <UnifiedMapSidebar
        open={isSideOpen}
        pciThreshold={pciThreshold}
        supportsSessionFilters={isSampleMode}
        dominanceThreshold={dominanceThreshold}
        setDominanceThreshold={setDominanceThreshold}
        setPciThreshold={setPciThreshold}
        onOpenChange={handleSidebarOpenChange}
        enableDataToggle={enableDataToggle}
        setEnableDataToggle={setEnableDataToggle}
        dataToggle={dataToggle}
        modeMethod={modeMethod}
        setModeMethod={setModeMethod}
        predictionLoading={predictionLoading}
        predictionDataUnavailable={predictionDataUnavailable}
        siteLabelField={siteLabelField}
        setSiteLabelField={setSiteLabelField}
        setTechHandover={setTechHandOver}
        techHandover={techHandOver}
        technologyTransitions={technologyTransitions}
        setDataToggle={setDataToggle}
        enableSiteToggle={enableSiteToggle}
        setEnableSiteToggle={setEnableSiteToggle}
        bandHandover={bandHandover}
        setBandHandover={setBandHandover}
        bandTransitions={bandTransitions}
        pciHandover={pciHandover}
        setPciHandover={setPciHandover}
        pciTransitions={pciTransitions}
        siteToggle={siteToggle}
        siteRowCount={siteData?.length || 0}
        sitePredictionVersion={sitePredictionVersion}
        setSitePredictionVersion={setUnifiedSitePredictionVersion}
        sitePredictionScenarioId={sitePredictionScenarioId}
        setSitePredictionScenarioId={setSitePredictionScenarioId}
        sitePredictionScenarioOptions={sitePredictionScenarioOptions}
        onOptimizationScenarioChange={selectCoverageScenario}
        onDeleteSitePredictionScenario={handleDeleteSitePredictionScenario}
        showSessionNeighbors={showSessionNeighbors}
        setShowSessionNeighbors={setShowSessionNeighbors}
        showInsights={showInsights}
        setShowInsights={setShowInsights}
        showHotspots={showHotspots}
        setShowHotspots={setShowHotspots}
        hotspotsLoading={hotspotsLoading}
        hotspotsError={hotspotsError}
        hotspotCount={hotspots.length}
        insightsLoading={insightsLoading}
        neighborLogsAvailable={neighborLogsAvailable}
        sessionNeighborLoading={sessionNeighborLoading}
        gridCellStats={gridCellStats}
        showNumCells={showNumCells}
        setShowNumCells={setShowNumCells}
        showMetricLabels={showMetricLabels}
        setShowMetricLabels={setShowMetricLabels}
        setSiteToggle={setSiteToggle}
        projectId={projectId}
        sessionIds={sessionIds}
        getCachedNetworkLogsForPrediction={getCachedNetworkLogsForPrediction}
        metric={selectedMetric}
        setMetric={setSelectedMetric}
        coverageHoleFilters={coverageHoleFilters}
        setCoverageHoleFilters={setCoverageHoleFilters}
        includePredictionInCoverageHoles={includePredictionInCoverageHoles}
        setIncludePredictionInCoverageHoles={setIncludePredictionInCoverageHoles}
        dataFilters={dataFilters}
        setDataFilters={setDataFilters}
        siteFilters={siteFilters}
        setSiteFilters={setSiteFilters}
        siteFilterOptions={siteFilterOptions}
        availableFilterOptions={availableFilterOptions}
        siteOperatorOptions={siteOperatorOptions}
        colorBy={colorBy}
        setColorBy={setColorBy}
        ui={ui}
        pciRange={pciRange}
        onUIChange={handleUIChange}
        onOpenMultiView={handleNavigateToMultiView}
        showPolygons={showPolygons}
        setShowPolygons={setShowPolygons}
        showClutterTiles={clutterTilesEnabled}
        setShowClutterTiles={setShowClutterTiles}
        clutterSetupLocked={clutterSetupLocked}
        buildingsSetupLocked={buildingsSetupLocked}
        clutterSetupIncomplete={projectSetup.clutterIncomplete || ""}
        clutterTilesAvailable={CLUTTER_TILES_FEATURE_AVAILABLE}
        clutterTileCount={clutterTiles.length}
        clutterTileLoading={clutterTileLoading}
        clutterTileError={clutterTileError}
        clutterTilesHaveMore={clutterTilesHaveMore}
        sourceGeometryLayers={sourceGeometryLayers}
        setSourceGeometryLayers={setSourceGeometryLayers}
        sourceGeometryCount={savedSourceGeometries.length}
        sourceGeometryLoading={savedSourceGeometryLoading}
        sourceGeometryError={savedSourceGeometryError}
        sourceGeometryHasMore={savedSourceGeometryHasMore}
        polygonSource={polygonSource}
        setPolygonSource={setPolygonSource}
        buildingBorderEnabled={buildingBorderEnabled}
        setBuildingBorderEnabled={setBuildingBorderEnabled}
        projectPolygonEditEnabled={projectPolygonEditEnabled}
        setProjectPolygonEditEnabled={setProjectPolygonEditEnabled}
        canSaveDrawnPolygonToProject={canSaveDrawnPolygonToProject}
        newProjectPolygonName={newProjectPolygonName}
        setNewProjectPolygonName={setNewProjectPolygonName}
        isSavingProjectPolygon={isSavingProjectPolygon}
        onSaveDrawnPolygonToProject={handleSaveDrawnPolygonToProject}
        editedProjectPolygonCount={editedProjectPolygonCount}
        isSavingEditedProjectPolygons={isSavingEditedProjectPolygons}
        onSaveEditedProjectPolygons={handleSaveEditedProjectPolygons}
        onDiscardEditedProjectPolygons={handleDiscardEditedProjectPolygons}
        ltePredictionUseBuildings={ltePredictionUseBuildings}
        setLtePredictionUseBuildings={setLtePredictionUseBuildings}
        onlyInsidePolygons={onlyInsidePolygons}
        polygonCount={polygons?.length || 0}
        filterPolygons={rawFilteringPolygons}
        showSiteMarkers={showSiteMarkers}
        setShowSiteMarkers={setShowSiteMarkers}
        showSiteSectors={showSiteSectors}
        setShowSiteSectors={setShowSiteSectors}
        loading={isLoading}
        reloadData={reloadData}
        isZoomLocked={isZoomLocked}
        setIsZoomLocked={setIsZoomLocked}
        currentZoom={mapZoom}
        onResetZoom={handleResetZoom}
        showNeighbors={showNeighbors}
        setShowNeighbors={setShowNeighbors}
        showSubSession={showSubSession}
        setShowSubSession={setShowSubSession}
        subSessionTypeFilter={subSessionTypeFilter}
        setSubSessionTypeFilter={setSubSessionTypeFilter}
        secondaryMetricAvailability={secondaryMetricAvailability}
        subSessionMarkerCount={visibleSubSessionMarkers?.length || 0}
        subSessionLoading={subSessionLoading}
        subSessionError={subSessionError}
        neighborStats={neighborStats}
        areaEnabled={areaEnabled}
        setAreaEnabled={setAreaEnabled}
        areaZoneCount={areaData?.length || 0}
        areaZoneLoading={areaLoading}
        areaZoneError={areaError}
        enableGrid={enableGrid}
        setEnableGrid={setEnableGrid}
        gridSizeMeters={gridSizeMeters}
        logSizeMeters={projectLogGridSizeMeters}
        setGridSizeMeters={setGridSizeMeters}
        onSaveLogGridSize={handleSaveLogGridSize}
        logGridSaving={logGridSaving}
        gridAggregationSummary={gridFilteredData.summary}
        canEnableGridView={canEnableUnifiedGridView}
        lteGridAvailable={lteGridAvailable}
        lteGridSizeMeters={lteGridSizeMeters}
        setLteGridSizeMeters={setLteGridSizeMeters}
        lteGridAggregationMethod={lteGridAggregationMethod}
        setLteGridAggregationMethod={handleLteGridAggregationMethodChange}
        loadedSectorGridOptions={loadedSectorGridOptions}
        sectorGridSettings={sectorGridSettings}
        onSectorGridSettingChange={handleSectorGridSettingChange}
        storedGridVersion={storedGridVersion}
        setStoredGridVersion={setStoredGridVersion}
        storedGridTechnology={storedGridTechnology}
        setStoredGridTechnology={handleUnifiedTechnologyChange}
        storedGridScenarioId={storedGridScenarioId}
        setStoredGridScenarioId={setStoredGridScenarioId}
        storedGridScenarioOptions={storedGridScenarioOptions}
        storedGridMetricMode={storedGridMetricMode}
        setStoredGridMetricMode={setStoredGridMetricMode}
        deltaGridScope={deltaGridScope}
        setDeltaGridScope={setDeltaGridScope}
        deltaGridApiState={deltaGridApiState}
        onDeltaGridComputeStore={handleDeltaGridComputeStore}
        onDeltaGridFetchStored={handleDeltaGridManualFetch}
        onDeleteStoredGridScenario={handleDeleteStoredGridScenario}
        onRenameStoredGridScenario={handleRenameStoredGridScenario}
        mlGridEnabled={mlGridEnabled}
        setMlGridEnabled={setMlGridEnabled}
        mlGridSize={mlGridSize}
        setMlGridSize={setMlGridSize}
        mlGridAggregation={mlGridAggregation}
        setMlGridAggregation={setMlGridAggregation}
        bestNetworkEnabled={bestNetworkEnabled}
        setBestNetworkEnabled={setBestNetworkEnabled}
        bestNetworkWeights={bestNetworkWeights}
        setBestNetworkWeights={setBestNetworkWeights}
        bestNetworkOptions={bestNetworkOptions}
        setBestNetworkOptions={setBestNetworkOptions}
        bestNetworkStats={bestNetworkStats}
        coverageViolationThreshold={coverageViolationThreshold}
        setCoverageViolationThreshold={setCoverageViolationThreshold}
        onAddSiteClick={handleAddSiteClick}
        onSessionIdsChange={handleSessionIdsChange}
      />
          </Suspense>
        )}

      <div className="flex-1 relative overflow-hidden min-w-0">
        <LoadingProgress
          progress={sampleProgress}
          loading={sampleLoading && enableDataToggle && dataToggle === "sample"}
          updating={fetchedSampleDataset.loading && fetchedSampleDataset.complete && fetchedSampleDataset.rows.length > 0}
        />

        {shouldShowLegend && !bestNetworkEnabled && (
          <MapLegend
            thresholds={effectiveThresholds}
            selectedMetric={legendSelectedMetric}
            colorBy={legendColorBy}
            showOperators={legendColorBy === "provider"}
            showBands={legendColorBy === "band"}
            showTechnologies={legendColorBy === "technology"}
            showSignalQuality={!legendColorBy || legendColorBy === "metric"}
            availableFilterOptions={availableFilterOptions}
            logs={effectiveLegendLogs}
            activeFilter={legendFilter}
            onFilterChange={setLegendFilter}
          />
        )}

        <SiteLegend
          enabled={enableSiteToggle}
          sites={siteData}
          colorMode={siteLegendColorMode}
          isLoading={siteLoading}
          dataReady={siteComplete || siteOutcome === "partial" || siteOutcome === "failed"}
          scopeKey={JSON.stringify([
            projectId,
            siteToggle,
            sitePredictionVersion,
            sitePredictionScenarioId,
            sessionIds,
          ])}
          sitePredictionVersion={sitePredictionVersion}
          activeFilter={siteLegendFilter}
          onFilterChange={setSiteLegendFilter}
          colorOverrides={siteColorOverrides}
          onColorChange={handleSiteLegendColorChange}
        />

        <BestNetworkLegend
          stats={bestNetworkStats}
          providerColors={bestNetworkProviderColors}
          enabled={bestNetworkEnabled}
        />

        <HandoverLegend
          techEnabled={techHandOver}
          bandEnabled={bandHandover}
          pciEnabled={pciHandover}
          technologyTransitions={technologyTransitions}
          bandTransitions={bandTransitions}
          pciTransitions={pciTransitions}
          selectedPairs={handoverLegendSelectedPairs}
          onTogglePair={handleHandoverLegendPairToggle}
          onClearTypeSelection={handleHandoverLegendTypeClear}
        />

        {canSaveDrawnPolygonToProject && (
          <div className="absolute bottom-4 right-4 z-[600] w-[280px] rounded-xl border border-blue-500/30 bg-slate-950/92 p-3 shadow-xl backdrop-blur-sm">
            <div className="text-sm font-semibold text-white">
              Save Shape
            </div>
            <div className="mt-1 text-xs text-slate-300">
              Save the drawn shape to {saveDrawnPolygonTargetLabel}.
            </div>
            <input
              value={newProjectPolygonName}
              onChange={(e) => setNewProjectPolygonName(e.target.value)}
              placeholder="Shape name"
              className="mt-3 h-9 w-full rounded-md border border-slate-700 bg-slate-900 px-3 text-sm text-white outline-none transition focus:border-blue-500"
            />
            <button
              type="button"
              onClick={handleSaveDrawnPolygonToProject}
              disabled={isSavingProjectPolygon || !newProjectPolygonName.trim()}
              className="mt-3 h-9 w-full rounded-md bg-blue-600 text-sm font-medium text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSavingProjectPolygon ? "Saving..." : "Save Shape"}
            </button>
          </div>
        )}

        <div ref={mapSnapshotContainerRef} className="relative h-full w-full">
          {showInitialMapSpinner ? (
            <div className="flex items-center justify-center h-full bg-gray-100 dark:bg-gray-700">
              <Spinner />
            </div>
          ) : (
            <MapWithMultipleCircles
              isLoaded={isLoaded}
              loadError={loadError}
              locations={isDataPredictionMode ? EMPTY_LIST : deferredGridDisplayLocations}
              thresholds={effectiveThresholds}
              selectedMetric={selectedMetric}
              areaData={areaData}
              // REMOVED legacy props to prevent ghost lines:
              // technologyTransitions={technologyTransitions}
              // techHandOver={techHandOver}
              onMarkerHover={handleMarkerHover} // Pass the new handler
              hoveredCellId={hoveredCellId}
              colorBy={effectiveGridColorBy}
              activeMarkerIndex={null}
              onMarkerClick={() => { }}
              options={mapOptions}
              center={mapCenter}
              defaultZoom={mapZoom}
              fitToLocations={(locationsToDisplay?.length || 0) > 0}
              datasetIdentity={mapDatasetIdentity}
              datasetRevision={renderedMapDisplayDataset.revision}
              datasetLoading={activeDatasetLoading}
              datasetComplete={renderedMapDisplayDataset.complete}
              secondaryRevision={hasPassedNeighborsForSelection ? 1 : renderedNeighborDataset.revision}
              secondaryReady={showSessionNeighbors && (hasPassedNeighborsForSelection || (renderedNeighborDataset.complete && !sessionNeighborLoading && !sessionNeighborError))}
              fitSessionIds={sessionIds}
              fitRequestId={mapFitRequestId}
              showNumCells={showNumCells}
              showMetricLabels={showMetricLabels}
              overlapDrawOrder={ui.overlapDrawOrder}
              drawingShapes={drawingShapesForMap}
              onDeleteDrawing={handleDrawingDeleteRequest}
              drawingHoverControllerRef={terrainHoverControllerRef}
              siteData={siteData}
              predictionGridData={lteLayerLocations}
              onLoad={handleMapLoad}
              onAutoFit={handleMapAutoFit}
              pointRadius={logRadius}
              projectId={projectId}
              polygonSource={polygonSource}
              enablePolygonFilter={true}
              filterPolygons={mapBoundaryPolygons}
              externalPolygonsLoading={polygonLoading || areaLoading}
              showPolygonBoundary={!buildingBorderEnabled}
              projectPolygonEditEnabled={
                projectPolygonEditEnabled && polygonSource === "map"
              }
              editableBoundaryPolygonIds={editableBoundaryPolygonIds}
              onProjectPolygonBoundaryChange={handleProjectPolygonPathChange}
              enableGrid={mapGridEnabled}
              gridSizeMeters={gridSizeMeters}
              gridAggregationMethod={normalizedLteGridAggregationMethod}
              areaEnabled={areaEnabled}
              filterInsidePolygons={onlyInsidePolygons}
              opacity={opacity}
              polygonOpacity={polygonOpacity}
              neighborData={filteredNeighbors}
              showNeighbors={showSessionNeighbors}
              neighborSquareSize={neighborSquareSize}
              neighborOpacity={opacity}
              onNeighborClick={(neighbor) => { }}
              onGridCellsStatsChange={setGridCellStats}
              onGridLegendLocationsChange={setRenderedGridLegendLogs}
              debugNeighbors={false}
              legendFilter={legendFilter}
              drawingEnabled={ui.drawEnabled}
              drawingShapeMode={ui.shapeMode}
              debugMode={true}
            >
              <DrawingToolsLayer
                map={mapRef.current}
                enabled={ui.drawEnabled}
                logs={preDrawingDisplayLocations}
                sessions={EMPTY_LIST}
                selectedMetric={selectedMetric}
                thresholds={effectiveThresholds}
                pixelateRect={ui.drawPixelateRect}
                cellSizeMeters={ui.drawCellSizeMeters}
                logPolygonOffsetMeters={ui.drawLogPolygonOffsetMeters}
                colorizeCells={ui.colorizeCells}
                showSegmentLabels={Boolean(ui.showSegmentLabels)}
                polygonOpacity={DRAWN_POLYGON_OPACITY}
                polygonFillOpacity={DRAWN_POLYGON_FILL_OPACITY}
                shapeMode={ui.shapeMode}
                onUIChange={handleUIChange}
                clearSignal={ui.drawClearSignal}
                onDrawingsChange={handleDrawingsChange}
                deleteRequest={drawingDeleteRequest}
                onActiveDrawingChange={setActiveDrawingPreview}
                terrainEnabled={ui.basemapStyle === "terrain"}
                terrainHoverControllerRef={terrainHoverControllerRef}
              />

              <SavedSourceGeometryLayer
                features={savedSourceGeometries}
                visibleLayers={sourceGeometryLayers}
              />

              <ClutterTilesLayer
                enabled={clutterTilesEnabled}
                tiles={clutterTiles}
                loading={clutterTileLoading}
                error={clutterTileError}
                hasMore={clutterTilesHaveMore}
              />

              {/* LTE Prediction Layer — renders for prediction mode, LTE grid, or selected sites */}
              {shouldRenderLtePredictionLayer && (
                <LtePredictionLocationLayer
                  enabled={true}
                  map={mapRef.current}
                  locations={lteLayerLocations}
                  selectedMetric={selectedMetric}
                  thresholds={effectiveThresholds}
                  getMetricColor={effectiveGetMetricColorForLog}
                  filterPolygons={rawFilteringPolygons}
                  filterInsidePolygons={onlyInsidePolygons}
                  maxPoints={sectorPredictionGridPoints.length > 0 ? 120000 : 20000}
                  enableGrid={
                    (lteGridEnabled || isStoredGridOverlayVisible) &&
                    !(showPolygons || areaEnabled || buildingBorderEnabled)
                  }
                  gridSizeMeters={lteGridSizeMeters || 50}
                  gridAggregationMethod={normalizedLteGridAggregationMethod}
                  excludedSectorKeys={excludedGridSectorKeys}
                  sectorAggregationOverrides={sectorGridAggregationOverrides}
                  deltaComparisonMode={isDeltaSiteGridMode}
                  externalGridCells={
                    isStoredGridOverlayVisible && !buildingBorderEnabled
                      ? filteredStoredDeltaGridCells
                      : EMPTY_LIST
                  }
                  storedGridOpacity={storedGridOpacity}
                  mlGridEnabled={mlGridEnabled}
                  mlGridSize={mlGridSize}
                  mlGridAggregation={mlGridAggregation}
                  legendFilter={legendFilter}
                  coverageHoleFilters={coverageHoleFilters}
                  applyCoverageHoleFilters={includePredictionInCoverageHoles}
                />
              )}

              {showPolygons &&
                (visiblePolygons || []).map((poly) => (
                  <Polygon
                    key={poly.uid}
                    paths={poly.paths[0]}
                    options={{
                      fillColor: poly.fillColor || "#4285F4",
                      fillOpacity: poly.fillOpacity ?? polygonOpacity,
                      strokeColor: poly.fillColor || "#2563eb",
                      strokeWeight: 1,
                      strokeOpacity: buildingBorderEnabled
                        ? 0.15
                        : poly.strokeOpacity ?? polygonOpacity,
                      clickable: true,
                      zIndex: 50,
                    }}
                    onMouseOver={(e) => handlePolygonMouseOver(poly, e)}
                    onMouseMove={handlePolygonMouseMove}
                    onMouseOut={handlePolygonMouseOut}
                  />
                ))}

              {buildingBorderEnabled &&
                buildingBorderSegments.map((segment) => (
                  <Polyline
                    key={`building-border-${segment.id}`}
                    path={segment.path}
                    options={{
                      strokeColor: segment.color,
                      strokeOpacity: 1,
                      strokeWeight: 3,
                      clickable: false,
                      zIndex: 90,
                    }}
                  />
                ))}

              {areaEnabled &&
                (areaPolygonsWithColors || []).map((poly) => (
                  <Polygon
                    key={poly.uid}
                    paths={poly.paths[0]}
                    options={{
                      fillColor: poly.fillColor || "#9333ea",
                      fillOpacity: poly.fillOpacity ?? polygonOpacity,
                      strokeColor: poly.fillColor || "#7e22ce",
                      strokeWeight: 1,
                      strokeOpacity: poly.strokeOpacity ?? polygonOpacity,
                      clickable: true,
                      zIndex: 60,
                    }}
                    onMouseOver={(e) => handlePolygonMouseOver(poly, e)}
                    onMouseMove={handlePolygonMouseMove}
                    onMouseOut={handlePolygonMouseOut}
                  />
                ))}

              {shouldRenderSiteLayer && (
                <NetworkPlannerMap
                  projectId={projectId}
                  sessionIds={sessionIds}
                  siteToggle={siteToggle}
                  sitePredictionVersion={sitePredictionVersion}
                  sitePredictionScenarioId={sitePredictionScenarioId}
                  sitePredictionScenarioOptions={sitePredictionScenarioOptions}
                  defaultBeamwidth={defaultSiteBeamwidth}
                  enableSiteToggle={enableSiteToggle}
                  showSiteMarkers={showSiteMarkers}
                  showSiteSectors={showSiteSectors}
                  map={mapRef.current}
                  selectedMetric={selectedMetric}
                  onlyInsidePolygons={siteLayerPolygonFiltering || onlyInsidePolygons}
                  filterPolygons={rawFilteringPolygons}
                  hoveredCellId={hoveredCellId}
                  hoveredLog={hoveredLog}
                  locations={finalDisplayLocations}
                  siteData={siteData}
                  siteError={siteError}
                  refetchSites={refetchSites}
                  onSitePredictionScenarioSaved={handleSitePredictionScenarioSaved}
                  colorMode={siteLegendColorMode}
                  siteLabelField={siteLabelField}
                  viewport={viewport}
                  thresholds={effectiveThresholds}
                  getMetricColor={effectiveGetMetricColorForLog}
                  onSiteSelect={setSelectedSites}
                  onSectorPredictionPointsChange={handleSectorPredictionPointsChange}
                  sectorGridSettings={sectorGridSettings}
                  onSectorGridSettingChange={handleSectorGridSettingChange}
                  triangleScaleMultiplier={triangleScaleMultiplier}
                  siteLegendFilter={siteLegendFilter}
                  siteFilters={effectiveSiteFiltersForMap}
                  siteColorOverrides={siteColorOverrides}
                  options={{
                    scale: 0.6,
                    zIndex: 1000,
                    opacity: opacity,
                  }}
                />
              )}

              {/* Handover Layers - New Implementation */}
              {techHandOver && (
                <TechHandoverMarkers
                  key="technology-handover-layer"
                  transitions={visibleTechnologyTransitions}
                  show={true}
                  type="technology"
                  showConnections={false}
                />
              )}

              {bandHandover && (
                <TechHandoverMarkers
                  key="band-handover-layer"
                  transitions={visibleBandTransitions}
                  show={true}
                  type="band"
                  showConnections={false}
                />
              )}

              {pciHandover && (
                <TechHandoverMarkers
                  key="pci-handover-layer"
                  transitions={visiblePciTransitions}
                  show={true}
                  type="pci"
                  showConnections={false}
                />
              )}
              
              {/* // yaha pe subsession ke liye call hai */}
               
              <SubSessionMarkers
                show={showSubSession}
                interactionsDisabled={ui.drawEnabled || (projectPolygonEditEnabled && polygonSource === "map")}
                markers={visibleSubSessionMarkers}
                thresholds={effectiveThresholds}
                networkLogData={filteredLocations}
                selectedMarkerId={selectedSubSessionTarget?.markerId ?? null}
                selectedMarkerIds={selectedSubSessionTargets.map((item) => item?.markerId).filter(Boolean)}
                onMarkerSelect={handleSubSessionMarkerSelect}
              />

              <InsightMarkers
                show={showInsights}
                insights={insights}
                selectedInsightId={selectedInsightId}
                radius={logRadius}
              />

              {showHotspots && <HotspotLayer hotspots={hotspots} onEdit={editHotspot} />}

              {hotspotDraft && (
                <>
                {hotspotDraft.line.length > 1 && (
                  <Polyline path={hotspotDraft.line.map((point) => ({ lat: point.lat, lng: point.lon }))} options={{ strokeColor: "#f59e0b", strokeWeight: 3, strokeOpacity: 0.9, clickable: false, zIndex: 1050 }} />
                )}
                <HotspotMarker
                  position={{ lat: hotspotDraft.point.lat, lng: hotspotDraft.point.lon }}
                  symbolName={hotspotDraft.symbol}
                  title="Selected hotspot location"
                  preview
                />
                </>
              )}

            </MapWithMultipleCircles>
          )}
          {!showInitialMapSpinner && (error || siteError || sessionNeighborError || (!activeDatasetComplete && !activeDatasetLoading)) && (
            <div className="absolute left-4 bottom-4 z-[700] flex max-w-[min(90%,560px)] flex-col gap-2">
              {error && (
                <div role="status" className="rounded-lg border border-red-400/40 bg-slate-950/90 px-3 py-2 text-sm text-red-200 shadow-lg">
                  <span>Map data: {displayDataError}</span>
                  <button type="button" className="ml-3 underline" onClick={() => (predictionError ? refetchPrediction : refetchSample)?.()}>
                    Retry
                  </button>
                </div>
              )}
              {!error && !activeDatasetComplete && !activeDatasetLoading && (locations?.length > 0) && (
                <div role="status" className="rounded-lg border border-amber-400/40 bg-slate-950/90 px-3 py-2 text-sm text-amber-100 shadow-lg">
                  {activeDatasetOutcome === "partial" ? "Showing partial map data. Some rows could not be loaded." : "Map data is incomplete."}
                </div>
              )}
              {siteError && (
                <div role="status" className="rounded-lg border border-red-400/40 bg-slate-950/90 px-3 py-2 text-sm text-red-200 shadow-lg">
                  <span>Site data: {displaySiteError}</span>
                  <button type="button" className="ml-3 underline" onClick={() => refetchSites?.()}>
                    Retry
                  </button>
                </div>
              )}
              {!siteError && !siteComplete && !siteLoading && siteOutcome === "partial" && (
                <div role="status" className="rounded-lg border border-amber-400/40 bg-slate-950/90 px-3 py-2 text-sm text-amber-100 shadow-lg">
                  Showing partial site data.
                  <button type="button" className="ml-3 underline" onClick={() => refetchSites?.()}>
                    Retry
                  </button>
                </div>
              )}
              {sessionNeighborError && (
                <div role="status" className="rounded-lg border border-red-400/40 bg-slate-950/90 px-3 py-2 text-sm text-red-200 shadow-lg">
                  <span>Secondary log data: {sanitizeUnifiedMapError(sessionNeighborError, "Failed to load secondary log data.")}</span>
                  <button type="button" className="ml-3 underline" onClick={() => refetchSessionNeighbors?.()}>
                    Retry
                  </button>
                </div>
              )}
            </div>
          )}
          {!showInitialMapSpinner && showSessionNeighbors && sessionNeighborLoading && renderedNeighborDataset.rows.length > 0 && (
            <div role="status" className="absolute left-4 top-4 z-[700] rounded-lg border border-blue-400/40 bg-slate-950/90 px-3 py-2 text-sm text-blue-100 shadow-lg">
              Updating secondary log data…
            </div>
          )}
          {hotspotDraft && (
            <form onSubmit={saveHotspot} className="absolute right-4 top-4 z-[850] w-[min(360px,calc(100%-2rem))] space-y-3 rounded-xl border border-slate-600 bg-slate-900/95 p-4 text-white shadow-xl">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold">Hotspot details</h2>
                <button type="button" onClick={() => { setHotspotDraft(null); setHotspotPicking(null); }} className="text-sm text-slate-300 hover:text-white">Cancel</button>
              </div>
              <div className="text-xs text-slate-300">{hotspotDraft.networkLogId > 0 ? `Network log #${hotspotDraft.networkLogId}` : hotspotDraft.networkLogId < 0 ? `Hotspot #${-hotspotDraft.networkLogId}` : "New hotspot"} · {hotspotDraft.point.lat.toFixed(6)}, {hotspotDraft.point.lon.toFixed(6)}</div>
              <label className="block text-sm">
                <span className="mb-1 block">Hotspot name</span>
                <input autoFocus required maxLength={1000} value={hotspotDraft.hotspot} onChange={(event) => setHotspotDraft((draft) => ({ ...draft, hotspot: event.target.value }))} className="w-full rounded border border-slate-600 bg-slate-800 px-3 py-2 text-white" placeholder="VIP Issue Point" />
              </label>
              <div className="text-sm">
                <span className="mb-1 block">Symbol</span>
                <div role="group" aria-label="Hotspot symbol" className="grid grid-cols-5 gap-2">
                  {HOTSPOT_SYMBOLS.map((symbol) => {
                    const Icon = symbol.icon;
                    const selected = hotspotDraft.symbol === symbol.value;
                    return (
                      <button
                        key={symbol.value}
                        type="button"
                        title={symbol.label}
                        aria-label={symbol.label}
                        aria-pressed={selected}
                        onClick={() => setHotspotDraft((draft) => ({ ...draft, symbol: symbol.value }))}
                        className={`flex h-11 items-center justify-center rounded border ${selected ? "border-white bg-slate-700 ring-2 ring-blue-400" : "border-slate-600 bg-slate-800 hover:bg-slate-700"}`}
                      >
                        <Icon aria-hidden="true" className="h-5 w-5" style={{ color: symbol.color }} strokeWidth={2.5} />
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="text-xs text-slate-300">Line points: {hotspotDraft.line.length}</div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setHotspotPicking("line")} className="rounded bg-slate-700 px-3 py-1.5 text-xs hover:bg-slate-600">{hotspotPicking === "line" ? "Click map for next point" : "Add line point"}</button>
                {hotspotDraft.line.length > 1 && <button type="button" onClick={() => setHotspotDraft((draft) => ({ ...draft, line: draft.line.slice(0, -1) }))} className="rounded bg-slate-700 px-3 py-1.5 text-xs hover:bg-slate-600">Undo point</button>}
                <button type="button" onClick={() => setHotspotPicking("anchor")} className="rounded bg-slate-700 px-3 py-1.5 text-xs hover:bg-slate-600">Change location</button>
              </div>
              <button type="submit" disabled={hotspotSaving || !hotspotDraft.hotspot.trim()} className="w-full rounded bg-blue-600 px-3 py-2 text-sm font-semibold hover:bg-blue-500 disabled:opacity-50">{hotspotSaving ? "Saving..." : "Save Hotspot"}</button>
            </form>
          )}
          {ui.basemapStyle === "terrain" && (
            <TerrainElevationProfile
              hoverControllerRef={terrainHoverControllerRef}
              drawing={[...(drawnShapeAnalytics || [])]
                .reverse()
                .find((item) => item?.type === "polyline" && item?.terrainMode && item?.elevationProfile?.length > 1)}
            />
          )}
          {viewMode === "indoor" && (
            <IndoorKpiImageGallery sessionIds={sessionIds} countryCode={reportCountry} />
          )}
        </div>
      </div>
      </div>

      {hoveredPolygon && hoverPosition && (
        <ZoneTooltip
          polygon={hoveredPolygon}
          position={hoverPosition}
          selectedMetric={selectedMetric}
          selectedCategory={colorBy}
        />
      )}

      {/* Add Site Cursor Indicator */}
      {addSiteMode && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-[2000] bg-blue-600 text-white px-4 py-2 rounded-full shadow-lg text-sm font-medium flex items-center gap-2 animate-pulse">
          Click on the map to select a location
          <button
            onClick={() => { setAddSiteMode(false); addSiteModeRef.current = false; }}
            className="ml-2 bg-white/20 hover:bg-white/30 rounded-full px-2 py-0.5 text-xs"
          >
            Cancel
          </button>
        </div>
      )}

      {hotspotPicking && (
        <div className="fixed left-1/2 top-20 z-[2000] flex -translate-x-1/2 items-center gap-2 rounded-full bg-amber-600 px-4 py-2 text-sm font-medium text-white shadow-lg">
          {hotspotPicking === "anchor" ? "Click on the map to place a hotspot" : "Click on the map to add a line point"}
          <button type="button" onClick={() => setHotspotPicking(null)} className="rounded bg-white/20 px-2 py-0.5 text-xs hover:bg-white/30">Cancel</button>
        </div>
      )}

      {/* Add Site Dialog */}
      <AddSiteFormDialog
        open={showAddSiteDialog}
        onOpenChange={setShowAddSiteDialog}
        projectId={projectId}
        pickedLatLng={pickedLatLng}
        onSuccess={(result) => {
          if (result?.scenario) {
            // Select the scenario the site went into and reload the scenario list.
            setSitePredictionScenarioId(result.scenario);
            setSiteScenarioListRevision((revision) => revision + 1);
            const siteVersion = String(sitePredictionVersion || "original").toLowerCase();
            if (siteVersion !== "updated" && siteVersion !== "delta") {
              toast.info(`The site is only in Scenario ${result.scenario}. Switch the site view to Optimized, Scenario ${result.scenario} to see it.`);
            }
          }
          refetchSites(true);
          setPdfSiteRevision((revision) => revision + 1);
        }}
        availableBands={combinedBands}
        availablePcis={combinedPcis}
        siteData={siteData}
        scenarioOptions={sitePredictionScenarioOptions}
        currentScenarioId={sitePredictionScenarioId}
      />
    </div>
  );
};

export default UnifiedMapView;
