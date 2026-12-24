import React, {
  Suspense,
  lazy,
  useState,
  useRef,
  useMemo,
  useEffect,
  useCallback,
  useDeferredValue,
} from "react";
import useSWR from "swr";
import {
  BarChart3,
  Download,
  Maximize2,
  Minimize2,
  Filter,
  Radio,
  Square,
  Signal,
  TrendingUp,
  TrendingDown,
  Activity,
  Wifi,
  Zap,
  ChevronDown,
  FileText,
  FileSpreadsheet,
  Image,
  FileJson,
  Loader2,
  Check,
  GripHorizontal,
  Settings
} from "lucide-react";
import { toast } from "react-toastify";
import { Rnd } from "react-rnd";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { useSettingsDialog } from "@/context/SettingsDialogContext";

import { TabButton } from "./common/TabButton";
import { LoadingSpinner } from "./common/LoadingSpinner";

import { calculateStats, calculateIOSummary } from "@/utils/analyticsHelpers";
import { exportAnalytics } from "@/utils/exportService";
import { TABS } from "@/utils/constants";
import { FEATURE_KEYS, hasFeatureAccess } from "@/utils/featureAccess";
import { getMetricLabelsForLocations, getTechnologyDisplayLog } from "@/utils/technologyMetricLabels";
import { adminApi, homeApi, reportApi, newPdfReportApi } from "@/api/apiEndpoints";
import ReportProgressToast from "./ReportProgressToast";
import { useAuth } from "@/hooks/useAuth";
import { getUserCountryCode, getUserProjectRegion } from "@/utils/projectRegion";
import PredictionExportDialog from "./PredictionExportDialog";

const OverviewTab = lazy(() =>
  import("./tabs/OverviewTab").then((module) => ({
    default: module.OverviewTab || module.default,
  })),
);
const SignalTab = lazy(() =>
  import("./tabs/SignalTab").then((module) => ({
    default: module.SignalTab || module.default,
  })),
);
const OperatorComparisonTab = lazy(() =>
  import("./tabs/OperatorComparisonTab").then((module) => ({
    default: module.OperatorComparisonTab || module.default,
  })),
);
const HandoverAnalysisTab = lazy(() =>
  import("./tabs/HandoverAnalysisTab").then((module) => ({
    default: module.HandoverAnalysisTab || module.default,
  })),
);
const NetworkTab = lazy(() =>
  import("./tabs/NetworkTab").then((module) => ({
    default: module.NetworkTab || module.default,
  })),
);
const PerformanceTab = lazy(() =>
  import("./tabs/PerformanceTab").then((module) => ({
    default: module.PerformanceTab || module.default,
  })),
);
const ApplicationTab = lazy(() =>
  import("./tabs/ApplicationTab").then((module) => ({
    default: module.ApplicationTab || module.default,
  })),
);
const IOAnalysis = lazy(() =>
  import("./tabs/IOAnalysis").then((module) => ({
    default: module.IOAnalysis || module.default,
  })),
);
const N78AnalysisTab = lazy(() => import("./tabs/N78AnalysisTab"));
const SubSessionAnalyticsTab = lazy(() => import("./tabs/SubSessionAnalyticsTab"));
const ConditionLogsTab = lazy(() =>
  import("./tabs/ConditionLogsTab").then((module) => ({
    default: module.ConditionLogsTab || module.default,
  })),
);
const InsightsTab = lazy(() => import("./tabs/InsightsTab"));
const VideoTestSummaryTab = lazy(() => import("./tabs/VideoTestSummaryTab"));
const WebTimingTab = lazy(() => import("./tabs/WebTimingTab"));

const DEFAULT_DATA_FILTERS = {
  providers: [],
  bands: [],
  technologies: [],
  apps: [],
};

const normalizeValue = (value) => String(value ?? "").trim().toLowerCase();

const splitAppNames = (value) =>
  String(value ?? "")
    .split(/[,;|]/)
    .map((item) => item.trim())
    .filter(Boolean);

const matchesSelectedApps = (location, selectedApps = []) => {
  const selected = new Set((selectedApps || []).map(normalizeValue).filter(Boolean));
  if (selected.size === 0) return true;
  const rowApps = splitAppNames(
    location?.apps ??
      location?.app ??
      location?.appName ??
      location?.AppName ??
      location?.application ??
      location?.Application,
  ).map(normalizeValue);
  return rowApps.some((app) => selected.has(app));
};

const applyDataFiltersToLocations = (locations = [], filters = DEFAULT_DATA_FILTERS) => {
  if (!Array.isArray(locations) || locations.length === 0) return [];

  const providers = new Set((filters.providers || []).map(normalizeValue).filter(Boolean));
  const bands = new Set((filters.bands || []).map(normalizeValue).filter(Boolean));
  const technologies = new Set((filters.technologies || []).map(normalizeValue).filter(Boolean));
  const apps = filters.apps || [];

  const hasProviderFilter = providers.size > 0;
  const hasBandFilter = bands.size > 0;
  const hasTechFilter = technologies.size > 0;
  const hasAppFilter = apps.length > 0;

  return locations.filter((loc) => {
    if (hasProviderFilter) {
      const provider = normalizeValue(loc.provider || loc.operator);
      if (!providers.has(provider)) return false;
    }

    if (hasBandFilter) {
      const band = normalizeValue(loc.band || loc.primaryBand);
      if (!bands.has(band)) return false;
    }

    if (hasTechFilter) {
      const technology = normalizeValue(loc.technology || loc.networkType);
      if (!technologies.has(technology)) return false;
    }

    if (hasAppFilter && !matchesSelectedApps(loc, apps)) return false;

    return true;
  });
};

const convertToCSV = (data, headers) => {
  if (!data || !data.length) return "";
  
  const csvHeaders = headers || Object.keys(data[0]);
  const csvRows = [
    csvHeaders.join(","),
    ...data.map(row => 
      csvHeaders.map(header => {
        const value = row[header];
        const cellStr = String(value ?? "");
        if (cellStr.includes(",") || cellStr.includes('"') || cellStr.includes("\n")) {
          return `"${cellStr.replace(/"/g, '""')}"`;
        }
        return cellStr;
      }).join(",")
    )
  ];
  
  return csvRows.join("\n");
};

const downloadFile = (content, filename, type = "text/csv") => {
  const blob = new Blob([content], { type: `${type};charset=utf-8;` });
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  
  link.setAttribute("href", url);
  link.setAttribute("download", filename);
  link.style.visibility = "hidden";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

const downloadBlob = (blob, filename) => {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);

  link.setAttribute("href", url);
  link.setAttribute("download", filename);
  link.style.visibility = "hidden";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

const loadExcelJS = async () => {
  const module = await import("exceljs/dist/exceljs.bare.min.js");
  return module.default || module;
};

const getFirstValueByAliases = (source, aliases = []) => {
  for (const alias of aliases) {
    const value = source?.[alias];
    if (value !== null && value !== undefined && String(value).trim() !== "") {
      return value;
    }
  }
  return "";
};

const formatExportCoordinate = (value) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric.toFixed(6) : "";
};

const MAP_LOG_FIELD_RESOLVERS = {
  latitude: (log) => formatExportCoordinate(getFirstValueByAliases(log, ["lat", "latitude"])),
  longitude: (log) => formatExportCoordinate(getFirstValueByAliases(log, ["lng", "longitude", "lon"])),
  rssi: (log) => getFirstValueByAliases(log, ["rssi", "RSSI"]),
  rsrp: (log) => getFirstValueByAliases(log, ["rsrp", "RSRP", "Rsrp", "lte_rsrp", "nr_rsrp"]),
  rsrq: (log) => getFirstValueByAliases(log, ["rsrq", "RSRQ", "Rsrq", "lte_rsrq", "nr_rsrq"]),
  sinr: (log) => getFirstValueByAliases(log, ["sinr", "SINR", "Sinr", "snr", "SNR", "lte_sinr", "nr_sinr"]),
  dl_tpt: (log) => getFirstValueByAliases(log, ["dl_tpt", "dl_thpt", "dlTpt", "dlThpt"]),
  ul_tpt: (log) => getFirstValueByAliases(log, ["ul_tpt", "ul_thpt", "ulTpt", "ulThpt"]),
  technology: (log) => getFirstValueByAliases(log, ["technology", "Technology", "networkType", "network"]),
  provider: (log) => getFirstValueByAliases(log, ["provider", "operator", "cluster", "Network", "network"]),
  band: (log) => getFirstValueByAliases(log, ["band", "Band", "primaryBand"]),
  pci: (log) => getFirstValueByAliases(log, ["pci", "PCI", "Pci", "physical_cell_id", "cell_id", "cellId"]),
  nodeb_id: (log) => getFirstValueByAliases(log, ["nodeb_id", "nodebId", "node_b_id", "nodeBId", "node_id", "nodeId"]),
  cell_id: (log) => getFirstValueByAliases(log, ["cell_id", "cellId", "cell_id_representative", "cellIdRepresentative"]),
  session_id: (log) => getFirstValueByAliases(log, ["session_id", "sessionId", "SessionId"]),
};

const getNetworkSiteMapLogRows = (logs = [], headers = []) =>
  (Array.isArray(logs) ? logs : []).map((log) =>
    Object.fromEntries(
      headers.map((header) => [
        header,
        MAP_LOG_FIELD_RESOLVERS[header]?.(log) ?? "",
      ]),
    ),
  );

const addWorkbookSheet = (workbook, sheetName, rows = [], preferredHeaders = []) => {
  const worksheet = workbook.addWorksheet(sheetName);
  const discoveredHeaders = new Set(preferredHeaders);
  rows.forEach((row) => {
    Object.keys(row || {}).forEach((key) => discoveredHeaders.add(key));
  });
  const headers = Array.from(discoveredHeaders).filter(Boolean);

  worksheet.columns = headers.map((header) => ({
    header,
    key: header,
    width: Math.min(Math.max(String(header).length + 2, 12), 36),
  }));

  rows.forEach((row) => worksheet.addRow(row));

  const headerRow = worksheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF1E3A8A" },
  };
  headerRow.alignment = { vertical: "middle" };
  worksheet.views = [{ state: "frozen", ySplit: 1 }];
  worksheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: Math.max(headers.length, 1) },
  };

  worksheet.columns.forEach((column) => {
    let maxLength = String(column.header || "").length;
    column.eachCell({ includeEmpty: false }, (cell) => {
      maxLength = Math.max(maxLength, String(cell.value ?? "").length);
    });
    column.width = Math.min(Math.max(maxLength + 2, 12), 42);
  });

  return worksheet;
};

const UNSUPPORTED_CANVAS_COLOR_RE = /\b(oklab|oklch|color-mix)\(/i;
const EXPORT_CAPTURE_ROOT_ATTR = "data-unified-map-pdf-capture-root";
const CANVAS_COLOR_PROPS = [
  "color",
  "background-color",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "outline-color",
  "text-decoration-color",
  "column-rule-color",
  "fill",
  "stroke",
  "caret-color",
];
const CANVAS_COMPLEX_COLOR_PROPS = [
  "background-image",
  "box-shadow",
  "text-shadow",
  "border-image-source",
];

const getCanvasColorFallback = (prop) => {
  if (prop === "background-color") return "#0f172a";
  if (prop === "color" || prop === "caret-color" || prop === "text-decoration-color") return "#e5e7eb";
  if (prop === "fill") return "#38bdf8";
  if (prop === "stroke") return "#94a3b8";
  return "rgba(148, 163, 184, 0.35)";
};

const sanitizeUnsupportedCanvasColors = (clonedDocument, sourceRoot, captureId) => {
  const clonedRoot = clonedDocument.querySelector(`[${EXPORT_CAPTURE_ROOT_ATTR}="${captureId}"]`);
  const sourceWindow = sourceRoot?.ownerDocument?.defaultView;
  if (!clonedRoot || !sourceWindow) return;

  const sourceNodes = [sourceRoot, ...sourceRoot.querySelectorAll("*")];
  const clonedNodes = [clonedRoot, ...clonedRoot.querySelectorAll("*")];
  const svgColorAttrs = ["fill", "stroke", "stop-color", "flood-color", "lighting-color"];

  sourceNodes.forEach((sourceNode, index) => {
    const clonedNode = clonedNodes[index];
    if (!clonedNode) return;

    const computedStyle = sourceWindow.getComputedStyle(sourceNode);
    CANVAS_COLOR_PROPS.forEach((prop) => {
      const value = computedStyle.getPropertyValue(prop);
      if (UNSUPPORTED_CANVAS_COLOR_RE.test(value)) {
        clonedNode.style.setProperty(prop, getCanvasColorFallback(prop), "important");
      }
    });

    CANVAS_COMPLEX_COLOR_PROPS.forEach((prop) => {
      const value = computedStyle.getPropertyValue(prop);
      if (UNSUPPORTED_CANVAS_COLOR_RE.test(value)) {
        clonedNode.style.setProperty(prop, prop === "background-image" ? "none" : "none", "important");
      }
    });

    svgColorAttrs.forEach((attr) => {
      const value = clonedNode.getAttribute?.(attr);
      if (value && UNSUPPORTED_CANVAS_COLOR_RE.test(value)) {
        clonedNode.setAttribute(attr, getCanvasColorFallback(attr));
      }
    });
  });
};

const captureElementAsImage = async (element, filename) => {
  try {
    const html2canvas = (await import("html2canvas")).default;
    const captureId = `capture-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    element.setAttribute(EXPORT_CAPTURE_ROOT_ATTR, captureId);
    const canvas = await html2canvas(element, {
      backgroundColor: "#0f172a",
      scale: 2,
      logging: false,
      useCORS: true,
      onclone: (clonedDocument) => sanitizeUnsupportedCanvasColors(clonedDocument, element, captureId),
    });
    element.removeAttribute(EXPORT_CAPTURE_ROOT_ATTR);
    
    const link = document.createElement("a");
    link.download = filename;
    link.href = canvas.toDataURL("image/png");
    link.click();
    
    return true;
  } catch (error) {
    element.removeAttribute(EXPORT_CAPTURE_ROOT_ATTR);
    return false;
  }
};

const captureElementAsJpegDataUrl = async (element, { fullHeight = false } = {}) => {
  const { toJpeg } = await import("html-to-image");
  const rect = element.getBoundingClientRect();
  const width = Math.max(Math.ceil(rect.width || element.scrollWidth || 1), 1);
  const height = fullHeight
    ? Math.max(Math.ceil(element.scrollHeight || rect.height || 1), 1)
    : Math.max(Math.ceil(rect.height || element.scrollHeight || 1), 1);
  const dataUrl = await toJpeg(element, {
    backgroundColor: "#0f172a",
    cacheBust: true,
    width,
    height,
    pixelRatio: 2,
    quality: 0.92,
    style: fullHeight
      ? {
          height: `${height}px`,
          maxHeight: "none",
          overflow: "visible",
        }
      : undefined,
  });

  return {
    dataUrl,
    width: width * 2,
    height: height * 2,
  };
};

const ExportDropdown = ({
  locations,
  stats,
  duration,
  appSummary,
  ioSummary,
  projectId,
  sessionIds,
  chartRefs,
  selectedMetric,
  totalLocations,
  filteredCount,
  polygonStats,
  siteData,
  dataFilters,
  n78NeighborData,
  n78NeighborStats,
  technologyTransitions,
  mapLogLocations = [],
  contentRef,
  activeTab,
  indoor,
  outdoor,
  onGeneratePdfExport,
  onRequestOverviewExport,
  predictionExportContext,
  projectName,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [isPredictionExportOpen, setIsPredictionExportOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportType, setExportType] = useState(null);
  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);
  const [isExcelConfigDialogOpen, setIsExcelConfigDialogOpen] = useState(false);
  const [excelReportMode, setExcelReportMode] = useState("separate");
  const [excelEarfcnMode, setExcelEarfcnMode] = useState("earfcn_wise");
  const [excelFilterByImageName, setExcelFilterByImageName] = useState(true);
  const dropdownRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const getTimestamp = () => new Date().toISOString().split("T")[0];
  const getTimestampWithTime = () =>
    new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
  const hasNetworkSiteExportSource = Boolean(siteData?.length || locations?.length);
  const exportContextLabel =
    indoor && !outdoor ? "indoor" : outdoor && !indoor ? "outdoor" : "mixed";

  const getFirstTextValue = (source, aliases = []) => {
    for (const alias of aliases) {
      const value = source?.[alias];
      if (value !== null && value !== undefined && String(value).trim() !== "") {
        return String(value).trim();
      }
    }
    return "";
  };

  const exportAllDataCSV = async () => {
    setIsExporting(true);
    setExportType("csv");
    
    try {
      const timestamp = getTimestamp();
      
      if (locations?.length) {
        const locationHeaders = [
          "index", "latitude", "longitude", "rssi", "rsrp", "rsrq", "sinr", 
          "technology", "provider", "band", "pci", "timestamp", "session_id"
        ];
        const locationData = locations.map((loc, idx) => ({
          index: idx + 1,
          latitude: loc.lat?.toFixed(6) || loc.latitude?.toFixed(6) || "",
          longitude: loc.lng?.toFixed(6) || loc.longitude?.toFixed(6) || "",
          rssi: loc.rssi ?? "",
          rsrp: loc.rsrp ?? "",
          rsrq: loc.rsrq ?? "",
          sinr: loc.sinr ?? "",
          technology: loc.technology || loc.networkType || "",
          provider: loc.provider || loc.operator || "",
          band: loc.band || loc.primaryBand || "",
          pci: loc.pci || "",
          timestamp: loc.timestamp || "",
          session_id: loc.session_id || "",
        }));
        
        downloadFile(
          convertToCSV(locationData, locationHeaders),
          `locations_data_${timestamp}.csv`
        );
      }

      if (technologyTransitions?.length) {
        const handoverHeaders = [
          "index", "from_tech", "to_tech", "handover_type", 
          "latitude", "longitude", "timestamp", "session_id", "log_index"
        ];
        const handoverData = technologyTransitions.map((t, idx) => {
          const techOrder = { "5G": 5, "4G": 4, "3G": 3, "2G": 2 };
          const fromOrder = techOrder[t.from?.toUpperCase()] || 0;
          const toOrder = techOrder[t.to?.toUpperCase()] || 0;
          const type = toOrder > fromOrder ? "upgrade" : toOrder < fromOrder ? "downgrade" : "lateral";
          
          return {
            index: idx + 1,
            from_tech: t.from || "",
            to_tech: t.to || "",
            handover_type: type,
            latitude: t.lat?.toFixed(6) || "",
            longitude: t.lng?.toFixed(6) || "",
            timestamp: t.timestamp || "",
            session_id: t.session_id || "",
            log_index: t.atIndex ?? "",
          };
        });
        
        downloadFile(
          convertToCSV(handoverData, handoverHeaders),
          `handover_data_${timestamp}.csv`
        );
      }

      if (n78NeighborData?.length) {
        const n78Headers = [
          "index", "neighbor_rsrp", "neighbor_rsrq", "primary_rsrp", 
          "primary_rsrq", "sinr", "provider", "primary_band", "network_type",
          "latitude", "longitude", "indoor_outdoor"
        ];
        const n78Data = n78NeighborData.map((n, idx) => ({
          index: idx + 1,
          neighbor_rsrp: n.neighbourRsrp ?? n.neighborRsrp ?? "",
          neighbor_rsrq: n.neighbourRsrq ?? n.neighborRsrq ?? "",
          primary_rsrp: n.primaryRsrp ?? n.rsrp ?? "",
          primary_rsrq: n.primaryRsrq ?? n.rsrq ?? "",
          sinr: n.primarySinr ?? n.sinr ?? "",
          provider: n.provider || "",
          primary_band: n.primaryBand || n.band || "",
          network_type: n.network || n.networkType || "",
          latitude: n.lat?.toFixed(6) || "",
          longitude: n.lng?.toFixed(6) || "",
          indoor_outdoor: n.indoorOutdoor || "",
        }));
        
        downloadFile(
          convertToCSV(n78Data, n78Headers),
          `n78_neighbor_data_${timestamp}.csv`
        );
      }

      toast.success("CSV files exported successfully!");
    } catch (error) {
      toast.error("Failed to export CSV data");
    } finally {
      setIsExporting(false);
      setExportType(null);
      setIsOpen(false);
    }
  };

  const exportAllDataJSON = async () => {
    setIsExporting(true);
    setExportType("json");
    
    try {
      const timestamp = getTimestamp();
      
      const exportData = {
        metadata: {
          exportDate: new Date().toISOString(),
          projectId,
          sessionIds,
          totalLocations,
          filteredCount,
          appliedFilters: dataFilters,
        },
        statistics: stats,
        locations: locations?.slice(0, 1000),
        handovers: technologyTransitions,
        n78Neighbors: n78NeighborData?.slice(0, 500),
        n78Stats: n78NeighborStats,
        appSummary,
        ioSummary,
        duration,
        polygonStats,
        siteData,
        indoor,
        outdoor,
      };

      downloadFile(
        JSON.stringify(exportData, null, 2),
        `analytics_export_${timestamp}.json`,
        "application/json"
      );

      toast.success("JSON exported successfully!");
    } catch (error) {
      toast.error("Failed to export JSON data");
    } finally {
      setIsExporting(false);
      setExportType(null);
      setIsOpen(false);
    }
  };

  const exportNetworkSiteCSV = async () => {
    setIsExporting(true);
    setExportType("network-site");

    try {
      const timestamp = getTimestamp();
      const networkSiteHeaders = ["band", "operator", "nodeb_id", "cell_id"];
      const mapLogHeaders = [
        "latitude", "longitude", "rssi", "rsrp", "rsrq", "sinr", "dl_tpt" ,"ul_tpt",
        "technology", "provider", "band", "pci", "nodeb_id", "cell_id",
        "session_id",
      ];
      const uniqueRows = new Map();
      const sourceRows = siteData?.length ? siteData : locations || [];

      sourceRows.forEach((loc) => {
        const row = {
          band: getFirstTextValue(loc, ["band", "primaryBand", "frequency_band", "frequency"]),
          operator: getFirstTextValue(loc, ["operator", "provider", "network", "Network", "cluster"]),
          nodeb_id: getFirstTextValue(loc, [
            "nodeb_id",
            "nodebId",
            "node_b_id",
            "nodeBId",
            "nodeB",
            "node_b",
            "site",
            "site_id",
            "siteId",
            "siteKeyInferred",
            "site_key_inferred",
          ]),
          cell_id: getFirstTextValue(loc, [
            "cell_id",
            "cellId",
            "cell_id_representative",
            "cellIdRepresentative",
           
          ]),
        };

        const uniqueKey = networkSiteHeaders
          .map((header) => normalizeValue(row[header]))
          .join("|");

        if (!uniqueRows.has(uniqueKey) && uniqueKey.replace(/\|/g, "") !== "") {
          uniqueRows.set(uniqueKey, row);
        }
      });

      if (!uniqueRows.size) {
        toast.warning("No network site records available to export.");
        return;
      }

      const ExcelJS = await loadExcelJS();
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Stracer";
      workbook.created = new Date();
      workbook.modified = new Date();

      const networkSiteRows = Array.from(uniqueRows.values());
      const mapLogRows = getNetworkSiteMapLogRows(
        Array.isArray(mapLogLocations) && mapLogLocations.length > 0
          ? mapLogLocations
          : locations || [],
        mapLogHeaders,
      );
      addWorkbookSheet(workbook, "NetworkSite", networkSiteRows, networkSiteHeaders);
      addWorkbookSheet(workbook, "Map Logs", mapLogRows, mapLogHeaders);

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob(
        [buffer],
        { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
      );
      downloadBlob(blob, `network_site_${timestamp}.xlsx`);

      toast.success("NetworkSite Excel exported successfully!");
    } catch (error) {
      toast.error("Failed to export NetworkSite Excel");
    } finally {
      setIsExporting(false);
      setExportType(null);
      setIsOpen(false);
    }
  };

  const exportCurrentViewAsImage = async () => {
    setIsExporting(true);
    setExportType("image");
    
    try {
      const timestamp = getTimestamp();
      
      if (contentRef?.current) {
        const success = await captureElementAsImage(
          contentRef.current,
          `analytics_${activeTab}_${timestamp}.png`
        );
        
        if (success) {
          toast.success("Image exported successfully!");
        } else {
          toast.error("Failed to capture image");
        }
      }
    } catch (error) {
      toast.error("Failed to export image");
    } finally {
      setIsExporting(false);
      setExportType(null);
      setIsOpen(false);
    }
  };

  const exportAllChartsAsImages = async () => {
    setIsExporting(true);
    setExportType("charts");
    
    try {
      const timestamp = getTimestamp();
      let exportedCount = 0;

      for (const [chartName, chartRef] of Object.entries(chartRefs)) {
        if (chartRef?.current) {
          const success = await captureElementAsImage(
            chartRef.current,
            `chart_${chartName}_${timestamp}.png`
          );
          if (success) exportedCount++;
          await new Promise(resolve => setTimeout(resolve, 300));
        }
      }

      // Fallback: if chart refs are not mounted, try visible chart blocks in current tab.
      if (exportedCount === 0 && contentRef?.current) {
        const candidates = contentRef.current.querySelectorAll(".recharts-responsive-container");
        const seen = new Set();
        let fallbackIndex = 1;

        for (const node of candidates) {
          const target =
            node.closest(".bg-slate-900") ||
            node.closest(".bg-slate-800") ||
            node.parentElement;

          if (!target || seen.has(target)) continue;
          seen.add(target);

          const success = await captureElementAsImage(
            target,
            `chart_${activeTab}_${fallbackIndex}_${timestamp}.png`
          );
          if (success) {
            exportedCount++;
            fallbackIndex++;
          }
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      }

      if (exportedCount > 0) {
        toast.success(`${exportedCount} charts exported!`);
      } else {
        // Last fallback so user still gets output instead of hard failure.
        if (contentRef?.current) {
          const success = await captureElementAsImage(
            contentRef.current,
            `analytics_${activeTab}_${timestamp}.png`
          );
          if (success) {
            toast.success("Current tab image exported.");
          } else {
            toast.warning("No valid chart is available to export on this tab.");
          }
        } else {
          toast.warning("No valid chart is available to export on this tab.");
        }
      }
    } catch (error) {
      toast.error("Failed to export charts");
    } finally {
      setIsExporting(false);
      setExportType(null);
      setIsOpen(false);
    }
  };

  const exportSummaryReport = async () => {
    setIsExporting(true);
    setExportType("report");
    
    try {
      const timestamp = getTimestamp();
      
      let report = `
╔══════════════════════════════════════════════════════════════╗
║                    ANALYTICS SUMMARY REPORT                   ║
╚══════════════════════════════════════════════════════════════╝

Generated: ${new Date().toLocaleString()}
Project ID: ${projectId || "N/A"}
Sessions: ${sessionIds?.length || 0}

────────────────────────────────────────────────────────────────
                         DATA OVERVIEW
────────────────────────────────────────────────────────────────
Total Locations: ${totalLocations?.toLocaleString() || 0}
Filtered Count: ${filteredCount?.toLocaleString() || 0}
Coverage: ${totalLocations ? ((filteredCount / totalLocations) * 100).toFixed(1) : 0}%

`;

      if (stats) {
        report += `
────────────────────────────────────────────────────────────────
                       SIGNAL STATISTICS
────────────────────────────────────────────────────────────────
Metric: ${selectedMetric || "RSRP"}
Average: ${stats.avg?.toFixed(2) || "N/A"} dBm
Minimum: ${stats.min?.toFixed(2) || "N/A"} dBm
Maximum: ${stats.max?.toFixed(2) || "N/A"} dBm
Median: ${stats.median?.toFixed(2) || "N/A"} dBm
Std Dev: ${stats.stdDev?.toFixed(2) || "N/A"}
`;
      }

      if (technologyTransitions?.length) {
        const counts = { upgrade: 0, downgrade: 0, lateral: 0 };
        technologyTransitions.forEach(t => {
          const techOrder = { "5G": 5, "4G": 4, "3G": 3, "2G": 2 };
          const fromOrder = techOrder[t.from?.toUpperCase()] || 0;
          const toOrder = techOrder[t.to?.toUpperCase()] || 0;
          if (toOrder > fromOrder) counts.upgrade++;
          else if (toOrder < fromOrder) counts.downgrade++;
          else counts.lateral++;
        });

        report += `
────────────────────────────────────────────────────────────────
                      HANDOVER ANALYSIS
────────────────────────────────────────────────────────────────
Total Handovers: ${technologyTransitions.length}
Upgrades: ${counts.upgrade} (${((counts.upgrade / technologyTransitions.length) * 100).toFixed(1)}%)
Downgrades: ${counts.downgrade} (${((counts.downgrade / technologyTransitions.length) * 100).toFixed(1)}%)
Lateral: ${counts.lateral} (${((counts.lateral / technologyTransitions.length) * 100).toFixed(1)}%)
`;
      }

      if (n78NeighborStats) {
        report += `
────────────────────────────────────────────────────────────────
                      N78 NEIGHBOR ANALYSIS
────────────────────────────────────────────────────────────────
Total Records: ${n78NeighborData?.length || 0}
Sessions: ${n78NeighborStats.sessionCount || 0}
Avg N78 RSRP: ${n78NeighborStats.avgRsrp?.toFixed(1) || "N/A"} dBm
`;
      }

      if (dataFilters?.providers?.length || dataFilters?.bands?.length || dataFilters?.technologies?.length) {
        report += `
────────────────────────────────────────────────────────────────
                       APPLIED FILTERS
────────────────────────────────────────────────────────────────
Providers: ${dataFilters.providers?.join(", ") || "None"}
Bands: ${dataFilters.bands?.join(", ") || "None"}
Technologies: ${dataFilters.technologies?.join(", ") || "None"}
`;
      }

      report += `
════════════════════════════════════════════════════════════════
                        END OF REPORT
════════════════════════════════════════════════════════════════
`;

      downloadFile(report, `analytics_report_${timestamp}.txt`, "text/plain");
      toast.success("Report exported successfully!");
    } catch (error) {
      toast.error("Failed to export report");
    } finally {
      setIsExporting(false);
      setExportType(null);
      setIsOpen(false);
    }
  };

  const handleFullExport = async () => {
    if (isExporting) return;

    setIsOpen(false);
    setIsExportDialogOpen(true);
  };

  const handlePdfExport = async () => {
    if (isExporting) return;

    setIsExportDialogOpen(false);
    setIsExporting(true);
    setExportType("pdf");

    try {
      if (onGeneratePdfExport) {
        await onGeneratePdfExport();
      } else {
        await exportAnalytics({
          locations,
          stats,
          duration,
          appSummary,
          ioSummary,
          projectId,
          sessionIds,
          chartRefs,
          selectedMetric,
          totalLocations,
          filteredCount,
          polygonStats,
          siteData,
          appliedFilters: dataFilters,
          n78NeighborData,
          n78NeighborStats,
        });
      }
    } finally {
      setIsExporting(false);
      setExportType(null);
    }
  };

  const handleExcelExport = async () => {
    if (isExporting) return;

    if (!projectId || !Array.isArray(sessionIds) || sessionIds.length === 0) {
      toast.error("Project ID or session IDs are missing for Excel export.");
      return;
    }

    setIsExportDialogOpen(false);
    setIsExcelConfigDialogOpen(true);
  };

  const handleGenerateExcelExport = async () => {
    if (isExporting) return;

    if (!projectId || !Array.isArray(sessionIds) || sessionIds.length === 0) {
      toast.error("Project ID or session IDs are missing for Excel export.");
      return;
    }

    setIsExcelConfigDialogOpen(false);
    setIsExporting(true);
    setExportType("excel");

    const jobId = `excel_map_${projectId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const startMs = Date.now();
    const toastId = toast.info(
      <ReportProgressToast
        percent={5}
        label="Preparing Excel report..."
        elapsedSeconds={0}
      />,
      { autoClose: false, closeOnClick: false, draggable: false }
    );

    const pollInterval = setInterval(async () => {
      try {
        const data = await reportApi.getExcelReportProgress(jobId);
        const elapsed = Math.floor((Date.now() - startMs) / 1000);
        const pct = typeof data?.Progress === "number" ? data.Progress : typeof data?.progress === "number" ? data.progress : null;
        const stage = data?.Stage || data?.stage || "Generating Excel report...";
        if (pct !== null) {
          toast.update(toastId, {
            render: (
              <ReportProgressToast
                percent={pct}
                label={stage}
                elapsedSeconds={elapsed}
              />
            ),
            type: "info",
            isLoading: true,
          });
        }
      } catch {
        // ignore polling error
      }
    }, 600);

    try {
      const timestamp = getTimestampWithTime();
      const excelBlob = await reportApi.generateUnifiedMapExcel({
        jobId: jobId,
        projectId: Number(projectId),
        sessionIds: sessionIds.map((id) => Number(id)).filter(Number.isFinite),
        reportMode: excelReportMode,
        earfcnMode: excelEarfcnMode,
        earfcnWise: excelEarfcnMode === "earfcn_wise",
        filterByImageName: excelFilterByImageName,
      });

      clearInterval(pollInterval);

      downloadBlob(
        excelBlob instanceof Blob
          ? excelBlob
          : new Blob([excelBlob], {
              type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            }),
        `${exportContextLabel}_report_${projectId}_${timestamp}.xlsx`,
      );

      toast.update(toastId, {
        render: "Excel report downloaded successfully!",
        type: "success",
        isLoading: false,
        autoClose: 4000,
        closeOnClick: true,
      });
    } catch (error) {
      clearInterval(pollInterval);
      console.error("Export Excel report error:", error);
      toast.update(toastId, {
        render: error?.message || "Failed to generate Excel report",
        type: "error",
        isLoading: false,
        autoClose: 5000,
        closeOnClick: true,
      });
    } finally {
      clearInterval(pollInterval);
      setIsExporting(false);
      setExportType(null);
    }
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsExportMenuOpen(true)}
        className="flex h-9 items-center gap-2 rounded-lg bg-gradient-to-r from-green-600 to-emerald-600 px-3 py-1.5 text-sm font-medium text-white shadow-lg transition-all duration-200 hover:from-green-500 hover:to-emerald-500"
        title="Show export options"
      >
        <Download className="h-4 w-4" />
        <span className="hidden sm:inline">Export</span>
      </button>

      <Dialog open={isExportMenuOpen} onOpenChange={setIsExportMenuOpen}>
        <DialogContent
          title="Export options"
          className="max-w-lg border border-slate-700 bg-slate-900 text-slate-100"
          style={{ background: "#0f172a", color: "#e2e8f0", border: "1px solid #334155" }}
        >
          <DialogHeader>
            <DialogTitle>Export options</DialogTitle>
            <DialogDescription style={{ color: "#94a3b8" }}>
              Choose what you want to export.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => { setIsExportMenuOpen(false); exportNetworkSiteCSV(); }}
              disabled={!hasNetworkSiteExportSource || isExporting}
              className="flex items-center gap-3 rounded-lg border border-violet-500/30 bg-violet-500/10 px-4 py-3 text-left transition hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FileSpreadsheet className="h-5 w-5 text-violet-400" />
              <span>{isExporting && exportType === "network-site" ? "Exporting NetworkSite..." : "NetworkSite"}</span>
            </button>
            <button
              type="button"
              onClick={() => { setIsExportMenuOpen(false); handleFullExport(); }}
              disabled={!locations?.length || isExporting}
              className="flex items-center gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-left transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download className="h-5 w-5 text-emerald-400" />
              <span>Indoor Report</span>
            </button>
            <button type="button" onClick={() => { setIsExportMenuOpen(false); onRequestOverviewExport?.("kml"); }} className="flex items-center gap-3 rounded-lg border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-left transition hover:bg-blue-500/20">
              <Download className="h-5 w-5 text-blue-400" /><span>Export KML</span>
            </button>
            <button type="button" onClick={() => { setIsExportMenuOpen(false); onRequestOverviewExport?.("ppt"); }} className="flex items-center gap-3 rounded-lg border border-purple-500/30 bg-purple-500/10 px-4 py-3 text-left transition hover:bg-purple-500/20">
              <FileText className="h-5 w-5 text-purple-400" /><span>L3 Report</span>
            </button>
            <button type="button" onClick={() => { setIsExportMenuOpen(false); onRequestOverviewExport?.("download-ppt"); }} className="flex items-center gap-3 rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-left transition hover:bg-sky-500/20">
              <FileSpreadsheet className="h-5 w-5 text-sky-400" /><span>Download PPT</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsExportMenuOpen(false);
                setIsPredictionExportOpen(true);
              }}
              disabled={!projectId}
              className="flex items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-left transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FileText className="h-5 w-5 text-amber-400" /><span>Prediction PDF</span>
            </button>
          </div>
        </DialogContent>
      </Dialog>

      <PredictionExportDialog
        open={isPredictionExportOpen}
        onOpenChange={setIsPredictionExportOpen}
        projectId={projectId}
        projectName={projectName}
        context={predictionExportContext}
      />

      <Dialog open={isExportDialogOpen} onOpenChange={setIsExportDialogOpen}>
        <DialogContent
          title="Export Report"
          className="max-w-md border border-slate-700 bg-slate-900 text-slate-100"
          style={{
            background: "#0f172a",
            color: "#e2e8f0",
            border: "1px solid #334155",
            width: "100%",
            maxWidth: "28rem",
          }}
        >
          <DialogHeader>
            <DialogTitle>Export Report</DialogTitle>
            <DialogDescription style={{ color: "#94a3b8" }}>
              Choose the export format.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 py-2">
            <button
              onClick={handlePdfExport}
              disabled={isExporting}
              className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-left transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span className="flex items-center gap-3">
                <FileText className="h-5 w-5 text-emerald-400" />
                <span>PDF</span>
              </span>
              <span className="text-xs text-slate-400">Current link</span>
            </button>

            <button
              onClick={handleExcelExport}
              disabled={isExporting}
              className="flex items-center justify-between rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-left transition hover:bg-sky-500/20 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span className="flex items-center gap-3">
                <FileSpreadsheet className="h-5 w-5 text-sky-400" />
                <span>Excel</span>
              </span>
              <span className="text-xs text-slate-400">projectId + sessionIds</span>
            </button>
          </div>

          <DialogFooter>
            <button
              onClick={() => setIsExportDialogOpen(false)}
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm text-slate-300 transition hover:bg-slate-800"
            >
              Cancel
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isExcelConfigDialogOpen} onOpenChange={setIsExcelConfigDialogOpen}>
        <DialogContent
          title="Excel Report Options"
          className="max-w-md border border-slate-700 bg-slate-900 text-slate-100"
          style={{
            background: "#0f172a",
            color: "#e2e8f0",
            border: "1px solid #334155",
            width: "100%",
            maxWidth: "28rem",
          }}
        >
          <DialogHeader>
            <DialogTitle>Excel Report Options</DialogTitle>
            <DialogDescription style={{ color: "#94a3b8" }}>
              Choose how the Excel report should be generated.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-2">
            <div>
              <p className="mb-2 text-sm font-medium text-slate-200">Report Mode</p>
              <div className="grid grid-cols-2 gap-3">
                {["separate", "combined"].map((mode) => {
                  const isSelected = excelReportMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setExcelReportMode(mode)}
                      disabled={isExporting}
                      className={`rounded-lg border px-3 py-3 text-sm font-medium capitalize transition disabled:cursor-not-allowed disabled:opacity-60 ${
                        isSelected
                          ? "border-sky-400 bg-sky-500/20 text-sky-200"
                          : "border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-2 text-sm font-medium text-slate-200">EARFCN Option</p>
              <div className="grid grid-cols-2 gap-3">
                {[
                  { value: "earfcn_wise", label: "EARFCN Wise" },
                  { value: "without_earfcn_wise", label: "Without EARFCN Wise" },
                ].map((option) => {
                  const isSelected = excelEarfcnMode === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setExcelEarfcnMode(option.value)}
                      disabled={isExporting}
                      className={`rounded-lg border px-3 py-3 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                        isSelected
                          ? "border-sky-400 bg-sky-500/20 text-sky-200"
                          : "border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-slate-400">
                {excelEarfcnMode === "earfcn_wise"
                  ? "Separate blocks/sheets by EARFCN with unique value plots."
                  : "Combined band data without EARFCN separation."}
              </p>
            </div>

            <label
              htmlFor="excel-filter-by-image-name"
              className="flex cursor-pointer items-center gap-3 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-3"
            >
              <Checkbox
                id="excel-filter-by-image-name"
                checked={excelFilterByImageName}
                onCheckedChange={(checked) => setExcelFilterByImageName(checked === true)}
                disabled={isExporting}
                className="border-slate-400 data-[state=checked]:bg-sky-500"
              />
              <span>
                <span className="block text-sm font-medium text-slate-200">Filter By Image</span>
                <span className="block text-xs text-slate-400">
                  Include rows that have report image data.
                </span>
              </span>
            </label>
          </div>

          <DialogFooter className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setIsExcelConfigDialogOpen(false)}
              disabled={isExporting}
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm text-slate-300 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleGenerateExcelExport}
              disabled={isExporting}
              className="rounded-lg bg-sky-600 px-4 py-1.5 text-sm font-medium text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isExporting ? "Generating..." : "Generate"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

const getColorFromThresholds = (value, thresholds) => {
  if (value == null || isNaN(value)) return "#9CA3AF";

  if (!thresholds?.length) {
    if (value >= -80) return "#10B981";
    if (value >= -90) return "#34D399";
    if (value >= -100) return "#FBBF24";
    if (value >= -110) return "#F97316";
    return "#EF4444";
  }

  const sorted = [...thresholds]
    .filter((t) => t.min != null && t.max != null)
    .sort((a, b) => parseFloat(a.min) - parseFloat(b.min));

  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    const min = parseFloat(t.min);
    const max = parseFloat(t.max);
    const isLast = i === sorted.length - 1;

    if (value >= min && (isLast ? value <= max : value < max)) {
      return t.color;
    }
  }

  if (sorted.length > 0) {
    if (value < parseFloat(sorted[0].min)) return sorted[0].color;
    if (value > parseFloat(sorted[sorted.length - 1].max))
      return sorted[sorted.length - 1].color;
  }

  return "#9CA3AF";
};

const getSignalQuality = (value) => {
  if (value == null) return { label: "Unknown", color: "#9CA3AF" };
  if (value >= -80) return { label: "Excellent", color: "#10B981" };
  if (value >= -90) return { label: "Good", color: "#34D399" };
  if (value >= -100) return { label: "Fair", color: "#FBBF24" };
  if (value >= -110) return { label: "Poor", color: "#F97316" };
  return { label: "Very Poor", color: "#EF4444" };
};

function UnifiedDetailLogs({
  locations = [],
  allFilteredLocations = [],
  rawLocations = [],
  rawFilteredLocations = [],
  distance,
  totalLocations = 0,
  filteredCount = 0,
  onHighlightLogs,
  selectedMetric,
  siteData = [],
  pdfSiteNamesAvailable = false,
  siteToggle,
  enableSiteToggle,
  showSiteMarkers = true,
  showSiteSectors = true,
  appSummary,
  polygons = [],
  showPolygons,
  projectId,
  sessionIds = [],
  availableBands = [],
  availableL3Kpis = [],
  isLoading,
  thresholds,
  logArea,
  onClose,
  tptVolume,
  InpSummary,
  indoor,
  outdoor,
  technologyTransitions,
  bandTransitions = [],
  pciTransitions = [],
  techHandOver = false,
  bandHandover = false,
  pciHandover = false,
  durationTime,
  showN78Neighbors = false,
  n78NeighborData = [],
  n78NeighborStats = null,
  n78NeighborLoading = false,
  dataFilters = DEFAULT_DATA_FILTERS,
  availableTechnologies,
  reportTechnologyRawValues = {},
  hasProjectPolygon = false,
  onFilteredDataChange,
  showSubSession = false,
  subSessionData = [],
  subSessionSummary = null,
  subSessionLoading = false,
  subSessionRequestedIds = [],
  selectedSubSessionTarget = null,
  selectedSubSessionTargets = [],
  onSubSessionSelect,
  drawnShapeAnalytics = [],
  activeTabExternal = null,
  onActiveTabExternalChange,
  sitePredictionVersion = "original",
  enableGrid = false,
  canEnableGridView = false,
  gridCellStats = { total: 0, populated: 0 },
  lteGridEnabled = false,
  lteGridSizeMeters = 50,
  isCellSiteGridMode = false,
  isDeltaSiteGridMode = false,
  deltaGridScope = "selected",
  storedGridMetricMode = "avg",
  comparisonGridScenarioId,
  comparisonSiteScenarioId,
  storedGridTechnology = "ALL",
  storedGridUpdatedAt = null,
  siteScenarioListRevision = 0,
  conditionLogsLocations = [],
  conditionSectorLocations = [],
  mapPlotLocations = [],
  viewport = null,
  gridViewEnabled = false,
  gridViewSummary = null,
  showInsights = false,
  insights = [],
  selectedInsightId = null,
  onInsightSelect,
  predictionExportContext,
  projectName,
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState(activeTabExternal || "overview");
  const [pendingOverviewExport, setPendingOverviewExport] = useState(null);
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);
  // Latest progress reported by the backend while a PDF report is generating.
  const [reportProgress, setReportProgress] = useState(null);
  const isGeneratingReportRef = useRef(false);
  const [isPdfOptionsDialogOpen, setIsPdfOptionsDialogOpen] = useState(false);
  const [pdfReportType, setPdfReportType] = useState("combined"); // "combined" | "per_technology"
  const [includePdfSiteNames, setIncludePdfSiteNames] = useState(false);
  const [pdfMapViewType, setPdfMapViewType] = useState("raw"); // "grid" | "raw" -- only meaningful when the project has a polygon (canEnableGridView)
  const [pdfAggregation, setPdfAggregation] = useState("median"); // "max" | "mean" | "min" | "median" -- how samples in a grid cell collapse to one value (Grid view only)
  const [selectedPdfTechnologies, setSelectedPdfTechnologies] = useState([]);
  const { openSettings: openSettingsDialog } = useSettingsDialog();
  const { user, refreshUser } = useAuth();
  const reportCountryCode = getUserCountryCode(user);
  const reportRegion = getUserProjectRegion(user);
  const hasPdfSiteNames = pdfSiteNamesAvailable === true;
  const pdfOptionsLoading = pdfSiteNamesAvailable === null;

  useEffect(() => {
    setIncludePdfSiteNames(false);
  }, [projectId, reportCountryCode]);

  // Mirror the log Technology dropdown in UnifiedMapSidebar, including
  // selected values that may no longer be in the current available set.
  const availableReportTechnologies = useMemo(() => [...new Set([
    ...(availableTechnologies || []),
    ...(dataFilters?.technologies || []),
  ].map((technology) => String(technology ?? "").trim())
    .filter((technology) => technology && technology.toLowerCase() !== "all"))],
  [availableTechnologies, dataFilters?.technologies]);

  const openPdfOptionsDialog = () => {
    setIncludePdfSiteNames(false);
    setSelectedPdfTechnologies(availableReportTechnologies);
    setPdfMapViewType(canEnableGridView ? "grid" : "raw");
    setPdfAggregation("median");
    setIsPdfOptionsDialogOpen(true);
  };

  const togglePdfTechnology = (tech) => {
    setSelectedPdfTechnologies((prev) =>
      prev.includes(tech) ? prev.filter((t) => t !== tech) : [...prev, tech],
    );
  };

  useEffect(() => {
    refreshUser?.();
  }, [refreshUser]);
  const canGenerateReport = useMemo(
    () => hasFeatureAccess(user, FEATURE_KEYS.REPORT_GENERATION, false),
    [user],
  );
  const canUseBenchmarkTab = useMemo(
    () => hasFeatureAccess(user, FEATURE_KEYS.BENCHMARK_TAB, false),
    [user],
  );

  
  const rndRef = useRef(null);
  const contentRef = useRef(null);

  const HEADER_OFFSET = 70;
  const EDGE_GAP = 12;
  const MIN_PANEL_WIDTH = 280;
  const MAX_DOCKED_WIDTH = 560;
  const MIN_PANEL_HEIGHT = 240;

  const getViewportSize = useCallback(() => {
    const width = window?.innerWidth || 1280;
    const height = window?.innerHeight || 720;
    return { width, height };
  }, []);

  // The panel is absolutely positioned, so it has to be sized against the app
  // shell it sits in, not against the raw viewport. Guessing a fixed header
  // height is what pushed the panel past the bottom edge (the Electron title
  // bar and a wrapped header both shift it down) and made the page scroll, so
  // measure the container and the header instead.
  const getPanelFrame = useCallback(() => {
    const { width: viewportWidth, height: viewportHeight } = getViewportSize();
    const fallbackTop = HEADER_OFFSET;
    const fallback = {
      left: 0,
      top: fallbackTop,
      width: viewportWidth,
      height: Math.max(MIN_PANEL_HEIGHT, viewportHeight - fallbackTop),
    };

    const element = rndRef.current?.getSelfElement?.();
    const container = element?.parentElement;
    if (!container?.getBoundingClientRect) return fallback;

    const containerRect = container.getBoundingClientRect();
    if (!containerRect.width || !containerRect.height) return fallback;

    const headerRect = container
      .querySelector("header")
      ?.getBoundingClientRect();
    const top =
      headerRect && headerRect.bottom > containerRect.top
        ? Math.min(headerRect.bottom, containerRect.bottom)
        : containerRect.top;

    // Offsets are resolved against the offset parent, which is the viewport
    // unless an ancestor becomes positioned.
    const offsetParent = element.offsetParent;
    const originRect =
      offsetParent &&
      offsetParent !== document.body &&
      offsetParent !== document.documentElement
        ? offsetParent.getBoundingClientRect()
        : null;

    return {
      left: containerRect.left - (originRect?.left || 0),
      top: top - (originRect?.top || 0),
      width: Math.max(240, containerRect.width),
      height: Math.max(MIN_PANEL_HEIGHT, containerRect.bottom - top),
    };
  }, [getViewportSize]);

  const getDockedLayout = useCallback(() => {
    const frame = getPanelFrame();
    const maxWidth = Math.max(240, frame.width - EDGE_GAP * 2);
    const width = Math.max(
      Math.min(MIN_PANEL_WIDTH, maxWidth),
      Math.min(MAX_DOCKED_WIDTH, Math.floor(frame.width * 0.34), maxWidth),
    );
    const height = Math.max(MIN_PANEL_HEIGHT, frame.height - EDGE_GAP * 2);

    return {
      width,
      height,
      x: Math.max(
        frame.left + EDGE_GAP,
        frame.left + frame.width - width - EDGE_GAP,
      ),
      y: frame.top + Math.max(0, Math.min(EDGE_GAP, frame.height - height)),
    };
  }, [getPanelFrame]);

  const getExpandedLayout = useCallback(() => {
    const frame = getPanelFrame();
    const maxWidth = Math.max(240, frame.width - EDGE_GAP * 2);
    const preferredWidth = Math.floor(frame.width * 0.78);
    const minExpandedWidth = Math.min(maxWidth, MIN_PANEL_WIDTH + 220);
    const width = Math.max(
      minExpandedWidth,
      Math.min(preferredWidth, maxWidth),
    );

    const availableHeight = Math.max(
      MIN_PANEL_HEIGHT,
      frame.height - EDGE_GAP * 2,
    );
    const height = Math.max(
      MIN_PANEL_HEIGHT,
      Math.floor(availableHeight * 0.9),
    );

    return {
      width,
      height,
      x:
        frame.left +
        Math.max(EDGE_GAP, Math.floor((frame.width - width) / 2)),
      y:
        frame.top +
        Math.max(0, Math.min(EDGE_GAP, Math.floor((frame.height - height) / 2))),
    };
  }, [getPanelFrame]);

  // Keeps a manually dragged/resized panel inside the app area without
  // resetting the size the user picked.
  const clampPanelToFrame = useCallback(() => {
    const rnd = rndRef.current;
    const element = rnd?.getSelfElement?.();
    if (!rnd || !element) return;

    const frame = getPanelFrame();
    const width = Math.min(
      element.offsetWidth,
      Math.max(240, frame.width - EDGE_GAP * 2),
    );
    const height = Math.min(
      element.offsetHeight,
      Math.max(MIN_PANEL_HEIGHT, frame.height - EDGE_GAP * 2),
    );
    const position = rnd.getDraggablePosition?.() || {
      x: frame.left + EDGE_GAP,
      y: frame.top + EDGE_GAP,
    };
    const x = Math.max(
      frame.left + EDGE_GAP,
      Math.min(position.x, frame.left + frame.width - width - EDGE_GAP),
    );
    const y = Math.max(
      frame.top + EDGE_GAP,
      Math.min(position.y, frame.top + frame.height - height - EDGE_GAP),
    );

    if (width !== element.offsetWidth || height !== element.offsetHeight) {
      rnd.updateSize({ width, height });
    }
    if (x !== position.x || y !== position.y) {
      rnd.updatePosition({ x, y });
    }
  }, [getPanelFrame]);

  const initialPanelLayout = useMemo(() => getDockedLayout(), [getDockedLayout]);
  const distributionChartRef = useRef(null);
  const techChartRef = useRef(null);
  const comparisonChartRef = useRef(null);
  const radarChartRef = useRef(null);
  const bandChartRef = useRef(null);
  const operatorChartRef = useRef(null);
  const pciColorLegendRef = useRef(null);
  const providerPerfChartRef = useRef(null);
  const speedChartRef = useRef(null);
  const throughputTimelineChartRef = useRef(null);
  const jitterLatencyChartRef = useRef(null);
  const mosChartRef = useRef(null);
  const throughputChartRef = useRef(null);
  const signalChartRef = useRef(null);
  const qoeChartRef = useRef(null);

  const chartRefs = useMemo(
    () => ({
      distribution: distributionChartRef,
      tech: techChartRef,
      comparison: comparisonChartRef,
      radar: radarChartRef,
      band: bandChartRef,
      operator: operatorChartRef,
      pciColorLegend: pciColorLegendRef,
      providerPerf: providerPerfChartRef,
      speed: speedChartRef,
      throughputTimeline: throughputTimelineChartRef,
      jitterLatency: jitterLatencyChartRef,
      mosChart: mosChartRef,
      throughputChart: throughputChartRef,
      signalChart: signalChartRef,
      qoeChart: qoeChartRef,
    }),
    [],
  );

  const hasActiveFilters = useMemo(() => {
    return (
      dataFilters.providers?.length > 0 ||
      dataFilters.bands?.length > 0 ||
      dataFilters.technologies?.length > 0
    );
  }, [dataFilters]);

  const displayLocations = useMemo(() => (locations || []).map(getTechnologyDisplayLog), [locations]);
  const displayRawLocations = useMemo(() => (rawLocations || []).map(getTechnologyDisplayLog), [rawLocations]);
  const deferredLocations = useDeferredValue(displayLocations);
  const deferredRawLocations = useDeferredValue(displayRawLocations);
  const filteredLocations = useMemo(
    () =>
      hasActiveFilters
        ? applyDataFiltersToLocations(deferredLocations, dataFilters)
        : deferredLocations,
    [deferredLocations, dataFilters, hasActiveFilters],
  );
  const filteredRawLocations = useMemo(
    () =>
      hasActiveFilters
        ? applyDataFiltersToLocations(deferredRawLocations, dataFilters)
        : deferredRawLocations,
    [deferredRawLocations, dataFilters, hasActiveFilters],
  );
  const metricLabels = useMemo(
    () => getMetricLabelsForLocations(
      filteredRawLocations.length > 0 ? filteredRawLocations : filteredLocations,
    ),
    [filteredLocations, filteredRawLocations],
  );

  const exportLocations = useMemo(() => {
    if (Array.isArray(rawFilteredLocations) && rawFilteredLocations.length > 0) {
      return rawFilteredLocations;
    }
    if (Array.isArray(allFilteredLocations) && allFilteredLocations.length > 0) {
      return allFilteredLocations;
    }
    return filteredRawLocations.length > 0 ? filteredRawLocations : filteredLocations;
  }, [rawFilteredLocations, allFilteredLocations, filteredRawLocations, filteredLocations]);

  const videoSessionIds = useMemo(() => {
    const ids = sessionIds.filter((id) => /^\d+$/.test(String(id).trim())).map(Number);
    return [...new Set(ids.filter((id) => id > 0 && id <= 2_147_483_647))];
  }, [sessionIds]);
  const hasVideoSessions = videoSessionIds.length > 0;

  const availableTabs = useMemo(() => {
    let tabs = [...TABS];
    const isSiteLayerVisible = Boolean(enableSiteToggle && (showSiteMarkers || showSiteSectors));
    if (!isSiteLayerVisible) {
      tabs = tabs.filter((tab) => tab.id !== "conditionLogs");
    }
    if (!techHandOver && !bandHandover && !pciHandover) {
      tabs = tabs.filter(tab => tab.id !== 'handover');
    }
    if (!canUseBenchmarkTab) {
      tabs = tabs.filter((tab) => tab.id !== "operatorComparison");
    }
    if (showN78Neighbors && n78NeighborData?.length > 0) {
      tabs.push({ id: "n78", label: "Anchor" });
    }
    if (showSubSession) {
      tabs.push({ id: "subSession", label: "Sub Session" });
    }
    if (hasVideoSessions) {
      tabs.push({ id: "videoTestSummary", label: "Video Test Summary" });
    }
    tabs.push({ id: "webTiming", label: "Web Timing" });
    if (showInsights) {
      tabs.push({ id: "insights", label: "Insights" });
    }
    return tabs;
  }, [
    enableSiteToggle,
    showSiteMarkers,
    showSiteSectors,
    techHandOver,
    bandHandover,
    pciHandover,
    canUseBenchmarkTab,
    showN78Neighbors,
    n78NeighborData,
    showSubSession,
    hasVideoSessions,
    showInsights,
  ]);

  useEffect(() => {
    if (!activeTabExternal) return;
    setActiveTab((prev) => (prev === activeTabExternal ? prev : activeTabExternal));
  }, [activeTabExternal]);

  useEffect(() => {
    if (activeTab === "operatorComparison" && canUseBenchmarkTab) {
      return;
    }
    if (!availableTabs.some((tab) => tab.id === activeTab)) {
      const fallbackTab = availableTabs[0]?.id || "overview";
      setActiveTab(fallbackTab);
      onActiveTabExternalChange?.(fallbackTab);
    }
  }, [availableTabs, activeTab, canUseBenchmarkTab, onActiveTabExternalChange]);

  useEffect(() => {
    onFilteredDataChange?.(filteredLocations);
  }, [filteredLocations, onFilteredDataChange]);

  useEffect(() => {
    const syncPanelLayout = () => {
      if (!rndRef.current) return;
      const nextLayout = expanded ? getExpandedLayout() : getDockedLayout();
      rndRef.current.updateSize({
        width: nextLayout.width,
        height: nextLayout.height,
      });
      rndRef.current.updatePosition({
        x: nextLayout.x,
        y: nextLayout.y,
      });
    };

    // The first layout is computed before the panel is in the DOM, so it can
    // only fall back to viewport math - re-run it once the frame is measurable.
    syncPanelLayout();

    window.addEventListener("resize", syncPanelLayout);
    return () => window.removeEventListener("resize", syncPanelLayout);
  }, [collapsed, expanded, getDockedLayout, getExpandedLayout]);

  // The header wraps to a second row on narrow widths, which moves the top of
  // the available area without firing a window resize.
  useEffect(() => {
    if (collapsed || typeof ResizeObserver === "undefined") return;

    const container = rndRef.current?.getSelfElement?.()?.parentElement;
    if (!container) return;

    const observer = new ResizeObserver(() => clampPanelToFrame());
    observer.observe(container);
    const headerElement = container.querySelector("header");
    if (headerElement) observer.observe(headerElement);

    return () => observer.disconnect();
  }, [collapsed, clampPanelToFrame]);

  const conditionTabLocations = useMemo(() => {
    if (Array.isArray(conditionLogsLocations) && conditionLogsLocations.length > 0) {
      return conditionLogsLocations;
    }
    return filteredLocations;
  }, [conditionLogsLocations, filteredLocations]);

  const fetchDuration = async () => {
    if (!sessionIds?.length) return null;
    const resp = await adminApi.getNetworkDurations({ session_ids: sessionIds });
    return resp?.Data || null;
  };

  const { data: duration } = useSWR(
    sessionIds?.length ? ["network-duration", sessionIds] : null,
    fetchDuration,
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );

  const {
    data: videoTests,
    isLoading: videoTestsLoading,
    error: videoTestsError,
    mutate: reloadVideoTests,
  } = useSWR(
    activeTab === "videoTestSummary" && hasVideoSessions
      ? ["session-video-testing", videoSessionIds]
      : null,
    ([, ids]) => adminApi.getSessionVideoTesting(ids),
    { shouldRetryOnError: false },
  );

  const stats = useMemo(() => calculateStats(filteredLocations, selectedMetric), [filteredLocations, selectedMetric]);
  const ioSummary = useMemo(() => calculateIOSummary(logArea), [logArea]);
  const polygonStats = useMemo(() => {
    if (!polygons?.length) return null;
    const withPoints = polygons.filter((p) => p.pointCount > 0);
    const totalPoints = polygons.reduce((sum, p) => sum + (p.pointCount || 0), 0);
    return {
      total: polygons.length,
      withData: withPoints.length,
      totalPoints,
      avgPoints: (totalPoints / withPoints.length || 0).toFixed(1),
    };
  }, [polygons]);

  const handleToggleMaximize = () => {
    if (!rndRef.current) return;

    setExpanded((prev) => {
      const next = !prev;
      const nextLayout = next ? getExpandedLayout() : getDockedLayout();

      rndRef.current.updateSize({
        width: nextLayout.width,
        height: nextLayout.height,
      });
      rndRef.current.updatePosition({
        x: nextLayout.x,
        y: nextLayout.y,
      });

      return next;
    });
  };

  const downloadPdfBlob = (blob, filename) => {
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  };

  const buildReportSummary = () => ({
    "Project ID": projectId || "N/A",
    Sessions: sessionIds?.length || 0,
    "Total Locations": totalLocations?.toLocaleString?.() || totalLocations || 0,
    "Filtered Locations": filteredCount?.toLocaleString?.() || filteredCount || 0,
    Metric: selectedMetric || "RSRP",
    Average: stats?.avg != null ? `${stats.avg.toFixed(2)} dBm` : "N/A",
    Minimum: stats?.min != null ? `${stats.min.toFixed(2)} dBm` : "N/A",
    Maximum: stats?.max != null ? `${stats.max.toFixed(2)} dBm` : "N/A",
    "Active Tab": activeTab || "overview",
  });

  const waitForReportTabRender = async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await new Promise((resolve) => setTimeout(resolve, 350));
  };

  const collectCurrentTabReportPages = async (tab) => {
    const titleMap = {
      distribution: "Signal Distribution",
      tech: "Technology Distribution",
      comparison: "Operator Comparison",
      radar: "Signal Radar",
      band: "Band Distribution",
      operator: "Operator Distribution",
      pciColorLegend: "PCI Color Legend",
      providerPerf: "Provider Performance",
      speed: "Speed",
      throughputTimeline: "Throughput Timeline",
      jitterLatency: "Jitter And Latency",
      mosChart: "MOS",
      throughputChart: "Throughput",
      signalChart: "Signal",
      qoeChart: "QoE",
    };

    const pages = [];
    const seen = new Set();

    for (const [key, chartRef] of Object.entries(chartRefs)) {
      const element = chartRef?.current;
      if (!element || seen.has(element)) continue;
      seen.add(element);

      const image = await captureElementAsJpegDataUrl(element);
      pages.push({
        title: `${tab.label} - ${titleMap[key] || key}`,
        imageDataUrl: image.dataUrl,
        width: image.width,
        height: image.height,
      });
    }

    const shouldCaptureTabBody =
      pages.length === 0 ||
      tab.id === "conditionLogs" ||
      tab.id === "subSession";

    if (shouldCaptureTabBody && contentRef?.current) {
      const image = await captureElementAsJpegDataUrl(contentRef.current, {
        fullHeight: pages.length === 0 && tab.id !== "conditionLogs",
      });
      pages.push({
        title: tab.id === "conditionLogs" ? "Drive Logs / Coverage Optimisation" : `${tab.label} View`,
        imageDataUrl: image.dataUrl,
        width: image.width,
        height: image.height,
      });
    }

    return pages;
  };

  const collectAllTabReportPages = async (toastId) => {
    const originalTab = activeTab;
    const pages = [];

    try {
      for (const tab of availableTabs) {
        toast.update(toastId, {
          render: `Capturing ${tab.label}...`,
          type: "info",
          isLoading: true,
        });

        setActiveTab(tab.id);
        await waitForReportTabRender();

        const tabPages = await collectCurrentTabReportPages(tab);
        pages.push(...tabPages);
      }
    } finally {
      setActiveTab(originalTab);
      onActiveTabExternalChange?.(originalTab);
      await waitForReportTabRender();
    }

    return pages;
  };

  const handleExportPdfReport = async () => {
    if (!projectId) {
      toast.error("Missing Project ID. Please ensure you have a project selected.");
      return;
    }

    const toastId = toast.loading("Generating backend PDF report...");

    try {
      toast.update(toastId, {
        render: "Backend is preparing charts from raw drive logs...",
        type: "info",
        isLoading: true,
      });

      const pdfBlob = await reportApi.generateUnifiedMapPdf({
        projectId,
        sessionIds,
        title: "Unified Map Detail Report",
        generatedBy: user?.name || user?.username || user?.email || "",
        summary: buildReportSummary(),
      });

      downloadPdfBlob(
        pdfBlob instanceof Blob ? pdfBlob : new Blob([pdfBlob], { type: "application/pdf" }),
        `UnifiedMap_Report_${projectId}_${new Date().toISOString().split("T")[0]}.pdf`,
      );

      toast.update(toastId, { 
        render: "PDF report downloaded successfully!", 
        type: "success", 
        isLoading: false, 
        autoClose: 3000,
        closeButton: true
      });

    } catch (error) {
      console.error("Export PDF report error:", error);
      toast.update(toastId, { 
        render: error.message || "Failed to generate PDF report",
        type: "error", 
        isLoading: false,
        autoClose: 5000 
      });
    }
  };

  const handleGenerateReport = async () => {
    if (!canGenerateReport) {
      toast.error("Report generation is disabled for your license.");
      return;
    }

    if (!projectId || !user?.id) {
      toast.error(`Missing ${!projectId ? 'Project ID' : 'User ID'}. Please ensure you are logged in and have a project selected.`);
      return;
    }

    if (isGeneratingReportRef.current) {
      return;
    }

    const isPerTechnology = pdfReportType === "per_technology";
    // Both report types share the job API shape and have separate endpoints.
    const apiClient = isPerTechnology ? newPdfReportApi : reportApi;

    const REPORT_POLL_INTERVAL_MS = 2000;
    const REPORT_TIMEOUT_MS = 60 * 60 * 1000; // 60 minutes for heavy report generation
    const MAX_TRANSIENT_STATUS_ERRORS = 60; // keep polling for up to ~2 minutes of server misses

    isGeneratingReportRef.current = true;
    setIsGeneratingReport(true);
    setIsPdfOptionsDialogOpen(false);
    toast.info("Report generation started", { autoClose: 2000 });

    const toastId = toast.loading("Processing report request...");

    try {
      const genResponse = await apiClient.generateReport({
        project_id: projectId,
        user_id: user.id,
        ...(reportCountryCode ? { country_code: reportCountryCode, countryCode: reportCountryCode } : {}),
        ...(reportRegion ? { region: reportRegion } : {}),
        ...(isPerTechnology ? {
          technologies: [...new Set(selectedPdfTechnologies.flatMap((technology) =>
            reportTechnologyRawValues[technology]?.length
              ? reportTechnologyRawValues[technology]
              : [technology],
          ))],
          map_view_type: pdfMapViewType,
          ...(canEnableGridView && pdfMapViewType === "grid" ? { aggregation: pdfAggregation } : {}),
        } : { include_site_names: hasPdfSiteNames && includePdfSiteNames }),
      });

      const reportId = genResponse?.report_id;

      if (reportId) {
        toast.update(toastId, { render: "Report generating... this may take a moment", type: "info", isLoading: true });
        const reportStartedAtMs = Date.now();
        const deadline = reportStartedAtMs + REPORT_TIMEOUT_MS;
        let statusResponse = null;
        let transientStatusErrors = 0;
        let reportCancelled = false;
        let reportCancelling = false;
        let lastProgressInfo = null;
        // Cancel: the backend reports "cancelled" at once and stops the report at its next step.
        const cancelReport = async () => {
          if (reportCancelling) return;
          reportCancelling = true;
          if (lastProgressInfo) {
            toast.update(toastId, {
              render: <ReportProgressToast {...lastProgressInfo} onCancel={cancelReport} cancelling />,
              type: "info",
              isLoading: true,
            });
          }
          try {
            await apiClient.cancelReport(reportId);
          } catch (cancelError) {
            reportCancelling = false;
            toast.warn("Could not cancel the report. It is still running.");
          }
        };

        while (Date.now() < deadline) {
          try {
            statusResponse = await apiClient.getReportStatus(reportId);
            transientStatusErrors = 0;
          } catch (statusError) {
            transientStatusErrors += 1;
            const message = statusError?.message || "Waiting for Python report service...";
            const isReportStatusMiss =
              String(message).includes("Status: 404") ||
              String(message).toLowerCase().includes("not_found");

            if (!isReportStatusMiss && transientStatusErrors >= MAX_TRANSIENT_STATUS_ERRORS) {
              throw new Error(
                `${message} Report generation may still be running. Please try checking again after the Python service is back.`
              );
            }

            toast.update(toastId, {
              render: "Report is still processing. Waiting for Python service response...",
              type: "info",
              isLoading: true,
            });
            await new Promise((resolve) => setTimeout(resolve, REPORT_POLL_INTERVAL_MS));
            continue;
          }
          const reportStatus = statusResponse?.status;

          // The backend reports the current step and percentage while it
          // runs; an older backend that doesn't keeps the plain message.
          if (reportStatus === "processing" && statusResponse?.progress != null) {
            const progressInfo = {
              percent: statusResponse.progress,
              label: statusResponse.step_label,
              elapsedSeconds: Math.floor((Date.now() - reportStartedAtMs) / 1000),
              etaSeconds: statusResponse.eta_seconds,
            };
            setReportProgress(progressInfo);
            lastProgressInfo = progressInfo;
            toast.update(toastId, {
              render: <ReportProgressToast {...progressInfo} onCancel={cancelReport} cancelling={reportCancelling} />,
              type: "info",
              isLoading: true,
            });
          }

          if (reportStatus === "ready") {
            break;
          }

          if (reportStatus === "cancelled") {
            reportCancelled = true;
            break;
          }

          if (reportStatus === "failed") {
            throw new Error(statusResponse?.error || "Report generation failed");
          }

          await new Promise((resolve) => setTimeout(resolve, REPORT_POLL_INTERVAL_MS));
        }

        if (reportCancelled) {
          toast.update(toastId, {
            render: "Report generation cancelled.",
            type: "info",
            isLoading: false,
            autoClose: 4000,
            closeButton: true,
          });
          return;
        }

        if (statusResponse?.status !== "ready") {
          throw new Error("Report generation timed out. The report may still finish in the backend. Please try again in a minute.");
        }

        const checkResponse = await apiClient.downloadReport(reportId);

        downloadPdfBlob(
          checkResponse instanceof Blob ? checkResponse : new Blob([checkResponse], { type: "application/pdf" }),
          `Report_${projectId}${isPerTechnology ? "_PerTechnology" : ""}_${new Date().toISOString().split('T')[0]}.pdf`,
        );

        toast.update(toastId, {
          render: "Report downloaded successfully!",
          type: "success",
          isLoading: false,
          autoClose: 3000,
          closeButton: true
        });

      } else {
         console.error("Unexpected API response:", genResponse);
         toast.update(toastId, {
           render: "Failed to start generation - no report ID returned",
           type: "error",
           isLoading: false,
           autoClose: 5000
         });
         setIsGeneratingReport(false);
      }

    } catch (error) {
      console.error("Report generation error:", error);
      toast.update(toastId, {
        render: error.message || error,
        type: "error",
        isLoading: false,
        autoClose: 5000
      });
    } finally {
      isGeneratingReportRef.current = false;
      setIsGeneratingReport(false);
      setReportProgress(null);
    }
  };

  if (collapsed) {
    return (
      <div className="fixed bottom-4 left-4 flex gap-2 z-[1000]">
        <button
          onClick={() => setCollapsed(false)}
          className="bg-slate-900 text-white px-4 py-2 rounded-lg shadow-lg hover:bg-slate-800 transition-all flex items-center gap-2 text-sm"
        >
          <BarChart3 className="h-4 w-4" />
          Show Analytics
          {hasActiveFilters && (
            <span className="ml-1 bg-blue-500 text-white text-xs px-1.5 py-0.5 rounded-full font-medium">Filtered</span>
          )}
        </button>
        <button onClick={onClose} className="bg-red-900 text-white px-3 py-2 rounded-lg shadow-lg hover:bg-red-800 transition-all text-sm">
          ✕
        </button>
      </div>
    );
  }

  return (
    <Rnd
      ref={rndRef}
      default={{
        x: initialPanelLayout.x,
        y: initialPanelLayout.y,
        width: initialPanelLayout.width,
        height: initialPanelLayout.height,
      }}
      minWidth={240}
      minHeight={220}
      bounds="window"
      dragHandleClassName="drag-handle"
      className="z-[1000] shadow-2xl border border-gray-700 bg-gray-900 rounded-lg overflow-hidden flex flex-col min-h-0"
    >
      <div className="h-full min-h-0 flex flex-col">
      <div className="flex items-center justify-between p-3 border-b border-slate-700 bg-slate-900 rounded-t-lg drag-handle cursor-move select-none shrink-0">
        <div className="flex items-center gap-3">
          
          <h3 className="font-semibold text-lg text-slate-100">Analytics </h3>
          {hasActiveFilters && (
            <span className="bg-blue-500 text-white text-xs px-2 py-1 rounded-full flex items-center gap-1">
              <Filter className="h-3 w-3" />
              Filtered
            </span>
          )}
          {n78NeighborLoading && (
            <div className="flex items-center gap-1 text-sm text-blue-400">
              <Loader2 className="animate-spin h-3 w-3" />
            </div>
          )}
        </div>

        <div className="flex items-center gap-2" onMouseDown={(e) => e.stopPropagation()}>
          {canGenerateReport && (
            <button
              onClick={openPdfOptionsDialog}
              disabled={isGeneratingReport || !locations?.length}
              className={`
                flex items-center gap-2 px-3 py-1.5 rounded-lg font-medium text-sm
                transition-all duration-200
                ${!isGeneratingReport && locations?.length
                  ? "bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-500 hover:to-cyan-500 text-white shadow-lg hover:shadow-blue-500/25"
                  : "bg-slate-700 text-slate-400 cursor-not-allowed"
                }
              `}
              title="Generate PDF report"
            >
              {isGeneratingReport ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{reportProgress ? `Generating ${reportProgress.percent}%` : "Generating..."}</span>
                </>
              ) : (
                <>
                  <FileText className="h-4 w-4" />
                  <span className="hidden sm:inline"> Outdoor PDF</span>
                </>
              )}
            </button>
          )}

          <Dialog open={isPdfOptionsDialogOpen} onOpenChange={setIsPdfOptionsDialogOpen}>
            <DialogContent
              title="PDF Report Options"
              className="max-w-md border border-slate-700 bg-slate-900 text-slate-100"
              style={{
                background: "#0f172a",
                color: "#e2e8f0",
                border: "1px solid #334155",
                width: "100%",
                maxWidth: "28rem",
              }}
            >
              <DialogHeader>
                <DialogTitle>PDF Report Options</DialogTitle>
                <DialogDescription style={{ color: "#94a3b8" }}>
                  Choose how the PDF report should be generated.
                </DialogDescription>
              </DialogHeader>

              {pdfOptionsLoading && (
                <div role="status" className="flex items-center gap-2 py-3 text-sm text-slate-300">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Loading report options…
                </div>
              )}
              <div className="space-y-5 py-2" hidden={pdfOptionsLoading}>
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-sm font-medium text-slate-200">Report Type</p>
                    <button
                      type="button"
                      onClick={() => openSettingsDialog({ initialParam: "report_acceptance" })}
                      title="Open Report Acceptance settings"
                      className="flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 underline"
                    >
                      <Settings size={12} />
                      Report Acceptance
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    {[
                      { value: "combined", label: "Combined" },
                      { value: "per_technology", label: "Per Technology" },
                    ].map(({ value, label }) => {
                      const isSelected = pdfReportType === value;
                      return (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setPdfReportType(value)}
                          disabled={isGeneratingReport}
                          className={`rounded-lg border px-3 py-3 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                            isSelected
                              ? "border-sky-400 bg-sky-500/20 text-sky-200"
                              : "border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700"
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {pdfReportType === "combined" && hasPdfSiteNames && (
                  <label htmlFor="pdf-include-site-names" className="flex cursor-pointer items-center gap-3 text-sm text-slate-200">
                    <Checkbox
                      id="pdf-include-site-names"
                      checked={includePdfSiteNames}
                      onCheckedChange={(checked) => setIncludePdfSiteNames(checked === true)}
                      disabled={isGeneratingReport}
                    />
                    Include site names on maps
                  </label>
                )}

                {pdfReportType === "per_technology" && (
                  <>
                    <div>
                      <p className="mb-2 text-sm font-medium text-slate-200">Technologies</p>
                      {availableReportTechnologies.length === 0 ? (
                        <p className="text-xs text-slate-400">No technology data available for this project.</p>
                      ) : (
                        <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-700 bg-slate-800/70 p-2">
                          {availableReportTechnologies.map((tech) => (
                            <label
                              key={tech}
                              htmlFor={`pdf-tech-${tech}`}
                              className="flex cursor-pointer items-center gap-3 rounded px-2 py-1.5 hover:bg-slate-700/60"
                            >
                              <Checkbox
                                id={`pdf-tech-${tech}`}
                                checked={selectedPdfTechnologies.includes(tech)}
                                onCheckedChange={() => togglePdfTechnology(tech)}
                                disabled={isGeneratingReport}
                                className="border-slate-400 data-[state=checked]:bg-sky-500"
                              />
                              <span className="text-sm text-slate-200">{tech}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>

                    {canEnableGridView && (
                      <div>
                        <p className="mb-2 text-sm font-medium text-slate-200">Map View</p>
                        <div className="grid grid-cols-2 gap-3">
                          {[
                            { value: "grid", label: "Grid" },
                            { value: "raw", label: "Raw" },
                          ].map(({ value, label }) => {
                            const isSelected = pdfMapViewType === value;
                            return (
                              <button
                                key={value}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => setPdfMapViewType(value)}
                                disabled={isGeneratingReport}
                                className={`rounded-lg border px-3 py-3 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                                  isSelected
                                    ? "border-sky-400 bg-sky-500/20 text-sky-200"
                                    : "border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700"
                                }`}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {canEnableGridView && pdfMapViewType === "grid" && (
                      <div>
                        <p className="mb-2 text-sm font-medium text-slate-200">Grid Aggregation</p>
                        <div className="grid grid-cols-4 gap-3">
                          {[
                            { value: "max", label: "Max" },
                            { value: "mean", label: "Mean" },
                            { value: "min", label: "Min" },
                            { value: "median", label: "Median" },
                          ].map(({ value, label }) => {
                            const isSelected = pdfAggregation === value;
                            return (
                              <button
                                key={value}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => setPdfAggregation(value)}
                                disabled={isGeneratingReport}
                                className={`rounded-lg border px-3 py-3 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                                  isSelected
                                    ? "border-sky-400 bg-sky-500/20 text-sky-200"
                                    : "border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700"
                                }`}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              <DialogFooter className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsPdfOptionsDialogOpen(false)}
                  disabled={isGeneratingReport}
                  className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm text-slate-300 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleGenerateReport}
                  disabled={
                    isGeneratingReport || pdfOptionsLoading ||
                    (pdfReportType === "per_technology" && selectedPdfTechnologies.length === 0)
                  }
                  className="rounded-lg bg-sky-600 px-4 py-1.5 text-sm font-medium text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isGeneratingReport ? "Generating..." : "Generate"}
                </button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <ExportDropdown
            locations={exportLocations}
            stats={stats}
            duration={duration}
            appSummary={appSummary}
            ioSummary={ioSummary}
            projectId={projectId}
            sessionIds={sessionIds}
            chartRefs={chartRefs}
            selectedMetric={selectedMetric}
            totalLocations={totalLocations}
            filteredCount={exportLocations.length}
            polygonStats={polygonStats}
            siteData={siteData}
            dataFilters={dataFilters}
            n78NeighborData={n78NeighborData}
            n78NeighborStats={n78NeighborStats}
            technologyTransitions={technologyTransitions}
            mapLogLocations={conditionTabLocations}
            contentRef={contentRef}
            activeTab={activeTab}
            indoor={indoor}
            outdoor={outdoor}
            onGeneratePdfExport={handleExportPdfReport}
            onRequestOverviewExport={(action) => {
              setPendingOverviewExport(action);
              if (activeTab !== "overview") {
                setActiveTab("overview");
                onActiveTabExternalChange?.("overview");
              }
            }}
            predictionExportContext={predictionExportContext}
            projectName={projectName}
          />

          <button
            onClick={handleToggleMaximize}
            className="text-slate-400 hover:text-blue-400 p-1 rounded hover:bg-slate-800"
            title={expanded ? "Restore" : "Maximize"}
          >
            {expanded ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </button>

          <button
            onClick={() => setCollapsed(true)}
            className="text-slate-400 hover:text-white px-2 py-1 rounded hover:bg-slate-800 font-bold"
            title="Collapse"
          >
            −
          </button>

          <button
            onClick={onClose}
            className="text-slate-400 hover:text-red-400 px-2 py-1 rounded hover:bg-slate-800"
            title="Close"
          >
            ✕
          </button>
        </div>
      </div>

      <div
        className="flex min-w-0 flex-nowrap gap-2 overflow-x-auto overflow-y-hidden border-b border-slate-700 bg-slate-900 p-3 shrink-0 overscroll-x-contain"
        onMouseDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        style={{ overflowWrap: "normal" }}
      >
        {availableTabs.map((tab) => (
          <TabButton
            key={tab.id}
            active={activeTab === tab.id}
            onClick={() => {
              setActiveTab(tab.id);
              onActiveTabExternalChange?.(tab.id);
            }}
            className={tab.id === "n78" ? "bg-purple-900/30 border-purple-700/50" : ""}
          >
            {tab.id === "n78" && <Radio className="h-3 w-3 flex-shrink-0" />}
            {tab.label}
          </TabButton>
        ))}
      </div>

    

      <div
        ref={contentRef}
        className="flex-1 min-h-0 overflow-y-auto  p-4 space-y-4 cursor-default"
        onMouseDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        {isLoading && <LoadingSpinner />}

        <Suspense fallback={<LoadingSpinner />}>
          {activeTab === "overview" &&
            (filteredLocations.length > 0 || filteredRawLocations.length > 0 || drawnShapeAnalytics.length > 0) && (
            <OverviewTab
              totalLocations={totalLocations}
              filteredCount={filteredRawLocations.length || filteredLocations.length}
              siteData={siteData}
              distance={distance}
              siteToggle={siteToggle}
              enableSiteToggle={enableSiteToggle}
              showPolygons={showPolygons}
              polygonStats={polygonStats}
              stats={stats}
              selectedMetric={selectedMetric}
              ioSummary={ioSummary}
              durationData={durationTime}
              duration={duration}
              locations={filteredRawLocations.length > 0 ? filteredRawLocations : filteredLocations}
              mapPlotLocations={mapPlotLocations}
              expanded={expanded}
              tptVolume={tptVolume}
              drawnShapeAnalytics={drawnShapeAnalytics}
              sessionIds={sessionIds}
              projectId={projectId}
              availableBands={availableBands}
              availableL3Kpis={availableL3Kpis}
              reportTechnologies={availableReportTechnologies}
              dataFilters={dataFilters}
              hasProjectPolygon={hasProjectPolygon}
              gridViewEnabled={gridViewEnabled}
              gridViewSummary={gridViewSummary}
              metricLabels={metricLabels}
              pendingExportAction={pendingOverviewExport}
              onPendingExportActionHandled={() => setPendingOverviewExport(null)}
            />
            )}

          {activeTab === "signal" && (
            <SignalTab
              locations={filteredLocations}
              selectedMetric={selectedMetric}
              thresholds={thresholds}
              expanded={expanded}
              chartRefs={chartRefs}
              metricLabels={metricLabels}
            />
          )}

          {activeTab === "conditionLogs" && (
            <ConditionLogsTab
              locations={conditionTabLocations}
              sectorSummaryLocations={conditionSectorLocations}
              projectId={projectId}
              selectedMetric={selectedMetric}
              sitePredictionVersion={sitePredictionVersion}
              thresholds={thresholds}
              enableGrid={enableGrid}
              gridCellStats={gridCellStats}
              lteGridEnabled={lteGridEnabled}
              lteGridSizeMeters={lteGridSizeMeters}
              isCellSiteGridMode={isCellSiteGridMode}
              isDeltaSiteGridMode={isDeltaSiteGridMode}
              deltaGridScope={deltaGridScope}
              storedGridMetricMode={storedGridMetricMode}
              comparisonGridScenarioId={comparisonGridScenarioId}
              comparisonSiteScenarioId={comparisonSiteScenarioId}
              storedGridTechnology={storedGridTechnology}
              storedGridUpdatedAt={storedGridUpdatedAt}
              siteScenarioListRevision={siteScenarioListRevision}
              viewport={viewport}
              expanded={expanded}
              metricLabels={metricLabels}
            />
          )}

          {activeTab === "operatorComparison" && (
            <OperatorComparisonTab
              locations={filteredRawLocations.length > 0 ? filteredRawLocations : filteredLocations}
              chartRefs={chartRefs}
              expanded={expanded}
              enableSiteToggle={enableSiteToggle}
              metricLabels={metricLabels}
            />
          )}

          {activeTab === "network" && (
            <NetworkTab
              locations={gridViewEnabled ? filteredLocations : filteredRawLocations}
              expanded={expanded}
              chartRefs={chartRefs}
              metricLabels={metricLabels}
            />
          )}

          {activeTab === "performance" && (
            <PerformanceTab
              locations={filteredRawLocations}
              expanded={expanded}
              chartRefs={chartRefs}
              metricLabels={metricLabels}
              onHighlightLogs={onHighlightLogs}
            />
          )}

          {activeTab === "Application" && (
            <ApplicationTab
              appSummary={appSummary}
              expanded={expanded}
              chartRefs={chartRefs}
              metricLabels={metricLabels}
            />
          )}

          {activeTab === "io" && (
            <IOAnalysis
              indoor={indoor}
              outdoor={outdoor}
              expanded={expanded}
              chartRefs={chartRefs}
              metricLabels={metricLabels}
            />
          )}

          {activeTab === "handover" && (
            <HandoverAnalysisTab
              transitions={technologyTransitions}
              bandTransitions={bandTransitions}
              pciTransitions={pciTransitions}
              expanded={expanded}
              showTechnology={techHandOver}
              showBand={bandHandover}
              showPci={pciHandover}
              metricLabels={metricLabels}
            />
          )}


          {activeTab === "insights" && (
            <InsightsTab
              insights={insights}
              selectedInsightId={selectedInsightId}
              onInsightSelect={onInsightSelect}
            />
          )}

          {activeTab === "n78" && (
            <N78AnalysisTab
              n78NeighborData={n78NeighborData}
              n78NeighborLoading={n78NeighborLoading}
              thresholds={thresholds}
              expanded={expanded}
              metricLabels={metricLabels}
              primaryData={filteredRawLocations.length > 0 ? filteredRawLocations : filteredLocations}
            />
          )}

          {activeTab === "subSession" && (
            <SubSessionAnalyticsTab
              subSessionData={subSessionData}
              subSessionSummary={subSessionSummary}
              networkLogData={filteredRawLocations.length > 0 ? filteredRawLocations : filteredLocations}
              requestedSessionIds={subSessionRequestedIds}
              loading={subSessionLoading}
              selectedSubSessionTarget={selectedSubSessionTarget}
              selectedSubSessionTargets={selectedSubSessionTargets}
              onSubSessionSelect={onSubSessionSelect}
              metricLabels={metricLabels}
            />
          )}

          {activeTab === "videoTestSummary" && hasVideoSessions && (
            <VideoTestSummaryTab
              sessionIds={videoSessionIds}
              results={videoTests}
              loading={videoTestsLoading}
              error={videoTestsError}
              onRetry={reloadVideoTests}
            />
          )}
          {activeTab === "webTiming" && (
            <WebTimingTab locations={rawLocations} loading={isLoading} />
          )}
        </Suspense>
      </div>
      </div>
    </Rnd>
  );
}

export default React.memo(UnifiedDetailLogs);
