// src/components/UnifiedMapSidebar.jsx
import React, { useMemo, useCallback, memo, useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Rnd } from "react-rnd";
import { toast } from "react-toastify";
import {
  X,
  RefreshCw,
  AlertTriangle,
  Minus,
  Plus,
  ChevronDown,
  ChevronRight,
  Database,
  Radio,
  Grid3X3,
  ArrowLeftRight,
  Check,
  Smartphone,
  TowerControl,
  Trash2,
  Pencil,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { mapViewApi, predictionApi } from "@/api/apiEndpoints";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { FEATURE_KEYS, hasFeatureAccess } from "@/utils/featureAccess";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import {
  getMetricLabelsForLocations,
  getTechnologyMetricOptions,
  GRID_VIEW_ALLOWED_METRICS,
  UNIFIED_MAP_METRIC_OPTIONS,
  WIFI_UNIFIED_MAP_METRIC_OPTIONS,
} from "@/utils/technologyMetricLabels";
import { getTechnologyFamily } from "@/utils/technologySelection";
import { DEBUG_L3 } from "@/utils/l3Debug";
import { canonicalNetworkLogField, canonicalNetworkLogFields } from "@/utils/networkLogExtraFields.js";
import SwapSectorPanel from "./SwapSectorPanel";
import ReportProgressToast from "./ReportProgressToast";

// Swap Sector is disabled for now: the section is hidden from the sidebar.
// Set to true to bring it back.
const SHOW_SWAP_SECTOR = false;

const LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS = Object.freeze({
  operator: "all",
  radiusMeters: 500,
  gridResolutionMeters: 25,
  workers: 3,
  neighborSiteCount: 2,
  maxInterferenceSites: 10,
  maxNeighborsPerUpdateCell: 2,
  etiltCandidateMaxDeltaDeg: 2,
  azimuthFallbackMaxDeltaDeg: 25,
  azimuthFallbackStepDeg: 5,
});

const PCI_OPTIMIZATION_DEFAULTS = Object.freeze({
  region: "india",
  operator: "all",
  primaryOnly: true,
  filterSitesToPolygon: true,
  filterLogsToPolygon: false,
  neighborDistanceMeters: 500,
  collision: true,
  confusion: true,
  modRules: "3",
  grouped: false,
  coCentric: false,
  runOptimizer: true,
  siteIds: "",
  maxSites: 0,
});

const normalizeLteCountryCode = (value) => {
  const raw = String(value || "").trim().toUpperCase();
  if (!raw) return "";
  if (["TAIWAN", "TWN"].includes(raw)) return "TW";
  if (["INDIA", "IND"].includes(raw)) return "IN";
  return raw;
};

const getLteRegionFromCountryCode = (value) => {
  const normalized = normalizeLteCountryCode(value);
  if (normalized === "TW") return "taiwan";
  if (normalized === "IN") return "india";
  return "";
};

const Checkbox = memo(
  ({ checked, onChange, disabled = false, className = "" }) => (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => !disabled && onChange?.(!checked)}
      className={`
      w-5 h-5 rounded border-2 flex items-center justify-center transition-all shrink-0
      ${checked
          ? "bg-blue-600 border-blue-600"
          : "bg-slate-700 border-slate-500 hover:border-slate-400"
        }
      ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}
      ${className}
    `}
    >
      {checked && <Check className="h-3.5 w-3.5 text-white stroke-[3]" />}
    </button>
  ),
);
Checkbox.displayName = "Checkbox";

// Custom Toggle Switch - Fully Visible
const ToggleSwitch = memo(({ checked, onChange, disabled = false }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => !disabled && onChange?.(!checked)}
    className={`
      relative w-11 h-6 rounded-full transition-all shrink-0
      ${checked ? "bg-blue-600" : "bg-slate-600"}
      ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}
    `}
  >
    <span
      className={`
        absolute top-1 w-4 h-4 rounded-full bg-white  transition-all
        ${checked ? "left-6" : "left-1"}
      `}
    />
  </button>
));
ToggleSwitch.displayName = "ToggleSwitch";

const CollapsibleSection = memo(
  ({ title, icon: Icon, children, defaultOpen = false, badge = null }) => {
    const [isOpen, setIsOpen] = useState(defaultOpen);

    return (
      <div className="border border-slate-700/50 rounded-lg overflow-hidden bg-slate-900/50">
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="w-full flex items-center justify-between p-3 hover:bg-slate-800/50 transition-colors"
        >
          <div className="flex items-center gap-2">
            {Icon && <Icon className="h-4 w-4 text-blue-400" />}
            <span className="text-sm font-medium text-slate-100">{title}</span>
            {badge !== null && (
              <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-blue-600 text-white rounded-full">
                {badge}
              </span>
            )}
          </div>
          {isOpen ? (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-400" />
          )}
        </button>
        {isOpen && (
          <div className="px-3 pb-3 pt-1 space-y-3 border-t border-slate-700/50">
            {children}
          </div>
        )}
      </div>
    );
  },
);
CollapsibleSection.displayName = "CollapsibleSection";

const ToggleRow = memo(
  ({
    label,
    description,
    checked,
    onChange,
    disabled = false,
    useSwitch = false,
  }) => (
    <div className="flex items-center justify-between py-1.5 gap-3">
      <div className="flex-1 min-w-0">
        <div className="text-sm text-slate-200">{label}</div>
        {description && (
          <div className="text-xs text-slate-500 truncate">{description}</div>
        )}
      </div>
      {useSwitch ? (
        <ToggleSwitch
          checked={checked}
          onChange={onChange}
          disabled={disabled}
        />
      ) : (
        <Checkbox checked={checked} onChange={onChange} disabled={disabled} />
      )}
    </div>
  ),
);
ToggleRow.displayName = "ToggleRow";

const SelectRow = memo(
  ({
    label,
    value,
    onChange,
    options,
    placeholder,
    disabled = false,
    className = "",
    searchable = false,
  }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState("");
    const containerRef = useRef(null);
    const panelRef = useRef(null);
    const [position, setPosition] = useState({ top: 0, left: 0, width: 0 });
    const normalizedSearchTerm = searchTerm.trim().toLowerCase();
    const filteredOptions = searchable
      ? options.filter((opt) =>
          `${opt.label ?? ""} ${opt.value ?? ""}`
            .toLowerCase()
            .includes(normalizedSearchTerm),
        )
      : options;
    const selectedOption = options.find((opt) => opt.value === value);

    const updatePosition = useCallback(() => {
      const trigger = containerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      setPosition({ top: rect.bottom + 4, left: rect.left, width: rect.width });
    }, []);

    useEffect(() => {
      if (!searchable || !isOpen) return undefined;
      updatePosition();
      window.addEventListener("scroll", updatePosition, true);
      window.addEventListener("resize", updatePosition);
      return () => {
        window.removeEventListener("scroll", updatePosition, true);
        window.removeEventListener("resize", updatePosition);
      };
    }, [isOpen, searchable, updatePosition]);

    useEffect(() => {
      if (!searchable || !isOpen) return undefined;
      const handleClickOutside = (event) => {
        if (
          !containerRef.current?.contains(event.target) &&
          !panelRef.current?.contains(event.target)
        ) {
          setIsOpen(false);
          setSearchTerm("");
        }
      };
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [isOpen, searchable]);

    if (searchable) {
      return (
        <div className={`min-w-0 flex-1 space-y-1.5 ${className}`} ref={containerRef}>
          {label && <Label className="text-sm font-semibold text-white">{label}</Label>}
          {isOpen ? (
            <Input
              autoFocus
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Escape") {
                  setIsOpen(false);
                  setSearchTerm("");
                }
              }}
              placeholder="Search KPI..."
              className="h-8 border-slate-600 bg-slate-800 text-xs text-white placeholder:text-slate-500"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                if (disabled) return;
                setIsOpen(true);
                setSearchTerm("");
              }}
              disabled={disabled}
              className="flex h-8 w-full min-w-0 items-center justify-between rounded-md border border-slate-600 bg-slate-800 px-3 text-left text-xs text-white disabled:opacity-50"
            >
              <span className="truncate">{selectedOption?.label || placeholder}</span>
              <ChevronDown className="h-4 w-4 shrink-0 ml-2 opacity-50" />
            </button>
          )}
          {isOpen && typeof document !== "undefined" && createPortal(
            <div
              ref={panelRef}
              style={{
                position: "fixed",
                top: `${position.top}px`,
                left: `${position.left}px`,
                width: `${position.width}px`,
                zIndex: 1000,
              }}
              className="max-h-60 overflow-y-auto rounded-md border border-slate-700 bg-slate-900 py-1 text-white shadow-lg overscroll-contain"
            >
              {filteredOptions.length > 0 ? (
                filteredOptions.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={Boolean(opt.disabled)}
                    onClick={() => {
                      if (opt.disabled) return;
                      onChange(opt.value);
                      setIsOpen(false);
                      setSearchTerm("");
                    }}
                    className="flex w-full items-center px-2 py-1.5 text-left text-xs text-white hover:bg-slate-800 disabled:pointer-events-none disabled:opacity-40"
                  >
                    <span className="truncate">{opt.label}</span>
                  </button>
                ))
              ) : (
                <div className="px-2 py-2 text-xs text-slate-400">No KPI found</div>
              )}
            </div>,
            document.body,
          )}
        </div>
      );
    }

    return (
      <div className={`min-w-0 flex-1 space-y-1.5 ${className}`}>
        {label && <Label className="text-sm font-semibold text-white">{label}</Label>}
        <Select
          value={value}
          onValueChange={onChange}
          disabled={disabled}
        >
          <SelectTrigger className="h-8 w-full min-w-0 bg-slate-800 border-slate-600 text-xs text-white [&>span]:truncate">
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent className="max-w-[340px] min-w-[240px] max-h-60 overflow-y-auto bg-slate-900 border-slate-700 text-white">
            {options.map((opt) => (
                <SelectItem
                  key={opt.value}
                  value={opt.value}
                  disabled={Boolean(opt.disabled)}
                  className="pr-8 text-xs text-white focus:text-white data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
                >
                  {opt.label}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>
    );
  },
);
SelectRow.displayName = "SelectRow";

// Multi Select Row with Checkboxes
const MultiSelectRow = memo(
  ({
    label,
    values = [],
    onChange,
    options,
    placeholder,
    disabled = false,
    className = "",
  }) => {
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef(null);
    const panelRef = useRef(null);
    const [position, setPosition] = useState({ top: 0, left: 0, width: 0, placement: "bottom" });

    // Recompute panel position relative to the trigger so the dropdown is anchored
    // to the field even when the sidebar is scrolled/resized. Auto-flips above the
    // trigger when there isn't enough room below — the Cell ID dropdown is near
    // the bottom of the filter section, so flipping is required to stay visible.
    const updatePosition = useCallback(() => {
      const trigger = containerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const PANEL_MAX_HEIGHT = 240; // matches max-h-60 (15rem)
      const GAP = 4;
      const viewportHeight =
        typeof window !== "undefined" ? window.innerHeight : 0;
      const spaceBelow = viewportHeight - rect.bottom - GAP;
      const placeAbove = spaceBelow < PANEL_MAX_HEIGHT && rect.top > spaceBelow;

      setPosition({
        top: placeAbove ? rect.top - GAP : rect.bottom + GAP,
        left: rect.left,
        width: rect.width,
        placement: placeAbove ? "top" : "bottom",
      });
    }, []);

    useEffect(() => {
      if (!isOpen) return undefined;
      updatePosition();
      window.addEventListener("scroll", updatePosition, true);
      window.addEventListener("resize", updatePosition);
      return () => {
        window.removeEventListener("scroll", updatePosition, true);
        window.removeEventListener("resize", updatePosition);
      };
    }, [isOpen, updatePosition]);

    useEffect(() => {
      const handleClickOutside = (event) => {
        const triggerContains = containerRef.current?.contains(event.target);
        const panelContains = panelRef.current?.contains(event.target);
        if (!triggerContains && !panelContains) {
          setIsOpen(false);
        }
      };
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    
    useEffect(() => {
      const panel = panelRef.current;
      if (!isOpen || !panel) return undefined;
      const stopWheelPropagation = (e) => {
        e.stopPropagation();
      };
      const stopTouchMovePropagation = (e) => {
        e.stopPropagation();
      };
      panel.addEventListener("wheel", stopWheelPropagation, { passive: true });
      panel.addEventListener("touchmove", stopTouchMovePropagation, { passive: true });
      return () => {
        panel.removeEventListener("wheel", stopWheelPropagation);
        panel.removeEventListener("touchmove", stopTouchMovePropagation);
      };
    }, [isOpen]);

    const handleToggle = (optValue) => {
      if (optValue === "all") {
        onChange([]);
        return;
      }
      const newValues = values.includes(optValue)
        ? values.filter(v => v !== optValue)
        : [...values, optValue];
      onChange(newValues);
    };

    const selectedLabels = values.length === 0
        ? placeholder
        : options.filter(o => values.includes(o.value) && o.value !== "all").map(o => o.label).join(", ");

    return (
      <div className={`min-w-0 flex-1 space-y-1.5 ${className}`} ref={containerRef}>
        {label && <Label className="text-sm font-semibold text-white">{label}</Label>}
        <button
          type="button"
          onClick={() => !disabled && setIsOpen((prev) => !prev)}
          disabled={disabled}
          className="flex h-8 w-full items-center justify-between rounded-md bg-slate-800 border border-slate-600 px-3 text-xs text-white disabled:opacity-50"
        >
          <span className="truncate">{values.length === 0 ? placeholder : selectedLabels}</span>
          <ChevronDown className="h-4 w-4 opacity-50 shrink-0 ml-2" />
        </button>
        {isOpen && typeof document !== "undefined" && createPortal(
          <div
            ref={panelRef}
            style={{
              position: "fixed",
              top: `${position.top}px`,
              left: `${position.left}px`,
              width: `${position.width}px`,
              transform: position.placement === "top" ? "translateY(-100%)" : undefined,
              zIndex: 1000,
            }}
            className="max-h-60 overflow-y-auto rounded-md border border-slate-600 bg-slate-900 py-1 shadow-lg overscroll-contain"
          >
            {options.map((opt) => {
              const isSelected = opt.value === "all" ? values.length === 0 : values.includes(opt.value);
              return (
                <div
                  key={opt.value}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleToggle(opt.value);
                  }}
                  className="flex cursor-pointer items-center px-2 py-1.5 text-xs text-white hover:bg-slate-800"
                >
                  <Checkbox checked={isSelected} className="mr-2 pointer-events-none" />
                  <span className="truncate">{opt.label}</span>
                </div>
              );
            })}
          </div>,
          document.body,
        )}
      </div>
    );
  }
);
MultiSelectRow.displayName = "MultiSelectRow";

// Segmented Control
const SegmentedControl = memo(
  ({ value, onChange, options, disabled = false }) => (
    <div
      className={`flex rounded-md overflow-hidden border border-slate-600 ${disabled ? "opacity-50" : ""
        }`}
    >
      {options.map((option) => {
        const optionDisabled = disabled || Boolean(option.disabled);
        return (
          <button
            key={option.value}
            onClick={() => !optionDisabled && onChange(option.value)}
            disabled={optionDisabled}
            title={option.title}
            className={`flex-1 px-2 py-1.5 text-xs font-medium transition-all ${value === option.value
              ? "bg-blue-600 text-white"
              : "bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200"
              } ${optionDisabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  ),
);
SegmentedControl.displayName = "SegmentedControl";

// Threshold Input
const ThresholdInput = memo(
  ({ value, onChange, min, max, step, unit, disabled, showButtons = true }) => {
    const [inputValue, setInputValue] = useState(String(value));

    useEffect(() => {
      setInputValue(String(value));
    }, [value]);

    const handleChange = (delta) => {
      const newValue =
        delta > 0
          ? Math.min(max, parseFloat(value) + step)
          : Math.max(min, parseFloat(value) - step);
      onChange(newValue);
      setInputValue(String(newValue));
    };

    const handleInputChange = (e) => {
      const val = e.target.value;
      setInputValue(val);
      const numValue = parseFloat(val);
      if (!isNaN(numValue) && numValue >= min && numValue <= max) {
        onChange(numValue);
      }
    };

    const handleBlur = () => {
      const numValue = parseFloat(inputValue);
      if (isNaN(numValue)) {
        setInputValue(String(value));
      } else {
        const clamped = Math.max(min, Math.min(max, numValue));
        onChange(clamped);
        setInputValue(String(clamped));
      }
    };

    return (
      <div className="flex items-center gap-1">
        {showButtons && (
          <button
            type="button"
            onClick={() => handleChange(-1)}
            disabled={disabled || value <= min}
            className="w-6 h-6 flex items-center justify-center rounded bg-slate-700 hover:bg-slate-600 disabled:opacity-40 transition-colors text-white"
          >
            <Minus className="h-3 w-3" />
          </button>
        )}
        <Input
          type="text"
          value={inputValue}
          onChange={handleInputChange}
          onBlur={handleBlur}
          disabled={disabled}
          className={`bg-slate-800 border-slate-600 text-white h-6 text-center text-xs px-1 ${showButtons ? "w-14" : "w-20"}`}
        />
        {showButtons && (
          <button
            type="button"
            onClick={() => handleChange(1)}
            disabled={disabled || value >= max}
            className="w-6 h-6 flex items-center justify-center rounded bg-slate-700 hover:bg-slate-600 disabled:opacity-40 transition-colors text-white"
          >
            <Plus className="h-3 w-3" />
          </button>
        )}
        <span className="text-[10px] text-slate-400 w-8">{unit}</span>
      </div>
    );
  },
);
ThresholdInput.displayName = "ThresholdInput";

const GRID_ONLY_METRICS = Object.freeze([
  "best_operator",
  "best_technology",
  "best_pci",
]);

// Info Badge
const InfoBadge = memo(({ label, value, color = "blue" }) => {
  const colors = {
    blue: "text-blue-400",
    cyan: "text-cyan-400",
    teal: "text-teal-400",
    green: "text-green-400",
    orange: "text-orange-400",
    yellow: "text-yellow-400",
  };

  return (
    <div className="flex items-center justify-between text-xs py-1">
      <span className="text-slate-500">{label}</span>
      <span className={`font-medium ${colors[color]}`}>{value}</span>
    </div>
  );
});
InfoBadge.displayName = "InfoBadge";

// Main Component
const UnifiedMapSidebar = ({
  open,
  onOpenChange,
  pciThreshold,
  dominanceThreshold,
  setDominanceThreshold,
  setPciThreshold,
  showNumCells,
  setShowNumCells,
  showMetricLabels = false,
  setShowMetricLabels,
  enableDataToggle,
  setEnableDataToggle,
  dataToggle,
  setDataToggle,
  predictionLoading = false,
  predictionDataUnavailable = false,
  enableSiteToggle,
  setEnableSiteToggle,
  setTechHandover,
  bandHandover,
  setBandHandover,
  bandTransitions,
  pciHandover,
  setPciHandover,
  pciTransitions,
  siteToggle,
  setSiteToggle,
  siteRowCount = 0,
  sitePredictionVersion = "original",
  setSitePredictionVersion,
  sitePredictionScenarioId = null,
  setSitePredictionScenarioId,
  sitePredictionScenarioOptions = [],
  onDeleteSitePredictionScenario,
  onOptimizationScenarioChange,
  modeMethod,
  setModeMethod,
  siteLabelField = "none",
  setSiteLabelField,
  showSiteMarkers = true,
  setShowSiteMarkers,
  showSiteSectors = true,
  setShowSiteSectors,
  projectId,
  l3Enabled = true,
  sessionIds,
  metric,
  setMetric,
  coverageHoleFilters,
  setCoverageHoleFilters,
  includePredictionInCoverageHoles = false,
  setIncludePredictionInCoverageHoles,
  dataFilters,
  setDataFilters,
  siteFilters,
  setSiteFilters,
  siteFilterOptions = {},
  availableFilterOptions,
  siteOperatorOptions = [],
  colorBy,
  setColorBy,
  ui,
  onUIChange,
  techHandover,
  pciRange = { min: 0, max: 100 },
  supportsSessionFilters = true,
  technologyTransitions,
  showPolygons,
  setShowPolygons,
  showClutterTiles = false,
  setShowClutterTiles,
  clutterSetupLocked = false,
  buildingsSetupLocked = false,
  clutterSetupIncomplete = "",
  clutterTilesAvailable = false,
  clutterTileCount = 0,
  clutterTileLoading = false,
  clutterTileError = null,
  clutterTilesHaveMore = false,
  sourceGeometryLayers = {},
  setSourceGeometryLayers,
  sourceGeometryCount = 0,
  sourceGeometryLoading = false,
  sourceGeometryError = null,
  sourceGeometryHasMore = false,
  polygonSource,
  setPolygonSource,
  buildingBorderEnabled = false,
  setBuildingBorderEnabled,
  projectPolygonEditEnabled = false,
  setProjectPolygonEditEnabled,
  canSaveDrawnPolygonToProject = false,
  newProjectPolygonName = "",
  setNewProjectPolygonName,
  isSavingProjectPolygon = false,
  onSaveDrawnPolygonToProject,
  editedProjectPolygonCount = 0,
  isSavingEditedProjectPolygons = false,
  onSaveEditedProjectPolygons,
  onDiscardEditedProjectPolygons,
  ltePredictionUseBuildings = true,
  setLtePredictionUseBuildings,
  onlyInsidePolygons,
  polygonCount,
  filterPolygons = [],
  loading,
  reloadData,
  isZoomLocked = false,
  setIsZoomLocked,
  currentZoom = 13,
  onResetZoom,
  showNeighbors,
  setShowNeighbors,
  showSubSession,
  setShowSubSession,
  subSessionTypeFilter = "all",
  setSubSessionTypeFilter,
  showSessionNeighbors,
  setShowSessionNeighbors,
  showInsights = false,
  setShowInsights,
  showHotspots = false,
  setShowHotspots,
  hotspotsLoading = false,
  hotspotsError = "",
  hotspotCount = 0,
  insightsLoading = false,
  secondaryMetricAvailability = {},
  neighborLogsAvailable = false,
  sessionNeighborLoading = false,
  gridCellStats = { total: 0, populated: 0 },
  subSessionMarkerCount = 0,
  subSessionLoading = false,
  subSessionError = null,
  neighborStats,
  areaEnabled,
  setAreaEnabled,
  areaZoneCount = 0,
  areaZoneLoading = false,
  areaZoneError = null,
  enableGrid,
  setEnableGrid,
  gridSizeMeters,
  logSizeMeters = null,
  setGridSizeMeters,
  onSaveLogGridSize,
  logGridSaving = false,
  gridAggregationSummary = null,
  canEnableGridView = false,
  lteGridAvailable = false,
  lteGridSizeMeters,
  setLteGridSizeMeters,
  lteGridAggregationMethod,
  setLteGridAggregationMethod,
  loadedSectorGridOptions = [],
  sectorGridSettings = {},
  onSectorGridSettingChange = null,
  storedGridVersion = "original",
  setStoredGridVersion,
  storedGridTechnology = "ALL",
  setStoredGridTechnology,
  storedGridScenarioId = null,
  setStoredGridScenarioId,
  storedGridScenarioOptions = [],
  storedGridMetricMode = "max",
  setStoredGridMetricMode,
  deltaGridScope = "selected",
  setDeltaGridScope,
  deltaGridApiState = {},
  onDeltaGridComputeStore,
  onDeltaGridFetchStored,
  onDeleteStoredGridScenario,
  onRenameStoredGridScenario,
  mlGridEnabled,
  setMlGridEnabled,
  mlGridSize,
  setMlGridSize,
  mlGridAggregation,
  setMlGridAggregation,
  coverageViolationThreshold,
  setCoverageViolationThreshold,
  onAddSiteClick,
  onSessionIdsChange,
  getCachedNetworkLogsForPrediction,
}) => {
  const { user, refreshUser } = useAuth();
  // L3DEBUG-START
  const l3DebugRenderCountRef = useRef(0);
  const logL3ParentEffect = (effectName, values, nextValue) => {
    if (DEBUG_L3) {
      console.debug("[L3DEBUG]", effectName, { values, nextValue });
    }
  };
  // L3DEBUG-END
  const canLoadClutterTiles = Number.isSafeInteger(Number(projectId)) && Number(projectId) > 0;
  const lteCountryCode = useMemo(
    () =>
      normalizeLteCountryCode(
        user?.country_code ??
        user?.countryCode ??
        user?.country ??
        user?.source_db ??
        user?.sourceDb,
      ),
    [user],
  );
  const lteRegion = useMemo(
    () => getLteRegionFromCountryCode(lteCountryCode),
    [lteCountryCode],
  );
  const [storedGridScenarioMenuOpen, setStoredGridScenarioMenuOpen] = useState(false);
  // Inline rename in the scenario menu (window.prompt does not exist in Electron).
  const [renamingScenarioId, setRenamingScenarioId] = useState(null);
  const [renamingScenarioName, setRenamingScenarioName] = useState("");
  const unifiedScenarioTriggerRef = useRef(null);
  const [unifiedScenarioMenuPosition, setUnifiedScenarioMenuPosition] = useState({
    top: 0,
    left: 0,
    width: 0,
  });
  const [showCurrentViewInfo, setShowCurrentViewInfo] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(340);
  const [activeSidebarTab, setActiveSidebarTab] = useState("filter");
  const [isEditingSessions, setIsEditingSessions] = useState(false);
  const [sessionInputValue, setSessionInputValue] = useState("");
  const [isSavingSessions, setIsSavingSessions] = useState(false);
  const [sessionSaveError, setSessionSaveError] = useState("");
  
  // Accumulate all filter options seen across the session so they don't disappear on single selection
  const [accumulatedFilterOptions, setAccumulatedFilterOptions] = useState({
    providers: [],
    bands: [],
    technologies: [],
    cellIds: [],
    nodeIds: [],
    apps: [],
    macDetailFields: []
  });

  useEffect(() => {
    const current = availableFilterOptions || {};
    const next = {
      providers: current.providers || [],
      bands: current.bands || [],
      technologies: current.technologies || [],
      cellIds: current.cellIds || [],
      nodeIds: current.nodeIds || [],
      apps: current.apps || [],
      macDetailFields: canonicalNetworkLogFields(current.macDetailFields),
    };
    setAccumulatedFilterOptions((prev) => {
      const keys = Object.keys(next);
      const unchanged = keys.every((key) => {
        const a = prev[key] || [];
        const b = next[key];
        return a.length === b.length && a.every((value, index) => value === b[index]);
      });
      return unchanged ? prev : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, sessionIds]);

  useEffect(() => {
    if (!availableFilterOptions) return;

    setAccumulatedFilterOptions(prev => {
      let hasChanges = false;
      const next = { ...prev };

      const keys = ['providers', 'bands', 'technologies', 'cellIds', 'nodeIds', 'apps', 'macDetailFields'];
      keys.forEach(key => {
        const incoming = availableFilterOptions[key];
        if (Array.isArray(incoming) && incoming.length > 0) {
          const currentSet = new Set(key === 'macDetailFields'
            ? canonicalNetworkLogFields(prev[key]) : prev[key]);
          
          incoming.forEach(item => {
            if (item !== null && item !== undefined && item !== "") {
              currentSet.add(key === 'macDetailFields' ? canonicalNetworkLogField(item) : item);
            }
          });
          
          if (currentSet.size !== prev[key].length || prev[key].some(item => !currentSet.has(item))) {
            next[key] = Array.from(currentSet).sort((a, b) => {
              if (typeof a === 'string' && typeof b === 'string') {
                return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
              }
              return a > b ? 1 : -1;
            });
            hasChanges = true;
          }
        }
      });
      
      return hasChanges ? next : prev;
    });
  }, [availableFilterOptions]);



  const appliedLogGridSize = Number(logSizeMeters) || 25;
  const [logGridDraft, setLogGridDraft] = useState(appliedLogGridSize);
  useEffect(() => {
    setLogGridDraft(Number(logSizeMeters) || 25);
  }, [logSizeMeters]);
  const logGridDirty = Math.round(Number(logGridDraft) || 0) !== Math.round(appliedLogGridSize);
  const normalizedLteGridAggregationMethod =
    lteGridAggregationMethod === "avg" ? "mean" : lteGridAggregationMethod || "max";
  const hasValidProjectId = useMemo(() => {
    const numericProjectId = Number(projectId);
    return Number.isFinite(numericProjectId) && numericProjectId > 0;
  }, [projectId]);
  useEffect(() => {
    if (!isEditingSessions) {
      setSessionInputValue(Array.isArray(sessionIds) ? sessionIds.join(", ") : "");
    }
  }, [isEditingSessions, sessionIds]);

  useEffect(() => {
    if (!open) return;
    setSidebarWidth((prev) => {
      if (!Number.isFinite(prev)) return 340;
      return Math.min(Math.max(prev, 280), 620);
    });
  }, [open]);

  useEffect(() => {
    refreshUser?.();
  }, [refreshUser]);
  const canRunPrediction = useMemo(
    () => hasFeatureAccess(user, FEATURE_KEYS.RUN_PREDICTION, false),
    [user],
  );
  const canUseGridApi = useMemo(
    () => hasFeatureAccess(user, FEATURE_KEYS.GRID_FETCH, false),
    [user],
  );

  const sidebarShellStyle = useMemo(
    () => ({
      width: open ? sidebarWidth : 0,
    }),
    [open, sidebarWidth],
  );

  const sidebarPanelStyle = useMemo(
    () => ({
      position: "relative",
    }),
    [],
  );

  const isSecondaryOnlyMode = useMemo(
    () => !enableDataToggle && Boolean(showSessionNeighbors),
    [enableDataToggle, showSessionNeighbors],
  );

  const metricTechnology = useMemo(() => {
    const technologies = dataFilters?.technologies?.length
      ? dataFilters.technologies
      : availableFilterOptions?.technologies || [];
    const labels = getMetricLabelsForLocations(technologies.map((technology) => ({ technology })));
    return labels.rsrp === "RxLev" ? "2G" : "";
  }, [dataFilters?.technologies, availableFilterOptions?.technologies]);

  const isWifiMetricMode = useMemo(() => {
    const selectedTechnologies = dataFilters?.technologies?.length
      ? dataFilters.technologies
      : availableFilterOptions?.technologies || [];
    const selectedWifi = selectedTechnologies.some((technology) => /wi[\s-]?fi|wlan/i.test(String(technology)));
    const selectedCellular = selectedTechnologies.some((technology) => !/wi[\s-]?fi|wlan/i.test(String(technology)));
    return availableFilterOptions?.networkMode === "wifi" || (selectedWifi && !selectedCellular);
  }, [availableFilterOptions?.networkMode, availableFilterOptions?.technologies, dataFilters?.technologies]);

  // Metric options
  const metricOptions = useMemo(
    () => {
      const allOptions = isWifiMetricMode
        ? (() => {
            const availableWifiKeys = new Set([
              "rsrp",
              "dl_thpt",
              "ul_thpt",
              "wifi_frequency",
              "wifi_channel",
              ...(availableFilterOptions?.wifiMetricKeys || []),
            ]);
            return WIFI_UNIFIED_MAP_METRIC_OPTIONS.filter((option) => availableWifiKeys.has(option.value));
          })()
        : UNIFIED_MAP_METRIC_OPTIONS;
      const baseOptions = getTechnologyMetricOptions(isWifiMetricMode || !enableGrid
        ? allOptions
        : allOptions.filter((option) => GRID_VIEW_ALLOWED_METRICS.includes(option.value)), metricTechnology);

      if (isWifiMetricMode || !isSecondaryOnlyMode) return baseOptions;

      const secondaryOnlyMetrics = new Set(["rsrp", "rsrq", "sinr", "ci_db", "pci"]);
      return baseOptions
        .filter((option) => secondaryOnlyMetrics.has(option.value))
        .map((option) => ({
          ...option,
          disabled: !Boolean(secondaryMetricAvailability?.[option.value]),
        }));
    },
    [availableFilterOptions?.wifiMetricKeys, enableGrid, isSecondaryOnlyMode, isWifiMetricMode, secondaryMetricAvailability, metricTechnology],
  );

  useEffect(() => {
    if (!isWifiMetricMode || colorBy === "mac_detail") return;
    if (metricOptions.some((option) => option.value === metric)) return;
    setMetric?.("rsrp");
  }, [colorBy, isWifiMetricMode, metric, metricOptions, setMetric]);

  const macDetailMetricOptions = useMemo(
    () => canonicalNetworkLogFields(accumulatedFilterOptions.macDetailFields)
      .filter((field) => typeof field === "string" && field.trim())
      .map((field) => field.trim())
      .filter((field) => field.toLowerCase().replace(/[\s_-]+/g, "") !== "unsentdata")
      .filter((field) => !/^object(?:\s+object)*$/i.test(field.replace(/[\[\],]/g, " ").trim()))
      .map((field) => ({ value: field, label: field })),
    [accumulatedFilterOptions.macDetailFields],
  );

  // L3DEBUG-START
  if (DEBUG_L3) {
    l3DebugRenderCountRef.current += 1;
    console.debug("[L3DEBUG] Sidebar render", {
      render: l3DebugRenderCountRef.current,
      colorBy,
      metric,
      showSessionNeighbors,
      isSecondaryOnlyMode,
      macDetailMetricOptionsLength: macDetailMetricOptions.length,
      metricOptionsLength: metricOptions.length,
    });
  }
  // L3DEBUG-END

  useEffect(() => {
    if (!l3Enabled && colorBy === "mac_detail") {
      setColorBy?.(null);
    }
  }, [colorBy, l3Enabled, setColorBy]);

  useEffect(() => {
    if (colorBy === "mac_detail" && macDetailMetricOptions.length === 0) {
      // L3DEBUG-START
      logL3ParentEffect("reset empty L3 color mode", {
        colorBy,
        metric,
        macDetailMetricOptionsLength: macDetailMetricOptions.length,
      }, null);
      // L3DEBUG-END
      setColorBy?.(null);
    }
  }, [colorBy, macDetailMetricOptions, metric, setColorBy]);

  useEffect(() => {
    if (
      colorBy !== "mac_detail" ||
      macDetailMetricOptions.length === 0 ||
      macDetailMetricOptions.some((option) => option.value === String(metric ?? ""))
    ) {
      return;
    }

    const canonicalMetric = canonicalNetworkLogField(metric);
    setMetric?.(macDetailMetricOptions.some(option => option.value === canonicalMetric)
      ? canonicalMetric : macDetailMetricOptions[0].value);
  }, [colorBy, macDetailMetricOptions, metric, setMetric]);

  const colorOptions = useMemo(
    () => {
      if (enableGrid) {
        return [
          { value: "metric", label: "By Metric Value" },
          { value: "provider", label: "Best Operator" },
          { value: "band", label: "Best Band" },
          { value: "technology", label: "Best Technology" },
          { value: "earfcn", label: metricTechnology === "2G" ? "Best BCCH" : "Best EARFCN" },
          { value: "cell_id", label: "Best Cell ID" },
          { value: "nodebid", label: "Best NodeB ID" },
          { value: "pci", label: "Best Server" },
          { value: "mac_detail", label: "L3 Detail", disabled: !l3Enabled },
        ];
      }
      return [
        { value: "metric", label: "By Metric Value" },
        { value: "provider", label: "By Provider" },
        { value: "band", label: "By Band" },
        { value: "technology", label: "By Technology" },
        { value: "earfcn", label: metricTechnology === "2G" ? "By BCCH" : "By EARFCN" },
        { value: "cell_id", label: "By Cell ID" },
        { value: "nodebid", label: "By NodeB ID" },
        { value: "mac_detail", label: "L3 detail", disabled: !l3Enabled },
      ];
    },
    [enableGrid, l3Enabled, metricTechnology],
  );

  const handleColorByChange = useCallback(
    (value) => {
      const nextColorBy = value === "metric" ? null : value;
      const currentL3Fields = accumulatedFilterOptions.macDetailFields;

      if (nextColorBy === "mac_detail" && !l3Enabled) return;

      if (
        nextColorBy === "mac_detail" &&
          (!Array.isArray(currentL3Fields) || currentL3Fields.length === 0)
      ) {
        toast.info("No L3 messages are available for the selected data.");
        return;
      }

      if (nextColorBy === "mac_detail") {
        const exactCurrentMetric = canonicalNetworkLogField(metric);
        if (!currentL3Fields.includes(exactCurrentMetric)) {
          const nextMetric = currentL3Fields[0];
          logL3ParentEffect("select L3 metric with color mode", {
            colorBy,
            metric,
            currentL3Fields,
          }, nextMetric);
          setMetric?.(nextMetric);
        } else if (exactCurrentMetric !== metric) {
          setMetric?.(exactCurrentMetric);
        }
      }
      setColorBy?.(nextColorBy);
    },
    [accumulatedFilterOptions.macDetailFields, colorBy, l3Enabled, metric, setColorBy, setMetric],
  );

  // Filter handlers
  const updateDataFilter = useCallback(
    (filterType, valueOrValues) => {
      setDataFilters?.((prev) => {
        if (Array.isArray(valueOrValues)) {
          return { ...prev, [filterType]: valueOrValues };
        }
        return {
          ...prev,
          [filterType]: valueOrValues === "all" ? [] : [valueOrValues],
        };
      });
    },
    [setDataFilters],
  );

  const clearAllDataFilters = useCallback(() => {
    setStoredGridTechnology?.("ALL");
    setDataFilters?.((prev) => ({
      ...prev,
      providers: [],
      bands: [],
      technologies: [],
      cellIds: [],
      nodeIds: [],
      indoorOutdoor: [],
      excludedMetricValue: "",
    }));
    setPciThreshold(0);
  }, [setDataFilters, setPciThreshold, setStoredGridTechnology]);

  const toggleAppFilter = useCallback(
    (appName, checked) => {
      setDataFilters?.((prev) => {
        const current = Array.isArray(prev?.apps) ? prev.apps : [];
        const exists = current.includes(appName);
        const nextApps = checked
          ? exists
            ? current
            : [...current, appName]
          : current.filter((app) => app !== appName);
        return {
          ...prev,
          apps: nextApps,
        };
      });
    },
    [setDataFilters],
  );

  const handleSiteToggleChange = useCallback(
    (checked) => {
      if (!hasValidProjectId) {
        setEnableSiteToggle?.(false);
        toast.info("Site options are available only when a project is open.");
        return;
      }
      setEnableSiteToggle?.(checked);
      if (!checked) return;
      if (!showSiteMarkers && !showSiteSectors) {
        setShowSiteMarkers?.(true);
        setShowSiteSectors?.(true);
      }

      const count = Number(siteRowCount) || 0;
      if (count > 0) {
        toast.info(`${count} site${count === 1 ? "" : "s"} loaded`);
      } else {
        toast.info("Fetching site data...");
      }
    },
    [
      hasValidProjectId,
      setEnableSiteToggle,
      setShowSiteMarkers,
      setShowSiteSectors,
      showSiteMarkers,
      showSiteSectors,
      siteRowCount,
    ],
  );

  useEffect(() => {
    if (!hasValidProjectId && enableSiteToggle) {
      // L3DEBUG-START
      logL3ParentEffect("disable site toggle without project", {
        hasValidProjectId,
        enableSiteToggle,
      }, false);
      // L3DEBUG-END
      setEnableSiteToggle?.(false);
    }
  }, [enableSiteToggle, hasValidProjectId, setEnableSiteToggle]);

  const handleFetchSiteLayerData = useCallback(async () => {
    const isCellMode = String(siteToggle || "").trim().toLowerCase() === "cell";
    const layerLabel = isCellMode ? "sector triangles" : "sites";
    try {
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new Event(isCellMode ? "map:selectAllSectors" : "map:selectAllSites"),
        );
      }
      toast.info(`Fetching ${layerLabel} data...`);
    } catch (error) {
      const message = error?.message || `Failed to fetch ${layerLabel} data.`;
      toast.error(message);
    }
  }, [siteToggle]);

  const activeDataFiltersCount = useMemo(() => {
    if (!dataFilters) return 0;
    return (
      (dataFilters.providers?.length > 0 ? 1 : 0) +
      (dataFilters.bands?.length > 0 ? 1 : 0) +
      (dataFilters.technologies?.length > 0 ? 1 : 0) +
      (dataFilters.cellIds?.length > 0 ? 1 : 0) +
      (dataFilters.nodeIds?.length > 0 ? 1 : 0) +
      (dataFilters.indoorOutdoor?.length > 0 ? 1 : 0) +
      (String(dataFilters.excludedMetricValue ?? "").trim() ? 1 : 0)
    );
  }, [dataFilters]);

  const activeSiteFiltersCount = useMemo(() => {
    if (!siteFilters) return 0;
    return (
      (siteFilters.technologies?.length > 0 ? 1 : 0) +
      (siteFilters.operators?.length > 0 ? 1 : 0) +
      (siteFilters.bands?.length > 0 ? 1 : 0) +
      (siteFilters.pcis?.length > 0 ? 1 : 0)
    );
  }, [siteFilters]);

  const updateSiteFilter = useCallback(
    (key, values) => {
      setSiteFilters?.((prev) => ({
        ...(prev || {}),
        [key]: Array.isArray(values)
          ? values.filter((value) => String(value || "").trim().toLowerCase() !== "all")
          : [],
      }));
    },
    [setSiteFilters],
  );

  const clearAllSiteFilters = useCallback(() => {
    setStoredGridTechnology?.("ALL");
    setSiteFilters?.({
      technologies: [],
      operators: [],
      bands: [],
      pcis: [],
    });
  }, [setSiteFilters, setStoredGridTechnology]);

  const activeAppFiltersCount = useMemo(
    () => (Array.isArray(dataFilters?.apps) ? dataFilters.apps.length : 0),
    [dataFilters?.apps],
  );

  const updateCoverageFilter = useCallback(
    (metric, field, value) => {
      setCoverageHoleFilters?.((prev) => ({
        ...prev,
        [metric]: { ...prev[metric], [field]: value },
      }));
    },
    [setCoverageHoleFilters],
  );

  const activeCoverageFiltersCount = useMemo(() => {
    if (!coverageHoleFilters) return 0;
    return Object.values(coverageHoleFilters).filter((f) => f.enabled).length;
  }, [coverageHoleFilters]);

  const normalizedPciRange = useMemo(() => {
    const rawMin = Number(pciRange?.min);
    const rawMax = Number(pciRange?.max);
    const min = Number.isFinite(rawMin) ? rawMin : 0;
    const max = Number.isFinite(rawMax) ? rawMax : 100;
    if (max <= min) return { min: 0, max: 100 };
    return { min, max };
  }, [pciRange]);

  const clampedPciThreshold = useMemo(() => {
    const numericThreshold = Number(pciThreshold);
    const safeThreshold = Number.isFinite(numericThreshold)
      ? numericThreshold
      : normalizedPciRange.min;
    return Math.min(
      normalizedPciRange.max,
      Math.max(normalizedPciRange.min, safeThreshold),
    );
  }, [pciThreshold, normalizedPciRange]);

  useEffect(() => {
    if (!supportsSessionFilters) return;
    const current = Number(pciThreshold);
    const next = Number(clampedPciThreshold);
    if (!Number.isFinite(next)) return;
    if (!Number.isFinite(current) || Math.abs(next - current) > 0.0001) {
      // L3DEBUG-START
      logL3ParentEffect("clamp PCI threshold", {
        pciThreshold,
        clampedPciThreshold,
        supportsSessionFilters,
      }, next);
      // L3DEBUG-END
      setPciThreshold(next);
    }
  }, [
    clampedPciThreshold,
    pciThreshold,
    setPciThreshold,
    supportsSessionFilters,
  ]);

  const areaZoneAvailabilityToastPendingRef = useRef(false);

  useEffect(() => {
    if (!areaEnabled) {
      areaZoneAvailabilityToastPendingRef.current = false;
      return undefined;
    }

    if (!areaZoneAvailabilityToastPendingRef.current || areaZoneLoading) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      if (!areaZoneAvailabilityToastPendingRef.current) return;
      areaZoneAvailabilityToastPendingRef.current = false;

      if (areaZoneError) {
        toast.error("Could not check area zone availability.");
        return;
      }

      const count = Number(areaZoneCount) || 0;
      if (count > 0) {
        toast.success(`${count} area zone${count === 1 ? "" : "s"} available.`);
      } else {
        toast.info("No area zones available for this project.");
      }
    }, 250);

    return () => window.clearTimeout(timer);
  }, [areaEnabled, areaZoneCount, areaZoneError, areaZoneLoading]);

  const subSessionAvailabilityToastPendingRef = useRef(false);

  useEffect(() => {
    if (!showSubSession) {
      subSessionAvailabilityToastPendingRef.current = false;
      return undefined;
    }

    if (!subSessionAvailabilityToastPendingRef.current || subSessionLoading) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      if (!subSessionAvailabilityToastPendingRef.current) return;
      subSessionAvailabilityToastPendingRef.current = false;

      if (subSessionError) {
        toast.error("Could not check sub-session availability.");
        return;
      }

      const count = Number(subSessionMarkerCount) || 0;
      if (count > 0) {
        toast.success(`${count} sub-session marker${count === 1 ? "" : "s"} available.`);
      } else {
        toast.info("No sub sessions available for the selected sessions.");
      }
    }, 250);

    return () => window.clearTimeout(timer);
  }, [
    showSubSession,
    subSessionError,
    subSessionLoading,
    subSessionMarkerCount,
  ]);
  

  const shouldShowMetricSelector = useMemo(
    () =>
      enableDataToggle ||
      (enableSiteToggle && siteToggle === "sites-prediction") ||
      Boolean(deltaGridApiState?.gridVisible) ||
      showPolygons ||
      onlyInsidePolygons,
    [
      enableDataToggle,
      enableSiteToggle,
      siteToggle,
      deltaGridApiState?.gridVisible,
      showPolygons,
      onlyInsidePolygons,
    ],
  );

  useEffect(() => {
    if (dataToggle !== "sample") {
      // L3DEBUG-START
      logL3ParentEffect("force sample data mode", { dataToggle }, "sample");
      // L3DEBUG-END
      setDataToggle?.("sample");
    }
  }, [dataToggle, setDataToggle]);

  useEffect(() => {
    const normalizedMetric = String(metric || "").trim().toLowerCase();
    if (normalizedMetric === "dominance") {
      if (dominanceThreshold === null) {
        // L3DEBUG-START
        logL3ParentEffect("enable dominance threshold", {
          metric,
          dominanceThreshold,
        }, 6);
        // L3DEBUG-END
        setDominanceThreshold?.(6);
      }
      if (coverageViolationThreshold !== null) {
        // L3DEBUG-START
        logL3ParentEffect("clear coverage threshold for dominance", {
          metric,
          coverageViolationThreshold,
        }, null);
        // L3DEBUG-END
        setCoverageViolationThreshold?.(null);
      }
      return;
    }

    if (normalizedMetric === "coverage_violation") {
      if (coverageViolationThreshold === null) {
        // L3DEBUG-START
        logL3ParentEffect("enable coverage violation threshold", {
          metric,
          coverageViolationThreshold,
        }, -10);
        // L3DEBUG-END
        setCoverageViolationThreshold?.(-10);
      }
      if (dominanceThreshold !== null) {
        // L3DEBUG-START
        logL3ParentEffect("clear dominance threshold for coverage violation", {
          metric,
          dominanceThreshold,
        }, null);
        // L3DEBUG-END
        setDominanceThreshold?.(null);
      }
      return;
    }

    if (dominanceThreshold !== null) {
      // L3DEBUG-START
      logL3ParentEffect("clear dominance threshold", {
        metric,
        dominanceThreshold,
      }, null);
      // L3DEBUG-END
      setDominanceThreshold?.(null);
    }
    if (coverageViolationThreshold !== null) {
      // L3DEBUG-START
      logL3ParentEffect("clear coverage threshold", {
        metric,
        coverageViolationThreshold,
      }, null);
      // L3DEBUG-END
      setCoverageViolationThreshold?.(null);
    }
  }, [
    metric,
    dominanceThreshold,
    coverageViolationThreshold,
    setDominanceThreshold,
    setCoverageViolationThreshold,
  ]);

  const isDeltaCellMode = useMemo(
    () =>
      String(siteToggle || "").toLowerCase() === "cell" &&
      String(sitePredictionVersion || "").trim().toLowerCase() === "delta",
    [siteToggle, sitePredictionVersion],
  );
  const isCellMode = useMemo(
    () => String(siteToggle || "").toLowerCase() === "cell",
    [siteToggle],
  );
  const isBaselineCellMode = useMemo(
    () =>
      String(siteToggle || "").toLowerCase() === "cell" &&
      String(sitePredictionVersion || "").trim().toLowerCase() === "original",
    [siteToggle, sitePredictionVersion],
  );
  const isOptimizedCellMode = useMemo(
    () =>
      String(siteToggle || "").toLowerCase() === "cell" &&
      String(sitePredictionVersion || "").trim().toLowerCase() === "updated",
    [siteToggle, sitePredictionVersion],
  );
  const [isRunningLtePrediction, setIsRunningLtePrediction] = useState(false);
  const [ltePredictionRadiusMeters, setLtePredictionRadiusMeters] = useState(500);
  const [ltePredictionScope, setLtePredictionScope] = useState("radius");
  // H Cell scope: the radius is DERIVED, so the operator's lever is the service
  // edge it is derived from, not the radius. Each cell's radius is solved from
  // its own link budget down to this RSRP level, so lowering it grows every
  // cell (about 1.37x per 5 dB) and raising it shrinks them. Backend default is
  // -110 dBm; it validates -160..-40.
  const [ltePredictionCellEdgeDbm, setLtePredictionCellEdgeDbm] = useState(-110);
  const [ltePredictionOperator, setLtePredictionOperator] = useState("auto");
  const ltePredictionPollingRef = useRef(null);
  const ltePredictionToastIdRef = useRef(null);
  const ltePredictionJobIdRef = useRef(null);
  const [isRunningLteTiltRecommendation, setIsRunningLteTiltRecommendation] = useState(false);
  // Tilt recommendation scenario saved by the last run in this session; when
  // unknown the backend uses the project's latest saved recommendation.
  const [lastTiltRecommendationScenarioId, setLastTiltRecommendationScenarioId] = useState(null);
  const [lteTiltRecommendationOperator, setLteTiltRecommendationOperator] = useState(LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.operator);
  const [lteTiltRecommendationRsrp, setLteTiltRecommendationRsrp] = useState(-90);
  const [lteTiltRecommendationRsrq, setLteTiltRecommendationRsrq] = useState(-14);
  const [lteTiltRecommendationSinr, setLteTiltRecommendationSinr] = useState(0);
  const [lteTiltRecommendationRsrpWeight, setLteTiltRecommendationRsrpWeight] = useState(60);
  const [lteTiltRecommendationRsrqWeight, setLteTiltRecommendationRsrqWeight] = useState(40);
  const [lteTiltRecommendationSinrWeight, setLteTiltRecommendationSinrWeight] = useState(0);
  const [lteTiltRecommendationRadiusMeters, setLteTiltRecommendationRadiusMeters] = useState(LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.radiusMeters);
  const [lteTiltRecommendationGridResolutionMeters, setLteTiltRecommendationGridResolutionMeters] = useState(LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.gridResolutionMeters);
  const [lteTiltRecommendationEtltCandidateMaxDeltaDeg, setLteTiltRecommendationEtltCandidateMaxDeltaDeg] = useState(
    LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.etiltCandidateMaxDeltaDeg,
  );
  const [lteTiltRecommendationAzimuthFallbackMaxDeltaDeg, setLteTiltRecommendationAzimuthFallbackMaxDeltaDeg] = useState(
    LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.azimuthFallbackMaxDeltaDeg,
  );
  const [lteTiltRecommendationAzimuthFallbackStepDeg, setLteTiltRecommendationAzimuthFallbackStepDeg] = useState(
    LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.azimuthFallbackStepDeg,
  );
  const [lteTiltRecommendationFile, setLteTiltRecommendationFile] = useState(null);
  const lteTiltFileInputRef = useRef(null);
  const lteTiltRecommendationPollingRef = useRef(null);
  const lteTiltRecommendationToastIdRef = useRef(null);
  const lteTiltRecommendationJobIdRef = useRef(null);
  const [isRunningPciOptimization, setIsRunningPciOptimization] = useState(false);
  const [pciOptimizationProjectId, setPciOptimizationProjectId] = useState(
    projectId ? String(projectId) : "",
  );
  const [pciOptimizationRegion, setPciOptimizationRegion] = useState(
    PCI_OPTIMIZATION_DEFAULTS.region,
  );
  const [pciOptimizationOperator, setPciOptimizationOperator] = useState(
    PCI_OPTIMIZATION_DEFAULTS.operator,
  );
  const [pciOptimizationPrimaryOnly, setPciOptimizationPrimaryOnly] = useState(
    PCI_OPTIMIZATION_DEFAULTS.primaryOnly,
  );
  const [pciOptimizationFilterSitesToPolygon, setPciOptimizationFilterSitesToPolygon] = useState(
    PCI_OPTIMIZATION_DEFAULTS.filterSitesToPolygon,
  );
  const [pciOptimizationFilterLogsToPolygon, setPciOptimizationFilterLogsToPolygon] = useState(
    PCI_OPTIMIZATION_DEFAULTS.filterLogsToPolygon,
  );
  const [pciOptimizationNeighborDistanceMeters, setPciOptimizationNeighborDistanceMeters] = useState(
    PCI_OPTIMIZATION_DEFAULTS.neighborDistanceMeters,
  );
  const [pciOptimizationCollisionRule, setPciOptimizationCollisionRule] = useState(
    PCI_OPTIMIZATION_DEFAULTS.collision,
  );
  const [pciOptimizationConfusionRule, setPciOptimizationConfusionRule] = useState(
    PCI_OPTIMIZATION_DEFAULTS.confusion,
  );
  const [pciOptimizationModRules, setPciOptimizationModRules] = useState(
    PCI_OPTIMIZATION_DEFAULTS.modRules,
  );
  const [pciOptimizationGroupedRule, setPciOptimizationGroupedRule] = useState(
    PCI_OPTIMIZATION_DEFAULTS.grouped,
  );
  const [pciOptimizationCoCentricRule, setPciOptimizationCoCentricRule] = useState(
    PCI_OPTIMIZATION_DEFAULTS.coCentric,
  );
  const [pciOptimizationRunOptimizer, setPciOptimizationRunOptimizer] = useState(
    PCI_OPTIMIZATION_DEFAULTS.runOptimizer,
  );
  const [pciOptimizationSiteIds, setPciOptimizationSiteIds] = useState(
    PCI_OPTIMIZATION_DEFAULTS.siteIds,
  );
  const [pciOptimizationMaxSites, setPciOptimizationMaxSites] = useState(
    PCI_OPTIMIZATION_DEFAULTS.maxSites,
  );
  const [pciOptimizationResult, setPciOptimizationResult] = useState(null);
  const [pciOptimizationLastStatus, setPciOptimizationLastStatus] = useState("");
  const pciOptimizationPollingRef = useRef(null);
  const pciOptimizationToastIdRef = useRef(null);
  const pciOptimizationJobIdRef = useRef(null);
  const [isRunningLteOptimisedPrediction, setIsRunningLteOptimisedPrediction] = useState(false);
  // No scope state for the optimised route: its `radius` is a single disc
  // around the mean site position, not a per-cell radius, so there is no
  // second scope to choose. Per-cell footprints come from the baseline run.
  const [lteOptimisedSelectedOperators, setLteOptimisedSelectedOperators] = useState([]);
  const lteOptimisedPredictionPollingRef = useRef(null);
  const lteOptimisedPredictionToastIdRef = useRef(null);
  const lteOptimisedPredictionJobIdRef = useRef(null);

  const deltaGridButtonsDisabled = useMemo(() => {
    const numericProjectId = Number(projectId);
    return (
      !canUseGridApi ||
      !Number.isFinite(numericProjectId) ||
      numericProjectId <= 0
    );
  }, [projectId, canUseGridApi]);
  const ltePredictionButtonDisabled = useMemo(() => {
    const numericProjectId = Number(projectId);
    const validSessionIds = (Array.isArray(sessionIds) ? sessionIds : [])
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0);

    return (
      !canRunPrediction ||
      isRunningLtePrediction ||
      !Number.isFinite(numericProjectId) ||
      numericProjectId <= 0 ||
      validSessionIds.length === 0
    );
  }, [canRunPrediction, isRunningLtePrediction, projectId, sessionIds]);
  const lteOptimisedPredictionButtonDisabled = useMemo(() => {
    const numericProjectId = Number(projectId);
    return (
      !canRunPrediction ||
      isRunningLteOptimisedPrediction ||
      !Number.isFinite(numericProjectId) ||
      numericProjectId <= 0
    );
  }, [canRunPrediction, isRunningLteOptimisedPrediction, projectId]);
  const lteTiltRecommendationButtonDisabled = useMemo(() => {
    const numericProjectId = Number(projectId);
    return (
      !canRunPrediction ||
      isRunningLteTiltRecommendation ||
      !Number.isFinite(numericProjectId) ||
      numericProjectId <= 0
    );
  }, [canRunPrediction, isRunningLteTiltRecommendation, projectId]);
  const pciOptimizationButtonDisabled = useMemo(() => {
    const numericProjectId = Number(pciOptimizationProjectId);
    return (
      isRunningPciOptimization ||
      !Number.isFinite(numericProjectId) ||
      numericProjectId <= 0
    );
  }, [isRunningPciOptimization, pciOptimizationProjectId]);

  const activePolygonIdsParam = useMemo(() => {
    if (!onlyInsidePolygons || !Array.isArray(filterPolygons)) return undefined;
    const ids = filterPolygons
      .map((poly) => Number(poly?.id ?? poly?.polygon_id ?? poly?.polygonId))
      .filter((id) => Number.isFinite(id) && id > 0);
    return ids.length > 0 ? Array.from(new Set(ids)).join(",") : undefined;
  }, [filterPolygons, onlyInsidePolygons]);

  const lteOptimisedOperatorOptions = useMemo(() => {
    const preferredProviders = Array.isArray(siteOperatorOptions) && siteOperatorOptions.length > 0
      ? siteOperatorOptions
      : Array.isArray(accumulatedFilterOptions?.providers)
        ? accumulatedFilterOptions.providers
        : [];
    const rawProviders = preferredProviders;
    const normalized = rawProviders
      .map((value) => String(value || "").trim())
      .filter(Boolean);
    const unique = Array.from(new Set(normalized));
    return unique.map((name) => ({
      value: name.toLowerCase(),
      label: name,
    }));
  }, [accumulatedFilterOptions?.providers, siteOperatorOptions]);

  const optimizationProviderOptions = useMemo(() => {
    const preferredProviders = Array.isArray(siteOperatorOptions) && siteOperatorOptions.length > 0
      ? siteOperatorOptions
      : Array.isArray(accumulatedFilterOptions?.providers)
        ? accumulatedFilterOptions.providers
        : [];
    const normalized = preferredProviders
      .map((value) => String(value || "").trim())
      .filter((name) => name && name.toLowerCase() !== "all");
    const unique = Array.from(new Set(normalized));

    return [
      { value: "all", label: "All" },
      ...unique.map((name) => ({
        value: name.toLowerCase(),
        label: name,
      })),
    ];
  }, [accumulatedFilterOptions?.providers, siteOperatorOptions]);

  const ltePredictionOperatorOptions = useMemo(
    () => [
      { value: "auto", label: "Select Provider" },
      ...lteOptimisedOperatorOptions,
    ],
    [lteOptimisedOperatorOptions],
  );

  useEffect(() => {
    if (
      ltePredictionOperator !== "auto" &&
      !ltePredictionOperatorOptions.some((opt) => opt.value === ltePredictionOperator)
    ) {
      setLtePredictionOperator("auto");
    }
  }, [ltePredictionOperator, ltePredictionOperatorOptions]);

  useEffect(() => {
    setLteOptimisedSelectedOperators((prev) => {
      const next = prev.filter((value) =>
        lteOptimisedOperatorOptions.some((opt) => opt.value === value),
      );
      return next.length === prev.length ? prev : next;
    });
  }, [lteOptimisedOperatorOptions]);

  useEffect(() => {
    if (!projectId) return;
    setPciOptimizationProjectId(String(projectId));
  }, [projectId]);
  const showDeltaGridAdvancedControls = useMemo(
    () =>
      Boolean(deltaGridApiState?.gridVisible) ||
      Boolean(deltaGridApiState?.computing) ||
      Boolean(deltaGridApiState?.fetching),
    [
      deltaGridApiState?.gridVisible,
      deltaGridApiState?.computing,
      deltaGridApiState?.fetching,
    ],
  );
  const storedGridLayerMode = useMemo(() => {
    const normalizedMode = String(storedGridMetricMode || "max").trim().toLowerCase();
    return normalizedMode === "best_operator" ||
      normalizedMode === "operator_min" ||
      normalizedMode === "operator_max"
      ? "operator"
      : "kpi";
  }, [storedGridMetricMode]);
  const storedGridAggregateMode = useMemo(() => {
    const normalizedMode = String(storedGridMetricMode || "max").trim().toLowerCase();
    if (normalizedMode === "avg" || normalizedMode === "best_operator") return "avg";
    if (normalizedMode === "min" || normalizedMode === "operator_min") return "min";
    return "max";
  }, [storedGridMetricMode]);
  const normalizedStoredGridVersion = useMemo(() => {
    const normalizedVersion = String(storedGridVersion || "original").trim().toLowerCase();
    if (
      normalizedVersion === "updated" ||
      normalizedVersion === "optimized" ||
      normalizedVersion === "optimised"
    ) {
      return "updated";
    }
    if (normalizedVersion === "delta") return "delta";
    return "original";
  }, [storedGridVersion]);
  // Technologies offered for the prediction grid come from the project itself:
  // its sites (what the prediction covers), the technologies present in the
  // loaded grid rows, the log filters, and whatever is already selected.
  // 4G/5G are only a fallback for a project that has none of these yet.
  // Technologies the prediction grid actually covers. Sources, all from the
  // prediction itself: the project's sites, the grid rows' technology, and the
  // bands the grid's prediction points carry (NR bands are "n<number>" -> 5G,
  // LTE bands "B<number>"/"Band <number>" -> 4G; a bare number is ambiguous
  // between LTE and NR and is skipped). Not the drive-test log filters (a
  // 5G-only prediction listed 4G because the logs had 4G samples) and no
  // hardcoded 4G/5G fallback.
  const predictionGridTechnologies = useMemo(() => {
    const families = new Set();
    const add = (value) => {
      const family = getTechnologyFamily(value);
      if (!family || family === "ALL" || family === "UNKNOWN" || family === "NULL") return;
      families.add(family);
    };
    const addBand = (band) => {
      const text = String(band ?? "").trim();
      if (/^n\d+$/i.test(text)) families.add("5G");
      else if (/^(b|band\s*)\d+$/i.test(text)) families.add("4G");
    };
    (siteFilterOptions?.technologies || []).forEach(add);
    (Array.isArray(deltaGridApiState?.grids) ? deltaGridApiState.grids : []).forEach((row) => {
      add(row?.technology ?? row?.Technology);
      (row?.baseline?.bands || []).forEach(addBand);
      (row?.optimized?.bands || []).forEach(addBand);
    });
    String(storedGridTechnology || "")
      .split(",")
      .forEach(add);
    return [...families].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
    );
  }, [siteFilterOptions?.technologies, deltaGridApiState?.grids, storedGridTechnology]);
  const predictionGridTechnologyOptions = useMemo(
    () => [
      { value: "all", label: "All Technologies" },
      ...predictionGridTechnologies.map((technology) => ({ value: technology, label: technology })),
    ],
    [predictionGridTechnologies],
  );
  const handleStoredGridLayerModeChange = useCallback(
    (nextLayerMode) => {
      const aggregateMode = storedGridAggregateMode || "max";
      if (String(nextLayerMode || "").trim().toLowerCase() === "operator") {
        setStoredGridMetricMode?.(
          aggregateMode === "min"
            ? "operator_min"
            : aggregateMode === "max"
              ? "operator_max"
              : "best_operator",
        );
        return;
      }

      setStoredGridMetricMode?.(
        aggregateMode === "min" ? "min" : aggregateMode === "avg" ? "avg" : "max",
      );
    },
    [setStoredGridMetricMode, storedGridAggregateMode],
  );
  const handleStoredGridAggregateModeChange = useCallback(
    (nextAggregateMode) => {
      const aggregateMode = String(nextAggregateMode || "max").trim().toLowerCase();
      if (storedGridLayerMode === "operator") {
        setStoredGridMetricMode?.(
          aggregateMode === "min"
            ? "operator_min"
            : aggregateMode === "max"
              ? "operator_max"
              : "best_operator",
        );
        return;
      }

      setStoredGridMetricMode?.(
        aggregateMode === "min" ? "min" : aggregateMode === "avg" ? "avg" : "max",
      );
    },
    [setStoredGridMetricMode, storedGridLayerMode],
  );
  // One control drives both the live sector-triangle grid (median/mean/min/max)
  // and the stored/KPI baseline grid's precomputed aggregate (avg/min/max only —
  // there's no stored "median" field, so median/mean both map to avg there).
  const handleLteGridAggregationMethodChange = useCallback(
    (nextValue) => {
      const normalizedValue = nextValue === "avg" ? "mean" : nextValue;
      setLteGridAggregationMethod?.(normalizedValue);
      const storedAggregateValue =
        normalizedValue === "min" || normalizedValue === "max" ? normalizedValue : "avg";
      handleStoredGridAggregateModeChange(storedAggregateValue);
      if (Boolean(deltaGridApiState?.gridVisible)) {
        onDeltaGridFetchStored?.({
          version: normalizedStoredGridVersion,
          scenarioId: storedGridScenarioId,
          technology: storedGridTechnology,
          forceFetch: true,
        });
      }
    },
    [
      setLteGridAggregationMethod,
      handleStoredGridAggregateModeChange,
      deltaGridApiState?.gridVisible,
      onDeltaGridFetchStored,
      normalizedStoredGridVersion,
      storedGridScenarioId,
      storedGridTechnology,
    ],
  );
  const allSectorGridsEnabled = useMemo(
    () =>
      loadedSectorGridOptions.length > 0 &&
      loadedSectorGridOptions.every(
        (option) => sectorGridSettings?.[option.renderKey]?.includeInGrid !== false,
      ),
    [loadedSectorGridOptions, sectorGridSettings],
  );
  const handleAllSectorGridsToggle = useCallback(
    (enabled) => {
      loadedSectorGridOptions.forEach((option) => {
        onSectorGridSettingChange?.(option.renderKey, { includeInGrid: enabled });
      });
    },
    [loadedSectorGridOptions, onSectorGridSettingChange],
  );
  const handleSitePredictionVersionChange = useCallback(
    (nextVersion) => {
      const normalizedVersion = String(nextVersion || "original").trim().toLowerCase();
      const resolvedVersion =
        normalizedVersion === "updated" ||
        normalizedVersion === "optimized" ||
        normalizedVersion === "optimised"
          ? "updated"
          : normalizedVersion === "delta"
            ? "delta"
            : "original";
      setSitePredictionVersion?.(resolvedVersion);
      setStoredGridVersion?.(resolvedVersion);
      if (Boolean(deltaGridApiState?.gridVisible)) {
        onDeltaGridFetchStored?.({
          version: resolvedVersion,
          scenarioId: storedGridScenarioId,
          technology: storedGridTechnology,
          forceFetch: true,
        });
      }
    },
    [
      setSitePredictionVersion,
      setStoredGridVersion,
      deltaGridApiState?.gridVisible,
      onDeltaGridFetchStored,
      storedGridTechnology,
      storedGridScenarioId,
    ],
  );
  const handleStoredGridTechnologyChange = useCallback(
    (nextTechnology) => {
      const normalizedTechnology = Array.isArray(nextTechnology)
        ? nextTechnology
        : String(nextTechnology || "ALL").trim().toUpperCase();
      setStoredGridTechnology?.(normalizedTechnology);
    },
    [
      setStoredGridTechnology,
    ],
  );
  const handleStoredGridScenarioChange = useCallback(
    (nextScenarioId) => {
      const parsedScenarioId = Number(nextScenarioId);
      setStoredGridScenarioId?.(Number.isFinite(parsedScenarioId) && parsedScenarioId > 0 ? parsedScenarioId : null);
      if (Boolean(deltaGridApiState?.gridVisible)) {
        onDeltaGridFetchStored?.({
          version: normalizedStoredGridVersion,
          scenarioId: Number.isFinite(parsedScenarioId) && parsedScenarioId > 0 ? parsedScenarioId : undefined,
          technology: storedGridTechnology,
          forceFetch: true,
        });
      }
    },
    [
      setStoredGridScenarioId,
      deltaGridApiState?.gridVisible,
      onDeltaGridFetchStored,
      normalizedStoredGridVersion,
      storedGridTechnology,
    ],
  );
  const stopLtePredictionMonitoring = useCallback((dismissToast = false) => {
    if (ltePredictionPollingRef.current) {
      clearInterval(ltePredictionPollingRef.current);
      ltePredictionPollingRef.current = null;
    }

    if (dismissToast && ltePredictionToastIdRef.current) {
      toast.dismiss(ltePredictionToastIdRef.current);
    }

    ltePredictionJobIdRef.current = null;
    if (dismissToast) {
      ltePredictionToastIdRef.current = null;
    }
  }, []);

  const stopLteOptimisedPredictionMonitoring = useCallback((dismissToast = false) => {
    if (lteOptimisedPredictionPollingRef.current) {
      clearInterval(lteOptimisedPredictionPollingRef.current);
      lteOptimisedPredictionPollingRef.current = null;
    }

    if (dismissToast && lteOptimisedPredictionToastIdRef.current) {
      toast.dismiss(lteOptimisedPredictionToastIdRef.current);
    }

    lteOptimisedPredictionJobIdRef.current = null;
    if (dismissToast) {
      lteOptimisedPredictionToastIdRef.current = null;
    }
  }, []);

  const stopLteTiltRecommendationMonitoring = useCallback((dismissToast = false) => {
    if (lteTiltRecommendationPollingRef.current) {
      clearInterval(lteTiltRecommendationPollingRef.current);
      lteTiltRecommendationPollingRef.current = null;
    }

    if (dismissToast && lteTiltRecommendationToastIdRef.current) {
      toast.dismiss(lteTiltRecommendationToastIdRef.current);
    }

    lteTiltRecommendationJobIdRef.current = null;
    if (dismissToast) {
      lteTiltRecommendationToastIdRef.current = null;
    }
  }, []);

  const stopPciOptimizationMonitoring = useCallback((dismissToast = false) => {
    if (pciOptimizationPollingRef.current) {
      clearInterval(pciOptimizationPollingRef.current);
      pciOptimizationPollingRef.current = null;
    }

    if (dismissToast && pciOptimizationToastIdRef.current) {
      toast.dismiss(pciOptimizationToastIdRef.current);
    }

    pciOptimizationJobIdRef.current = null;
    if (dismissToast) {
      pciOptimizationToastIdRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopLtePredictionMonitoring(true);
      stopLteTiltRecommendationMonitoring(true);
      stopLteOptimisedPredictionMonitoring(true);
      stopPciOptimizationMonitoring(true);
    };
  }, [
    stopLteOptimisedPredictionMonitoring,
    stopLtePredictionMonitoring,
    stopLteTiltRecommendationMonitoring,
    stopPciOptimizationMonitoring,
  ]);

  // Tells the map that new prediction results are stored, so it drops any
  // cached grid and reloads scenarios (see "map:predictionCompleted").
  // scenarioId: public number of the optimized scenario the run produced, so
  // the map can compute that scenario's grid at once.
  const notifyPredictionCompleted = (kind, scenarioId) => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent("map:predictionCompleted", { detail: { kind, scenarioId } }),
    );
  };

  // Python jobs publish progress_* fields (percent, step, elapsed, time left).
  // Older backends do not: then the plain text message is shown as before.
  const renderJobProgress = (statusResponse, fallbackMessage) => {
    const percent = Number(statusResponse?.progress_percent);
    if (!Number.isFinite(percent)) return fallbackMessage;
    const title = String(statusResponse?.progress_title || "").trim();
    const detail = String(statusResponse?.progress_detail || "").trim();
    const stageLabel = [title, detail].filter(Boolean).join(" · ");
    const eta = statusResponse?.progress_eta_seconds;
    return (
      <ReportProgressToast
        percent={percent}
        label={String(statusResponse?.progress_step || "").trim() || "Starting..."}
        stageLabel={stageLabel || undefined}
        elapsedSeconds={statusResponse?.progress_elapsed_seconds ?? 0}
        etaSeconds={eta === null || eta === undefined ? null : Number(eta)}
      />
    );
  };

  const pollLtePredictionStatus = useCallback(async () => {
    const jobId = ltePredictionJobIdRef.current;
    const toastId = ltePredictionToastIdRef.current;

    if (!jobId || !toastId) return;

    try {
      const statusResponse = await predictionApi.getLtePredictionStatus(jobId);
      const status = String(statusResponse?.status || "").trim().toLowerCase();
      const progressText = statusResponse?.progress
        ? String(statusResponse.progress).trim()
        : "";
      console.info("[LTE_PREDICTION_STATUS]", {
        jobId,
        status,
        progress: progressText,
      });

      if (status === "done") {
        stopLtePredictionMonitoring(false);
        setIsRunningLtePrediction(false);
        const insertedRows = Number(statusResponse?.inserted);
        const suffix = Number.isFinite(insertedRows) ? ` (${insertedRows} rows)` : "";
        toast.update(toastId, {
          render: `Baseline prediction completed${suffix}.`,
          type: "success",
          isLoading: false,
          autoClose: 5000,
          closeOnClick: true,
          draggable: true,
        });
        ltePredictionToastIdRef.current = null;
        notifyPredictionCompleted("baseline");
        return;
      }

      if (status === "failed") {
        stopLtePredictionMonitoring(false);
        setIsRunningLtePrediction(false);
        const errorMessage =
          statusResponse?.error || "Baseline prediction failed in Python service.";
        toast.update(toastId, {
          render: `Baseline prediction failed: ${errorMessage}`,
          type: "error",
          isLoading: false,
          autoClose: 7000,
          closeOnClick: true,
          draggable: true,
        });
        ltePredictionToastIdRef.current = null;
        return;
      }

      const statusLabel = status ? status.toUpperCase() : "RUNNING";
      const liveMessage = progressText
        ? `Baseline prediction ${statusLabel}: ${progressText}`
        : `Baseline prediction ${statusLabel}...`;

      toast.update(toastId, {
        render: renderJobProgress(statusResponse, liveMessage),
        type: "info",
        isLoading: true,
        autoClose: false,
        closeOnClick: false,
        draggable: false,
      });
    } catch (statusError) {
      const msg = statusError?.message || "Unable to fetch LTE status.";
      console.error("LTE status polling failed:", msg);
    }
  }, [stopLtePredictionMonitoring]);

  const pollLteOptimisedPredictionStatus = useCallback(async () => {
    const jobId = lteOptimisedPredictionJobIdRef.current;
    const toastId = lteOptimisedPredictionToastIdRef.current;

    if (!jobId || !toastId) return;

    try {
      const statusResponse = await predictionApi.getLteOptimisedPredictionStatus(jobId);
      const status = String(statusResponse?.status || "").trim().toLowerCase();
      const progressText = statusResponse?.progress
        ? String(statusResponse.progress).trim()
        : "";
      console.info("[LTE_OPTIMISED_STATUS]", {
        jobId,
        status,
        progress: progressText,
      });

      if (status === "done") {
        stopLteOptimisedPredictionMonitoring(false);
        setIsRunningLteOptimisedPrediction(false);
        const rowCount = [
          statusResponse?.inserted,
          statusResponse?.rows,
          statusResponse?.merged_rows,
          statusResponse?.optimized_rows,
        ]
          .map((value) => Number(value))
          .find((value) => Number.isFinite(value));
        const recommendationScenarioId = Number(statusResponse?.recommendation_scenario_id);
        const appliedRows = Number(statusResponse?.applied_recommendation_rows);
        const details = [
          Number.isFinite(rowCount) ? `${rowCount} rows` : "",
          Number.isFinite(recommendationScenarioId) ? `RF scenario ${recommendationScenarioId}` : "",
          Number.isFinite(appliedRows) ? `${appliedRows} recommendations applied` : "",
        ].filter(Boolean);
        const suffix = details.length > 0 ? ` (${details.join(", ")})` : "";
        toast.update(toastId, {
          render: `Optimised prediction completed${suffix}.`,
          type: "success",
          isLoading: false,
          autoClose: 5000,
          closeOnClick: true,
          draggable: true,
        });
        lteOptimisedPredictionToastIdRef.current = null;
        notifyPredictionCompleted("optimized", Number(statusResponse?.scenario_id));
        return;
      }

      if (status === "failed") {
        stopLteOptimisedPredictionMonitoring(false);
        setIsRunningLteOptimisedPrediction(false);
        const errorMessage =
          statusResponse?.error || "Optimized prediction failed in Python service.";
        toast.update(toastId, {
          render: `Optimised prediction failed: ${errorMessage}`,
          type: "error",
          isLoading: false,
          autoClose: 7000,
          closeOnClick: true,
          draggable: true,
        });
        lteOptimisedPredictionToastIdRef.current = null;
        return;
      }

      const statusLabel = status ? status.toUpperCase() : "RUNNING";
      const liveMessage = progressText
        ? `Optimised prediction ${statusLabel}: ${progressText}`
        : `Optimised prediction ${statusLabel}...`;

      toast.update(toastId, {
        render: renderJobProgress(statusResponse, liveMessage),
        type: "info",
        isLoading: true,
        autoClose: false,
        closeOnClick: false,
        draggable: false,
      });
    } catch (statusError) {
      const msg = statusError?.message || "Unable to fetch LTE optimized status.";
      console.error("LTE optimized status polling failed:", msg);
    }
  }, [stopLteOptimisedPredictionMonitoring]);

  const startLteRecommendationOptimisedPrediction = useCallback(
    async (options = {}) => {
      if (!canRunPrediction) {
        toast.error("Prediction is disabled for your license.");
        return;
      }

      const numericProjectId = Number(projectId);
      if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
        toast.error("Please select a valid project before running optimized prediction.");
        return;
      }

      if (isRunningLteOptimisedPrediction) {
        toast.info("Optimized prediction is already running.");
        return;
      }

      const runRadiusMeters =
        Number(options.radiusMeters ?? lteTiltRecommendationRadiusMeters) ||
        LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.radiusMeters;
      const runGridResolutionMeters =
        Number(options.gridResolutionMeters ?? lteTiltRecommendationGridResolutionMeters) ||
        LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.gridResolutionMeters;

      setIsRunningLteOptimisedPrediction(true);
      stopLteOptimisedPredictionMonitoring(true);
      const loadingToastId = toast.loading("Starting optimised prediction (tilt recommendation)...", {
        autoClose: false,
        closeOnClick: false,
        draggable: false,
      });
      lteOptimisedPredictionToastIdRef.current = loadingToastId;

      try {
        const response = await predictionApi.runLteRecommendationOptimisedPrediction({
          project_id: numericProjectId,
          region: lteRegion || undefined,
          country_code: lteCountryCode || undefined,
          operator: String(lteTiltRecommendationOperator || "").trim() || LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.operator,
          recommendation_scenario_id: options.recommendationScenarioId,
          radius: runRadiusMeters,
          grid_resolution: runGridResolutionMeters,
          n_workers: LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.workers,
          impact_radius_m: runRadiusMeters,
          neighbor_site_count: LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.neighborSiteCount,
          max_interference_sites: LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.maxInterferenceSites,
          max_neighbors_per_update_cell: LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.maxNeighborsPerUpdateCell,
          polygon_ids: activePolygonIdsParam,
        });

        const jobId = response?.job_id || response?.jobId || response?.id;
        if (!jobId) {
          setIsRunningLteOptimisedPrediction(false);
          toast.update(loadingToastId, {
            render: "Optimized prediction started, but no job id was returned.",
            type: "warning",
            isLoading: false,
            autoClose: 6000,
            closeOnClick: true,
            draggable: true,
          });
          lteOptimisedPredictionToastIdRef.current = null;
          return;
        }

        lteOptimisedPredictionJobIdRef.current = jobId;
        toast.update(loadingToastId, {
          render: "Optimised prediction (tilt recommendation) started...",
          isLoading: true,
          autoClose: false,
          closeOnClick: false,
          draggable: false,
        });

        await pollLteOptimisedPredictionStatus();
        lteOptimisedPredictionPollingRef.current = setInterval(() => {
          pollLteOptimisedPredictionStatus();
        }, 3000);
      } catch (error) {
        setIsRunningLteOptimisedPrediction(false);
        const failureMessage = error?.message || "Failed to start optimized prediction.";
        if (lteOptimisedPredictionToastIdRef.current) {
          toast.update(lteOptimisedPredictionToastIdRef.current, {
            render: failureMessage,
            type: "error",
            isLoading: false,
            autoClose: 7000,
            closeOnClick: true,
            draggable: true,
          });
        } else {
          toast.error(failureMessage);
        }
        stopLteOptimisedPredictionMonitoring(false);
        lteOptimisedPredictionToastIdRef.current = null;
      }
    },
    [
      canRunPrediction,
      projectId,
      isRunningLteOptimisedPrediction,
      lteTiltRecommendationOperator,
      lteTiltRecommendationRadiusMeters,
      lteTiltRecommendationGridResolutionMeters,
      lteRegion,
      lteCountryCode,
      stopLteOptimisedPredictionMonitoring,
      pollLteOptimisedPredictionStatus,
      activePolygonIdsParam,
    ],
  );
  const getStoredGridPublicScenarioId = useCallback((item) => {
    const publicScenarioId = Number(
      item?.public_scenario_id ??
        item?.publicScenarioId ??
        item?.display_scenario_id ??
        item?.displayScenarioId,
    );
    if (Number.isFinite(publicScenarioId) && publicScenarioId > 0) return publicScenarioId;

    const scenarioId = Number(item?.scenario_id ?? item?.scenarioId);
    return Number.isFinite(scenarioId) && scenarioId > 0 ? scenarioId : null;
  }, []);

  useEffect(() => {
    if (normalizedStoredGridVersion !== "updated" && normalizedStoredGridVersion !== "delta") return;

    const validScenarioIds = Array.isArray(storedGridScenarioOptions)
      ? storedGridScenarioOptions
          .map(getStoredGridPublicScenarioId)
          .filter((scenarioId) => Number.isFinite(scenarioId) && scenarioId > 0)
      : [];
    const currentScenarioId = Number(storedGridScenarioId);

    if (validScenarioIds.length === 0) {
      if (Number.isFinite(currentScenarioId) && currentScenarioId > 0) {
        // L3DEBUG-START
        logL3ParentEffect("clear invalid stored-grid scenario", {
          normalizedStoredGridVersion,
          storedGridScenarioId,
          validScenarioIds,
        }, null);
        // L3DEBUG-END
        setStoredGridScenarioId?.(null);
      }
      return;
    }

    if (
      !Number.isFinite(currentScenarioId) ||
      currentScenarioId <= 0 ||
      !validScenarioIds.includes(currentScenarioId)
    ) {
      const nextScenarioId = validScenarioIds.includes(1) ? 1 : Math.max(...validScenarioIds);
      // L3DEBUG-START
      logL3ParentEffect("select valid stored-grid scenario", {
        normalizedStoredGridVersion,
        storedGridScenarioId,
        validScenarioIds,
      }, nextScenarioId);
      // L3DEBUG-END
      setStoredGridScenarioId?.(nextScenarioId);
    }
  }, [
    getStoredGridPublicScenarioId,
    normalizedStoredGridVersion,
    setStoredGridScenarioId,
    storedGridScenarioId,
    storedGridScenarioOptions,
  ]);

  const siteScenarioControlVisible =
    Boolean(enableSiteToggle) &&
    isCellMode &&
    ["updated", "delta"].includes(
      String(sitePredictionVersion || "").trim().toLowerCase(),
    );
  const storedScenarioControlVisible =
    Boolean(deltaGridApiState?.gridVisible) &&
    ["updated", "delta"].includes(normalizedStoredGridVersion);
  const unifiedScenarioControlVisible =
    siteScenarioControlVisible || storedScenarioControlVisible;

  const getLinkedSiteScenarioId = useCallback((item) => {
    const explicit = Number(
      item?.site_prediction_scenario_id ?? item?.sitePredictionScenarioId,
    );
    if (Number.isFinite(explicit) && explicit > 0) return explicit;

    const targetType = String(item?.target_type || item?.targetType || "")
      .trim()
      .toLowerCase();
    const targetId = String(item?.target_id || item?.targetId || "").trim();
    if (!targetType.includes("manual_site_prediction")) return null;
    const match = targetId.match(/site_prediction_scenario[_-](\d+)/i);
    return match ? Number(match[1]) : null;
  }, []);

  const unifiedScenarioOptions = useMemo(() => {
    const optionsByKey = new Map();
    const addSiteOption = (item, scenarioId) => {
      const parsedScenarioId = Number(scenarioId);
      if (!Number.isFinite(parsedScenarioId) || parsedScenarioId <= 0) return;
      const key = `site:${parsedScenarioId}`;
      optionsByKey.set(key, {
        menu_key: key,
        scenario_id: parsedScenarioId,
        site_scenario_id: parsedScenarioId,
        grid_scenario_id: null,
        status: "",
        scenario_name: String(item?.scenario_name || "").trim(),
        renamable: false,
        source: "site",
      });
    };
    const addGridOption = (item, scenarioId) => {
      const parsedScenarioId = Number(scenarioId);
      if (!Number.isFinite(parsedScenarioId) || parsedScenarioId <= 0) return;

      // Site scenarios and stored grid scenarios share one number space: a
      // manual run saves its grid under the site scenario's number, and a
      // tilt recommendation saves its site rows under its grid scenario's
      // number. So grid N is site N even when the row carries no explicit
      // manual_site_prediction link (recommendation runs, or runs saved before
      // the link was written) - merge them into one entry instead of listing
      // "Scenario N" and the grid scenario N twice.
      const explicitSiteScenarioId = getLinkedSiteScenarioId(item);
      const linkedSiteScenarioId =
        Number.isFinite(explicitSiteScenarioId) && explicitSiteScenarioId > 0
          ? explicitSiteScenarioId
          : optionsByKey.has(`site:${parsedScenarioId}`)
            ? parsedScenarioId
            : null;
      const linkedKey =
        Number.isFinite(linkedSiteScenarioId) && linkedSiteScenarioId > 0
          ? `site:${linkedSiteScenarioId}`
          : null;
      const key = linkedKey && optionsByKey.has(linkedKey) ? linkedKey : `grid:${parsedScenarioId}`;
      const current = optionsByKey.get(key);
      optionsByKey.set(key, {
        ...(current || {}),
        menu_key: key,
        scenario_id: parsedScenarioId,
        site_scenario_id: current?.site_scenario_id ?? linkedSiteScenarioId ?? null,
        grid_scenario_id: parsedScenarioId,
        status: String(item?.status || current?.status || "").trim(),
        scenario_name: String(item?.scenario_name || current?.scenario_name || "").trim(),
        renamable: true,
        source: linkedKey ? "linked" : "grid",
      });
    };

    if (siteScenarioControlVisible) {
      (Array.isArray(sitePredictionScenarioOptions)
        ? sitePredictionScenarioOptions
        : []
      ).forEach((item) => addSiteOption(item, item?.scenario_id));
    }
    if (storedScenarioControlVisible) {
      (Array.isArray(storedGridScenarioOptions)
        ? storedGridScenarioOptions
        : []
      ).forEach((item) => {
        const scenarioId = getStoredGridPublicScenarioId(item);
        addGridOption(item, scenarioId);
      });
    }

    return Array.from(optionsByKey.values()).sort(
      (a, b) => Number(a.scenario_id) - Number(b.scenario_id),
    );
  }, [
    getLinkedSiteScenarioId,
    getStoredGridPublicScenarioId,
    sitePredictionScenarioOptions,
    siteScenarioControlVisible,
    storedGridScenarioOptions,
    storedScenarioControlVisible,
  ]);

  // The scenario's name exactly as saved (renamed or generated); "Scenario N"
  // only when it has no name. No "Scenario N - " prefix: after a rename the
  // user's name must show as typed.
  const getUnifiedScenarioLabel = (option) => {
    const name = String(option?.scenario_name || "").trim();
    return name || `Scenario ${option?.scenario_id}`;
  };
  const submitScenarioRename = (scenarioId) => {
    const name = renamingScenarioName.trim();
    if (!name) return;
    onRenameStoredGridScenario?.(scenarioId, name);
    setRenamingScenarioId(null);
    setRenamingScenarioName("");
  };

  // The entry the user last picked in the scenario menu. A scenario that was
  // saved but not run yet has a site scenario and no stored grid, so picking
  // it changes the site selection while the stored grid stays on the previous
  // scenario (the stored-grid effect always keeps a grid that has results).
  // Resolving the label from the grid first then showed the previous
  // scenario even though Run used the new one. Prefer the picked entry while
  // it still agrees with the current site/grid selection.
  const [userSelectedScenarioKey, setUserSelectedScenarioKey] = useState(null);

  const selectedUnifiedScenario = useMemo(() => {
    const pinned = userSelectedScenarioKey
      ? unifiedScenarioOptions.find((item) => item?.menu_key === userSelectedScenarioKey)
      : null;
    if (pinned) {
      const pinnedSiteId = Number(pinned.site_scenario_id);
      const pinnedGridId = Number(pinned.grid_scenario_id);
      const siteAgrees =
        !(pinnedSiteId > 0) || pinnedSiteId === Number(sitePredictionScenarioId);
      const gridAgrees =
        !(pinnedGridId > 0) || pinnedGridId === Number(storedGridScenarioId);
      if (siteAgrees && gridAgrees) return pinned;
    }
    if (storedScenarioControlVisible && Number(storedGridScenarioId) > 0) {
      const gridMatch = unifiedScenarioOptions.find(
        (item) => Number(item?.grid_scenario_id) === Number(storedGridScenarioId),
      );
      if (gridMatch) return gridMatch;
    }
    if (siteScenarioControlVisible && Number(sitePredictionScenarioId) > 0) {
      return (
        unifiedScenarioOptions.find(
          (item) => Number(item?.site_scenario_id) === Number(sitePredictionScenarioId),
        ) || null
      );
    }
    return null;
  }, [
    sitePredictionScenarioId,
    siteScenarioControlVisible,
    storedGridScenarioId,
    storedScenarioControlVisible,
    unifiedScenarioOptions,
    userSelectedScenarioKey,
  ]);
  const unifiedScenarioId = selectedUnifiedScenario?.scenario_id ?? null;
  // Picked a scenario that has no optimized results yet: the map can only
  // still show the previous scenario's stored grid, so say so explicitly.
  const selectedScenarioNotRunYet =
    Boolean(selectedUnifiedScenario) &&
    Number(selectedUnifiedScenario?.site_scenario_id) > 0 &&
    !(Number(selectedUnifiedScenario?.grid_scenario_id) > 0);
  const stillShownGridScenario = selectedScenarioNotRunYet
    ? unifiedScenarioOptions.find(
        (item) => Number(item?.grid_scenario_id) === Number(storedGridScenarioId),
      ) || null
    : null;

  const updateUnifiedScenarioMenuPosition = useCallback(() => {
    const trigger = unifiedScenarioTriggerRef.current;
    if (!trigger || typeof window === "undefined") return;

    const rect = trigger.getBoundingClientRect();
    const menuWidth = Math.max(rect.width, 220);
    const menuHeight = Math.min(Math.max(unifiedScenarioOptions.length * 38, 40), 224);
    const opensAbove =
      rect.bottom + menuHeight + 4 > window.innerHeight && rect.top - menuHeight - 4 >= 8;
    const top = opensAbove ? rect.top - menuHeight - 4 : rect.bottom + 4;
    const left = Math.min(
      Math.max(8, rect.left),
      Math.max(8, window.innerWidth - menuWidth - 8),
    );

    setUnifiedScenarioMenuPosition({ top, left, width: menuWidth });
  }, [unifiedScenarioOptions.length]);

  useEffect(() => {
    if (!storedGridScenarioMenuOpen || !unifiedScenarioControlVisible) return undefined;

    updateUnifiedScenarioMenuPosition();
    window.addEventListener("resize", updateUnifiedScenarioMenuPosition);
    window.addEventListener("scroll", updateUnifiedScenarioMenuPosition, true);
    return () => {
      window.removeEventListener("resize", updateUnifiedScenarioMenuPosition);
      window.removeEventListener("scroll", updateUnifiedScenarioMenuPosition, true);
    };
  }, [
    storedGridScenarioMenuOpen,
    unifiedScenarioControlVisible,
    updateUnifiedScenarioMenuPosition,
  ]);

  const handleUnifiedScenarioChange = useCallback(
    (option) => {
      setUserSelectedScenarioKey(option?.menu_key ?? null);
      const siteScenarioId = Number(option?.site_scenario_id);
      const gridScenarioId = Number(option?.grid_scenario_id);
      if (Number.isFinite(siteScenarioId) && siteScenarioId > 0) {
        setSitePredictionScenarioId?.(siteScenarioId);
      }
      if (Number.isFinite(gridScenarioId) && gridScenarioId > 0) {
        handleStoredGridScenarioChange(gridScenarioId);
      }
      const linkedGridOption = gridScenarioId > 0 ? null : storedGridScenarioOptions.find(
        (item) => getLinkedSiteScenarioId(item) === siteScenarioId,
      );
      const comparisonGridScenarioId = gridScenarioId || getStoredGridPublicScenarioId(linkedGridOption) || siteScenarioId;
      onOptimizationScenarioChange?.(comparisonGridScenarioId, siteScenarioId || comparisonGridScenarioId);
    },
    [
      getLinkedSiteScenarioId,
      getStoredGridPublicScenarioId,
      handleStoredGridScenarioChange,
      onOptimizationScenarioChange,
      setSitePredictionScenarioId,
      storedGridScenarioOptions,
    ],
  );

  const handleUnifiedScenarioDelete = useCallback(
    (option) => {
      const siteScenarioId = Number(option?.site_scenario_id);
      const gridScenarioId = Number(option?.grid_scenario_id);
      if (Number.isFinite(siteScenarioId) && siteScenarioId > 0) {
        onDeleteSitePredictionScenario?.(siteScenarioId);
      }
      if (Number.isFinite(gridScenarioId) && gridScenarioId > 0) {
        onDeleteStoredGridScenario?.(gridScenarioId);
      }
    },
    [
      onDeleteSitePredictionScenario,
      onDeleteStoredGridScenario,
    ],
  );

  const pollLteTiltRecommendationStatus = useCallback(async () => {
    const jobId = lteTiltRecommendationJobIdRef.current;
    const toastId = lteTiltRecommendationToastIdRef.current;

    if (!jobId || !toastId) return;

    try {
      const statusResponse = await predictionApi.getLteTiltRecommendationStatus(jobId);
      const status = String(statusResponse?.status || "").trim().toLowerCase();
      const progressText = statusResponse?.progress
        ? String(statusResponse.progress).trim()
        : "";

      if (status === "done") {
        stopLteTiltRecommendationMonitoring(false);
        setIsRunningLteTiltRecommendation(false);

        const scenario = Number(statusResponse?.scenario);
        if (Number.isFinite(scenario) && scenario > 0) {
          setLastTiltRecommendationScenarioId(scenario);
        }
        const outputFile = statusResponse?.output;
        const savedRecommendationRows = [
          statusResponse?.inserted,
          statusResponse?.recommendation_rows,
          statusResponse?.rows,
        ]
          .map((value) => Number(value))
          .find((value) => Number.isFinite(value));

        toast.update(toastId, {
          render: Number.isFinite(scenario) && scenario > 0
            ? `Tilt recommendation completed. Scenario ${scenario} saved.`
            : "Tilt recommendation completed.",
          type: "success",
          isLoading: false,
          autoClose: 5000,
          closeOnClick: true,
          draggable: true,
        });

        if (outputFile) {
          await predictionApi.downloadLteTiltRecommendation(outputFile).catch((error) => {
            toast.error(error?.message || "LTE recommendation file download failed.");
          });
        }

        lteTiltRecommendationToastIdRef.current = null;

        if (!Number.isFinite(scenario) || scenario <= 0 || !Number.isFinite(savedRecommendationRows) || savedRecommendationRows <= 0) {
          return;
        }

        const runRecommendationOptimizedFromCurrentInputs = () => {
          const parsedRadius =
            Number(lteTiltRecommendationRadiusMeters) ||
            LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.radiusMeters;
          if (!Number.isFinite(parsedRadius) || parsedRadius <= 0) {
            toast.error("Optimized prediction radius must be a positive number.");
            return;
          }

          const parsedGrid =
            Number(lteTiltRecommendationGridResolutionMeters) ||
            LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.gridResolutionMeters;
          if (!Number.isFinite(parsedGrid) || parsedGrid <= 0) {
            toast.error("Optimized prediction grid resolution must be a positive number.");
            return;
          }

          startLteRecommendationOptimisedPrediction({
            recommendationScenarioId: scenario,
            radiusMeters: parsedRadius,
            gridResolutionMeters: parsedGrid,
          });
        };

        let actionToastId;
        actionToastId = toast.info(
          <div className="space-y-2">
            <div>
              Tilt recommendation is saved. Run optimised prediction now?
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  toast.dismiss(actionToastId);
                  runRecommendationOptimizedFromCurrentInputs();
                }}
                className="rounded bg-cyan-600 px-2 py-1 text-xs font-semibold text-white hover:bg-cyan-500"
              >
                Run
              </button>
              <button
                type="button"
                onClick={() => toast.dismiss(actionToastId)}
                className="rounded bg-slate-700 px-2 py-1 text-xs font-semibold text-white hover:bg-slate-600"
              >
                Dismiss
              </button>
            </div>
          </div>,
          {
            autoClose: false,
            closeOnClick: false,
            draggable: false,
          },
        );
        return;
      }

      if (status === "failed") {
        stopLteTiltRecommendationMonitoring(false);
        setIsRunningLteTiltRecommendation(false);
        const errorMessage =
          statusResponse?.error || "LTE tilt recommendation failed in Python service.";
        toast.update(toastId, {
          render: `Tilt recommendation failed: ${errorMessage}`,
          type: "error",
          isLoading: false,
          autoClose: 7000,
          closeOnClick: true,
          draggable: true,
        });
        lteTiltRecommendationToastIdRef.current = null;
        return;
      }

      const statusLabel = status ? status.toUpperCase() : "RUNNING";
      const liveMessage = progressText
        ? `Tilt recommendation ${statusLabel}: ${progressText}`
        : `Tilt recommendation ${statusLabel}...`;

      toast.update(toastId, {
        render: renderJobProgress(statusResponse, liveMessage),
        type: "info",
        isLoading: true,
        autoClose: false,
        closeOnClick: false,
        draggable: false,
      });
    } catch (statusError) {
      const msg = statusError?.message || "Unable to fetch LTE tilt recommendation status.";
      console.error("LTE tilt recommendation polling failed:", msg);
    }
  }, [
    stopLteTiltRecommendationMonitoring,
    startLteRecommendationOptimisedPrediction,
    lteTiltRecommendationRadiusMeters,
    lteTiltRecommendationGridResolutionMeters,
  ]);

  const compactDriveRowsForPython = useCallback((rows = []) => {
    if (!Array.isArray(rows)) return [];
    return rows
      .map((row) => {
        if (!row || typeof row !== "object") return null;
        const lat = Number(row.lat ?? row.latitude ?? row.Lat ?? row.Latitude);
        const lon = Number(row.lon ?? row.lng ?? row.longitude ?? row.Lng ?? row.Longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
        const rowType = String(row.log_type ?? row.connection_type ?? row.connectionType ?? "").trim().toLowerCase();
        if (row.is_wifi === true || rowType === "wifi" || rowType === "wi-fi") return null;
        return {
          lat,
          lon,
          latitude: lat,
          longitude: lon,
          rsrp: row.rsrp ?? row.RSRP ?? row.Rsrp ?? row.lte_rsrp ?? null,
          rsrq: row.rsrq ?? row.RSRQ ?? row.Rsrq ?? row.lte_rsrq ?? null,
          sinr: row.sinr ?? row.SINR ?? row.Sinr ?? row.snr ?? row.SNR ?? row.lte_sinr ?? null,
          cell_id: row.cell_id ?? row.cellId ?? row.CellId ?? row["Cell ID"] ?? "",
          nodeb_id: row.nodeb_id ?? row.node_b_id ?? row.NodeBId ?? row.NodebId ?? "",
          pci: row.pci ?? row.PCI ?? row.Pci ?? "",
          earfcn: row.earfcn ?? row.EARFCN ?? row.Earfcn ?? "",
          session_id: row.session_id ?? row.sessionId ?? row.SessionId ?? "",
          network: row.network ?? row.technology ?? row.Technology ?? "",
          provider: row.provider ?? row.m_alpha_long ?? row.m_alpha_short ?? row.operator ?? "",
          primary: row.primary ?? row.Primary ?? row.is_primary ?? "",
        };
      })
      .filter(Boolean);
  }, []);

  const extractNetworkLogRows = useCallback((response) => {
    const body = response?.data ?? response ?? {};
    if (Array.isArray(body)) return body;
    if (Array.isArray(body?.data)) return body.data;
    if (Array.isArray(body?.Data)) return body.Data;
    if (Array.isArray(body?.logs)) return body.logs;
    if (body?.data && typeof body.data === "object") {
      if (Array.isArray(body.data.data)) return body.data.data;
      if (Array.isArray(body.data.Data)) return body.data.Data;
    }
    return [];
  }, []);

  const resolveNetworkLogsForPython = useCallback(async (validSessionIds, numericProjectId) => {
    const cachedRows = compactDriveRowsForPython(
      typeof getCachedNetworkLogsForPrediction === "function"
        ? getCachedNetworkLogsForPrediction({
            projectId: numericProjectId,
            sessionIds: validSessionIds,
          })
        : [],
    );
    if (cachedRows.length > 0) {
      console.info("[LTE_PREDICTION_INPUT] source=frontend_memory_cache rows=", cachedRows.length);
      return { rows: cachedRows, source: "frontend_memory_cache" };
    }

    console.info("[LTE_PREDICTION_INPUT] source=frontend_memory_cache rows=0 fallback=MapView/GetNetworkLog");
    const PAGE_SIZE = 50000;
    const MAX_PAGES = 100;
    const fallbackRows = [];
    let totalCount = 0;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const response = await mapViewApi.getNetworkLog({
        session_ids: validSessionIds,
        project_id: numericProjectId,
        page,
        limit: PAGE_SIZE,
      });
      const rows = extractNetworkLogRows(response);
      if (page === 1) {
        const body = response?.data ?? response ?? {};
        totalCount = Number(body?.total_count ?? body?.totalCount ?? body?.TotalCount ?? rows.length) || rows.length;
      }
      fallbackRows.push(...rows);
      if (rows.length < PAGE_SIZE || (totalCount > 0 && fallbackRows.length >= totalCount)) break;
    }

    const compactRows = compactDriveRowsForPython(fallbackRows);
    console.info(
      "[LTE_PREDICTION_INPUT] source=mapview_get_network_log rows=",
      compactRows.length,
      "raw_rows=",
      fallbackRows.length,
    );
    return { rows: compactRows, source: "mapview_get_network_log" };
  }, [compactDriveRowsForPython, extractNetworkLogRows, getCachedNetworkLogsForPrediction]);

  const handleRunLtePrediction = useCallback(async () => {
    if (!canRunPrediction) {
      toast.error("Prediction is disabled for your license.");
      return;
    }

    const numericProjectId = Number(projectId);
    const validSessionIds = (Array.isArray(sessionIds) ? sessionIds : [])
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0);

    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
      toast.error("Please select a valid project before running prediction.");
      return;
    }

    if (validSessionIds.length === 0) {
      toast.error("Please select at least one session before running prediction.");
      return;
    }

    setIsRunningLtePrediction(true);
    stopLtePredictionMonitoring(true);
    const loadingToastId = toast.loading("Starting baseline prediction...", {
      autoClose: false,
      closeOnClick: false,
      draggable: false,
    });
    ltePredictionToastIdRef.current = loadingToastId;

    try {
      const response = await predictionApi.runLtePrediction({
        user_id: Number(user?.id) || 0,
        project_id: numericProjectId,
        region: lteRegion || undefined,
        country_code: lteCountryCode || undefined,
        session_ids: validSessionIds,
        grid_resolution_m: Number(lteGridSizeMeters) || 25,
        // The backend switches on `prediction_scope`, never on a missing
        // radius. In H Cell scope the radius is solved per cell from
        // cell_edge_rsrp_dbm; radius_m is still sent because routes.py defaults
        // a missing one to 500, which would become a 500 m floor under every
        // solved radius and clip the smaller 5G cells.
        prediction_scope: ltePredictionScope === "hcell" ? "hcell" : "radius",
        cell_edge_rsrp_dbm:
          ltePredictionScope === "hcell"
            ? Number(ltePredictionCellEdgeDbm) || -110
            : undefined,
        radius_m:
          ltePredictionScope === "hcell"
            ? 100
            : Number(ltePredictionRadiusMeters) || 500,
        use_buildings: Boolean(ltePredictionUseBuildings),
        operator: ltePredictionOperator,
        polygon_ids: activePolygonIdsParam,
      });

      const jobId = response?.job_id || response?.jobId;
      if (!jobId) {
        setIsRunningLtePrediction(false);
        toast.update(loadingToastId, {
          render: "Prediction started, but no job id was returned.",
          type: "warning",
          isLoading: false,
          autoClose: 6000,
          closeOnClick: true,
          draggable: true,
        });
        ltePredictionToastIdRef.current = null;
        return;
      }

      ltePredictionJobIdRef.current = jobId;
      console.info("[LTE_PREDICTION_JOB]", {
        jobId,
        response,
      });
      toast.update(loadingToastId, {
        render: "Baseline prediction started...",
        isLoading: true,
        autoClose: false,
        closeOnClick: false,
        draggable: false,
      });

      await pollLtePredictionStatus();
      ltePredictionPollingRef.current = setInterval(() => {
        pollLtePredictionStatus();
      }, 6000);
    } catch (error) {
      setIsRunningLtePrediction(false);
      const failureMessage = error?.message || "Failed to start prediction.";
      if (ltePredictionToastIdRef.current) {
        toast.update(ltePredictionToastIdRef.current, {
          render: failureMessage,
          type: "error",
          isLoading: false,
          autoClose: 7000,
          closeOnClick: true,
          draggable: true,
        });
      } else {
        toast.error(failureMessage);
      }
      stopLtePredictionMonitoring(false);
      ltePredictionToastIdRef.current = null;
    }
  }, [
    canRunPrediction,
    projectId,
    sessionIds,
    lteGridSizeMeters,
    ltePredictionRadiusMeters,
    ltePredictionCellEdgeDbm,
    ltePredictionScope,
    ltePredictionUseBuildings,
    ltePredictionOperator,
    lteRegion,
    lteCountryCode,
    resolveNetworkLogsForPython,
    stopLtePredictionMonitoring,
    pollLtePredictionStatus,
    activePolygonIdsParam,
  ]);

  const handleRunLteOptimisedPrediction = useCallback(async () => {
    if (!canRunPrediction) {
      toast.error("Prediction is disabled for your license.");
      return;
    }

    const numericProjectId = Number(projectId);

    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
      toast.error("Please select a valid project before running LTE optimized prediction.");
      return;
    }

    setIsRunningLteOptimisedPrediction(true);
    stopLteOptimisedPredictionMonitoring(true);
    const loadingToastId = toast.loading("Starting optimised prediction...", {
      autoClose: false,
      closeOnClick: false,
      draggable: false,
    });
    lteOptimisedPredictionToastIdRef.current = loadingToastId;

    try {
      const selectedOperators = Array.isArray(lteOptimisedSelectedOperators)
        ? lteOptimisedSelectedOperators
        : [];
      const fallbackOperators = (Array.isArray(lteOptimisedOperatorOptions)
        ? lteOptimisedOperatorOptions
        : []
      )
        .map((opt) => String(opt?.value || "").trim().toLowerCase())
        .filter((value) => value && value !== "all");
      const effectiveOperators =
        selectedOperators.length > 0 ? selectedOperators : fallbackOperators;
      const selectedSitePredictionScenarioId = Number(sitePredictionScenarioId);
      const response = await predictionApi.runLteOptimisedPrediction({
        user_id: Number(user?.id) || 0,
        project_id: numericProjectId,
        region: lteRegion || undefined,
        country_code: lteCountryCode || undefined,
        grid_resolution: Number(lteGridSizeMeters) || 25,
        prediction_scope: ltePredictionScope === "hcell" ? "hcell" : "radius",
        cell_edge_rsrp_dbm:
          ltePredictionScope === "hcell"
            ? Number(ltePredictionCellEdgeDbm) || -110
            : undefined,
        // H-Cell solves each modified cell's own radius; this is only the
        // lower safety bound used if a link budget cannot be solved.
        radius:
          ltePredictionScope === "hcell"
            ? 100
            : Number(ltePredictionRadiusMeters) || 5000,
        operator: effectiveOperators.length > 0 ? effectiveOperators.join(",") : "all",
        operators: effectiveOperators,
        site_prediction_scenario_id:
          Number.isFinite(selectedSitePredictionScenarioId) && selectedSitePredictionScenarioId > 0
            ? selectedSitePredictionScenarioId
            : undefined,
        polygon_ids: activePolygonIdsParam,
      });

      const jobId = response?.job_id || response?.jobId;
      if (!jobId) {
        setIsRunningLteOptimisedPrediction(false);
        toast.update(loadingToastId, {
          render: "LTE optimized prediction started, but no job id was returned.",
          type: "warning",
          isLoading: false,
          autoClose: 6000,
          closeOnClick: true,
          draggable: true,
        });
        lteOptimisedPredictionToastIdRef.current = null;
        return;
      }

      lteOptimisedPredictionJobIdRef.current = jobId;
      console.info("[LTE_OPTIMISED_JOB]", {
        jobId,
        response,
      });
      toast.update(loadingToastId, {
        render: "Optimised prediction started...",
        isLoading: true,
        autoClose: false,
        closeOnClick: false,
        draggable: false,
      });

      await pollLteOptimisedPredictionStatus();
      lteOptimisedPredictionPollingRef.current = setInterval(() => {
        pollLteOptimisedPredictionStatus();
      }, 3000);
    } catch (error) {
      setIsRunningLteOptimisedPrediction(false);
      const failureMessage = error?.message || "Failed to start LTE optimized prediction.";
      if (lteOptimisedPredictionToastIdRef.current) {
        toast.update(lteOptimisedPredictionToastIdRef.current, {
          render: failureMessage,
          type: "error",
          isLoading: false,
          autoClose: 7000,
          closeOnClick: true,
          draggable: true,
        });
      } else {
        toast.error(failureMessage);
      }
      stopLteOptimisedPredictionMonitoring(false);
      lteOptimisedPredictionToastIdRef.current = null;
    }
  }, [
    canRunPrediction,
    projectId,
    lteGridSizeMeters,
    ltePredictionRadiusMeters,
    lteOptimisedSelectedOperators,
    lteOptimisedOperatorOptions,
    sitePredictionScenarioId,
    lteRegion,
    lteCountryCode,
    stopLteOptimisedPredictionMonitoring,
    pollLteOptimisedPredictionStatus,
    activePolygonIdsParam,
  ]);

  // Re-run the optimised prediction from the saved tilt recommendation at any
  // time (the prompt shown when the tilt run finishes is one-off).
  const handleRerunTiltRecommendationOptimised = useCallback(() => {
    const radiusMeters =
      Number(lteTiltRecommendationRadiusMeters) || LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.radiusMeters;
    const gridResolutionMeters =
      Number(lteTiltRecommendationGridResolutionMeters) ||
      LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.gridResolutionMeters;
    if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) {
      toast.error("Optimised prediction radius must be a positive number.");
      return;
    }
    if (!Number.isFinite(gridResolutionMeters) || gridResolutionMeters <= 0) {
      toast.error("Optimised prediction grid resolution must be a positive number.");
      return;
    }
    startLteRecommendationOptimisedPrediction({
      recommendationScenarioId: lastTiltRecommendationScenarioId || undefined,
      radiusMeters,
      gridResolutionMeters,
    });
  }, [
    lteTiltRecommendationRadiusMeters,
    lteTiltRecommendationGridResolutionMeters,
    lastTiltRecommendationScenarioId,
    startLteRecommendationOptimisedPrediction,
  ]);

  const handleRunLteTiltRecommendation = useCallback(async () => {
    if (!canRunPrediction) {
      toast.error("Prediction is disabled for your license.");
      return;
    }

    const numericProjectId = Number(projectId);
    const validSessionIds = (Array.isArray(sessionIds) ? sessionIds : [])
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0);

    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
      toast.error("Please select a valid project before running LTE tilt recommendation.");
      return;
    }

    setIsRunningLteTiltRecommendation(true);
    stopLteTiltRecommendationMonitoring(true);
    const loadingToastId = toast.loading("Starting tilt recommendation...", {
      autoClose: false,
      closeOnClick: false,
      draggable: false,
    });
    lteTiltRecommendationToastIdRef.current = loadingToastId;

    try {
      const response = await predictionApi.runLteTiltRecommendation({
        project_id: numericProjectId,
        region: lteRegion || undefined,
        country_code: lteCountryCode || undefined,
        session_ids: validSessionIds,
        operator: lteTiltRecommendationOperator,
        rsrp: lteTiltRecommendationRsrp,
        rsrq: lteTiltRecommendationRsrq,
        sinr: lteTiltRecommendationSinr,
        rsrp_weight: Number.isFinite(Number(lteTiltRecommendationRsrpWeight))
          ? Number(lteTiltRecommendationRsrpWeight)
          : 20,
        rsrq_weight: Number.isFinite(Number(lteTiltRecommendationRsrqWeight))
          ? Number(lteTiltRecommendationRsrqWeight)
          : 20,
        sinr_weight: Number.isFinite(Number(lteTiltRecommendationSinrWeight))
          ? Number(lteTiltRecommendationSinrWeight)
          : 60,
        validate_candidates: true,
        radius_m:
          Number(lteTiltRecommendationRadiusMeters) ||
          LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.radiusMeters,
        grid_resolution_m:
          Number(lteTiltRecommendationGridResolutionMeters) ||
          LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.gridResolutionMeters,
        n_workers: 3,
        impact_radius_m:
          Number(lteTiltRecommendationRadiusMeters) ||
          LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.radiusMeters,
        neighbor_site_count: 2,
        max_interference_sites: 10,
        candidate_workers: 2,
        coordinate_passes: 2,
        bad_grid_coverage_pct: 60,
        max_group_cells: 0,
        max_neighbors_per_update_cell: 2,
        etilt_candidate_max_delta_deg:
          Number(lteTiltRecommendationEtltCandidateMaxDeltaDeg) ||
          LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.etiltCandidateMaxDeltaDeg,
        azimuth_fallback_max_delta_deg:
          Number(lteTiltRecommendationAzimuthFallbackMaxDeltaDeg) ||
          LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.azimuthFallbackMaxDeltaDeg,
        azimuth_fallback_step_deg:
          Number(lteTiltRecommendationAzimuthFallbackStepDeg) ||
          LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.azimuthFallbackStepDeg,
        threshold_file: lteTiltRecommendationFile || undefined,
      });

      const jobId = response?.job_id || response?.jobId;
      if (!jobId) {
        setIsRunningLteTiltRecommendation(false);
        toast.update(loadingToastId, {
          render: "LTE tilt recommendation started, but no job id was returned.",
          type: "warning",
          isLoading: false,
          autoClose: 6000,
          closeOnClick: true,
          draggable: true,
        });
        lteTiltRecommendationToastIdRef.current = null;
        return;
      }

      lteTiltRecommendationJobIdRef.current = jobId;
      toast.update(loadingToastId, {
        render: "Tilt recommendation started...",
        isLoading: true,
        autoClose: false,
        closeOnClick: false,
        draggable: false,
      });

      await pollLteTiltRecommendationStatus();
      lteTiltRecommendationPollingRef.current = setInterval(() => {
        pollLteTiltRecommendationStatus();
      }, 3000);
    } catch (error) {
      setIsRunningLteTiltRecommendation(false);
      const failureMessage = error?.message || "Failed to start LTE tilt recommendation.";
      if (lteTiltRecommendationToastIdRef.current) {
        toast.update(lteTiltRecommendationToastIdRef.current, {
          render: failureMessage,
          type: "error",
          isLoading: false,
          autoClose: 7000,
          closeOnClick: true,
          draggable: true,
        });
      } else {
        toast.error(failureMessage);
      }
      stopLteTiltRecommendationMonitoring(false);
      lteTiltRecommendationToastIdRef.current = null;
    }
  }, [
    canRunPrediction,
    projectId,
    sessionIds,
    lteTiltRecommendationOperator,
    lteTiltRecommendationRsrp,
    lteTiltRecommendationRsrq,
    lteTiltRecommendationSinr,
    lteTiltRecommendationRsrpWeight,
    lteTiltRecommendationRsrqWeight,
    lteTiltRecommendationSinrWeight,
    lteTiltRecommendationRadiusMeters,
    lteTiltRecommendationGridResolutionMeters,
    lteTiltRecommendationEtltCandidateMaxDeltaDeg,
    lteTiltRecommendationAzimuthFallbackMaxDeltaDeg,
    lteTiltRecommendationAzimuthFallbackStepDeg,
    lteTiltRecommendationFile,
    lteRegion,
    lteCountryCode,
    stopLteTiltRecommendationMonitoring,
    pollLteTiltRecommendationStatus,
  ]);

  const pollPciOptimizationStatus = useCallback(async () => {
    const jobId = pciOptimizationJobIdRef.current;
    const toastId = pciOptimizationToastIdRef.current;

    if (!jobId || !toastId) return;

    try {
      const statusResponse = await predictionApi.getPciOptimizationStatus(jobId);
      const rawStatus = statusResponse?.status || statusResponse?.Status || "";
      const status = String(rawStatus).trim().toLowerCase();
      const progressText = statusResponse?.progress
        ? String(statusResponse.progress).trim()
        : "";

      setPciOptimizationLastStatus(status || "queued");

      if (["completed", "done", "success", "succeeded"].includes(status)) {
        stopPciOptimizationMonitoring(false);
        const resultResponse = await predictionApi.getPciOptimizationResult(jobId);
        setPciOptimizationResult(resultResponse);
        setIsRunningPciOptimization(false);
        const recommendationCount = Number(
          resultResponse?.summary?.recommendation_count ?? resultResponse?.recommendation_count,
        );
        const suffix = Number.isFinite(recommendationCount)
          ? ` (${recommendationCount} recommendations)`
          : "";
        toast.update(toastId, {
          render: `PCI optimisation completed${suffix}.`,
          type: "success",
          isLoading: false,
          autoClose: 5000,
          closeOnClick: true,
          draggable: true,
        });

        // Same auto-download UX as LTE tilt recommendation: fetch a fresh
        // copy through the job-scoped /download route instead of ever
        // touching the live server file directly.
        const excelPath = resultResponse?.excel_path ?? resultResponse?.summary?.excel_path;
        if (excelPath) {
          await predictionApi.downloadPciOptimizationReport(excelPath).catch((error) => {
            toast.error(error?.message || "PCI optimisation report download failed.");
          });
        } else {
          const excelError = resultResponse?.excel_error ?? resultResponse?.summary?.excel_error;
          if (excelError) {
            toast.warning(`PCI optimisation Excel report was not generated: ${excelError}`);
          }
        }

        pciOptimizationToastIdRef.current = null;
        return;
      }

      if (["failed", "error"].includes(status)) {
        stopPciOptimizationMonitoring(false);
        setIsRunningPciOptimization(false);
        const errorMessage =
          statusResponse?.error || statusResponse?.message || "PCI optimisation failed.";
        toast.update(toastId, {
          render: `PCI optimisation failed: ${errorMessage}`,
          type: "error",
          isLoading: false,
          autoClose: 7000,
          closeOnClick: true,
          draggable: true,
        });
        pciOptimizationToastIdRef.current = null;
        return;
      }

      const statusLabel = status ? status.toUpperCase() : "QUEUED";
      const liveMessage = progressText
        ? `PCI optimisation ${statusLabel}: ${progressText}`
        : `PCI optimisation ${statusLabel}...`;

      toast.update(toastId, {
        render: liveMessage,
        isLoading: true,
        autoClose: false,
        closeOnClick: false,
        draggable: false,
      });
    } catch (statusError) {
      const msg = statusError?.message || "Unable to fetch PCI optimisation status.";
      console.error("PCI optimisation status polling failed:", msg);
    }
  }, [stopPciOptimizationMonitoring]);

  const handleRunPciOptimization = useCallback(async () => {
    const numericProjectId = Number(pciOptimizationProjectId);
    if (!Number.isFinite(numericProjectId) || numericProjectId <= 0) {
      toast.error("Please enter a valid project id before running PCI optimisation.");
      return;
    }

    // Mod is optional -- an empty/cleared field correctly means "no Mod
    // rule checked", not an error that blocks the run. Only the backend's
    // actual valid values are ever sent; anything else (including a stray
    // 0 from Number("") on a blank field, or an out-of-range number) is
    // silently dropped instead of crashing the job with a ZeroDivisionError.
    const PCI_MOD_RULE_ALLOWED_VALUES = new Set([1, 3, 6, 7, 8, 9]);
    const parsedModRules = String(pciOptimizationModRules || "")
      .split(/[,\s]+/)
      .map((value) => value.trim())
      .filter((value) => value.length > 0)
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && PCI_MOD_RULE_ALLOWED_VALUES.has(value));

    const parsedSiteIds = String(pciOptimizationSiteIds || "")
      .split(/[,\s]+/)
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0);

    setIsRunningPciOptimization(true);
    setPciOptimizationResult(null);
    setPciOptimizationLastStatus("queued");
    stopPciOptimizationMonitoring(true);
    const loadingToastId = toast.loading("Starting PCI optimisation...", {
      autoClose: false,
      closeOnClick: false,
      draggable: false,
    });
    pciOptimizationToastIdRef.current = loadingToastId;

    try {
      const response = await predictionApi.runPciOptimization({
        project_id: numericProjectId,
        region: pciOptimizationRegion,
        operator: pciOptimizationOperator,
        primary_only: pciOptimizationPrimaryOnly,
        filter_sites_to_polygon: pciOptimizationFilterSitesToPolygon,
        filter_logs_to_polygon: pciOptimizationFilterLogsToPolygon,
        neighbor_distance_m: Number(pciOptimizationNeighborDistanceMeters) || 0,
        rules: {
          collision: pciOptimizationCollisionRule,
          confusion: pciOptimizationConfusionRule,
          mod: parsedModRules,
          grouped: pciOptimizationGroupedRule,
          co_centric: pciOptimizationCoCentricRule,
        },
        run_optimizer: pciOptimizationRunOptimizer,
        site_ids: parsedSiteIds,
        max_sites: Number(pciOptimizationMaxSites) || 0,
      });

      const jobId = response?.job_id || response?.jobId;
      if (!jobId) {
        setIsRunningPciOptimization(false);
        toast.update(loadingToastId, {
          render: "PCI optimisation started, but no job id was returned.",
          type: "warning",
          isLoading: false,
          autoClose: 6000,
          closeOnClick: true,
          draggable: true,
        });
        pciOptimizationToastIdRef.current = null;
        return;
      }

      pciOptimizationJobIdRef.current = jobId;
      setPciOptimizationLastStatus(
        String(response?.status || "queued").trim().toLowerCase() || "queued",
      );
      toast.update(loadingToastId, {
        render: `PCI optimisation queued. Job: ${jobId}. Monitoring progress...`,
        isLoading: true,
        autoClose: false,
        closeOnClick: false,
        draggable: false,
      });

      await pollPciOptimizationStatus();
      pciOptimizationPollingRef.current = setInterval(() => {
        pollPciOptimizationStatus();
      }, 3000);
    } catch (error) {
      setIsRunningPciOptimization(false);
      const failureMessage = error?.message || "Failed to start PCI optimisation.";
      if (pciOptimizationToastIdRef.current) {
        toast.update(pciOptimizationToastIdRef.current, {
          render: failureMessage,
          type: "error",
          isLoading: false,
          autoClose: 7000,
          closeOnClick: true,
          draggable: true,
        });
      } else {
        toast.error(failureMessage);
      }
      stopPciOptimizationMonitoring(false);
      pciOptimizationToastIdRef.current = null;
    }
  }, [
    pciOptimizationProjectId,
    pciOptimizationModRules,
    pciOptimizationSiteIds,
    pciOptimizationRegion,
    pciOptimizationOperator,
    pciOptimizationPrimaryOnly,
    pciOptimizationFilterSitesToPolygon,
    pciOptimizationFilterLogsToPolygon,
    pciOptimizationNeighborDistanceMeters,
    pciOptimizationCollisionRule,
    pciOptimizationConfusionRule,
    pciOptimizationGroupedRule,
    pciOptimizationCoCentricRule,
    pciOptimizationRunOptimizer,
    pciOptimizationMaxSites,
    stopPciOptimizationMonitoring,
    pollPciOptimizationStatus,
  ]);

  const selectedEnvironment = useMemo(() => {
    return dataFilters?.indoorOutdoor || [];
  }, [dataFilters?.indoorOutdoor]);

  const appFilterOptions = useMemo(() => {
    return accumulatedFilterOptions.apps
      .map((app) => String(app || "").trim())
      .filter(Boolean);
  }, [accumulatedFilterOptions.apps]);

  useEffect(() => {
    const selectedApps = Array.isArray(dataFilters?.apps) ? dataFilters.apps : [];
    if (selectedApps.length === 0 || appFilterOptions.length === 0) return;
    const available = new Set(appFilterOptions);
    const nextApps = selectedApps.filter((app) => available.has(app));
    if (nextApps.length === selectedApps.length) return;
    // L3DEBUG-START
    logL3ParentEffect("remove unavailable app filters", {
      selectedApps,
      appFilterOptions,
    }, nextApps);
    // L3DEBUG-END
    setDataFilters?.((prev) => ({
      ...prev,
      apps: nextApps,
    }));
  }, [appFilterOptions, dataFilters?.apps, setDataFilters]);

  const updateEnvironment = useCallback(
    (valueOrValues) => {
      setDataFilters?.((prev) => {
        if (Array.isArray(valueOrValues)) {
          return { ...prev, indoorOutdoor: valueOrValues };
        }
        return {
          ...prev,
          indoorOutdoor: valueOrValues === "all" ? [] : [valueOrValues],
        };
      });
    },
    [setDataFilters],
  );

  return (
    <>
      <div
        className="relative h-full z-20 shrink-0 overflow-hidden transition-[width] duration-200 ease-out"
        style={sidebarShellStyle}
      >
        {open && (
          <Rnd
            disableDragging
            size={{ width: sidebarWidth, height: "100%" }}
            position={{ x: 0, y: 0 }}
            minWidth={280}
            maxWidth={620}
            enableResizing={{
              right: true,
              left: false,
              top: false,
              bottom: false,
              topRight: false,
              bottomRight: false,
              topLeft: false,
              bottomLeft: false,
            }}
            onResize={(event, direction, ref) => {
              setSidebarWidth(ref.offsetWidth);
            }}
            onResizeStop={(event, direction, ref) => {
              setSidebarWidth(ref.offsetWidth);
            }}
            className="h-full border-r border-slate-800 bg-slate-950 text-white overflow-hidden flex flex-col"
            style={sidebarPanelStyle}
            resizeHandleClasses={{
              right: "group/sidebar-resize-handle",
            }}
            resizeHandleStyles={{
              right: {
                width: "10px",
                right: "-5px",
                cursor: "col-resize",
              },
            }}
          >
            <div className="h-full min-h-0 flex flex-col">
              
              <div className="flex items-center justify-end  bg-slate-950 shrink-0">
                <button
                  className="p-1.5 rounded-md hover:bg-slate-800 transition-colors"
                  onClick={() => onOpenChange?.(false)}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Scrollable Content */}
              <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
              {/* Current View Info */}
              {(projectId || sessionIds?.length > 0) && (
                <div className="bg-slate-800/50 rounded-lg text-xs border border-slate-700/50 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowCurrentViewInfo((prev) => !prev)}
                    className="w-full flex items-center justify-between px-2.5 py-2 text-left hover:bg-slate-700/30 transition-colors"
                  >
                    <span className="text-slate-200 font-medium">Sessions</span>
                    {showCurrentViewInfo ? (
                      <ChevronDown className="h-4 w-4 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    )}
                  </button>

                  {showCurrentViewInfo && (
                    <div className="px-2.5 pb-2.5 space-y-1 border-t border-slate-700/50">
                      {projectId && <InfoBadge label="Project" value={projectId} />}
                      {sessionIds?.length > 0 && (
                        <div className="text-xs">
                          <div className="text-slate-500 mb-1">Sessions</div>
                          <div className="bg-slate-900/60 border border-slate-700 rounded p-1.5 max-h-20 overflow-y-auto text-green-400 break-all">
                            {sessionIds.join(", ")}
                          </div>
                        </div>
                      )}
                      <div className="pt-1 space-y-2">
                        {isEditingSessions ? (
                          <>
                            <Input
                              value={sessionInputValue}
                              onChange={(e) => {
                                setSessionInputValue(e.target.value);
                                setSessionSaveError("");
                              }}
                              placeholder="Enter session ids: 1001,1002"
                              className="h-8 bg-slate-900 border-slate-700 text-xs text-white"
                              disabled={isSavingSessions}
                            />
                            <div className="grid grid-cols-2 gap-2">
                              <Button
                                type="button"
                                size="sm"
                                className="h-8 min-w-0 justify-center gap-1.5 px-2 text-xs bg-blue-600 hover:bg-blue-500"
                                disabled={isSavingSessions}
                                onClick={async () => {
                                  const nextSessionIds = String(sessionInputValue || "")
                                    .split(/[;,|]/)
                                    .map((id) => id.trim())
                                    .filter(Boolean);
                                  setIsSavingSessions(true);
                                  setSessionSaveError("");
                                  try {
                                    const saved = await onSessionIdsChange?.(nextSessionIds);
                                    if (saved !== false) setIsEditingSessions(false);
                                    else setSessionSaveError("Could not save sessions. Your draft is still available to retry.");
                                  } catch (error) {
                                    setSessionSaveError(error?.message || "Could not save sessions. Your draft is still available to retry.");
                                  } finally {
                                    setIsSavingSessions(false);
                                  }
                                }}
                              >
                                <Check className="h-3.5 w-3.5 shrink-0" />
                                {isSavingSessions ? "Saving…" : "Save"}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-8 min-w-0 justify-center gap-1.5 px-2 text-xs border-slate-600 bg-slate-900/70 text-slate-200 hover:bg-slate-800 hover:text-white"
                                disabled={isSavingSessions}
                                onClick={() => {
                                  setSessionSaveError("");
                                  setSessionInputValue(
                                    Array.isArray(sessionIds) ? sessionIds.join(", ") : "",
                                  );
                                  setIsEditingSessions(false);
                                }}
                              >
                                <X className="h-3.5 w-3.5 shrink-0" />
                                Cancel
                              </Button>
                            </div>
                            {sessionSaveError && (
                              <p role="alert" className="text-xs text-red-300">{sessionSaveError}</p>
                            )}
                          </>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs bg-slate-800 border border-slate-600 text-slate-100 hover:bg-slate-700"
                            onClick={() => setIsEditingSessions(true)}
                          >
                            Add / Edit Sessions
                          </Button>
                        )}
                      </div>
                      {enableGrid && (
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <InfoBadge
                            label="Grid Cells"
                            value={gridAggregationSummary?.populatedCells ?? 0}
                            color="cyan"
                          />
                          <InfoBadge
                            label="Log Size"
                            value={`${Number(logSizeMeters) || 25}m`}
                            color="teal"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-700/60 bg-slate-900/70 p-1">
                <button
                  type="button"
                  onClick={() => setActiveSidebarTab("filter")}
                  className={`h-8 rounded-md text-xs font-semibold transition-colors ${
                    activeSidebarTab === "filter"
                      ? "bg-blue-600 text-white"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  Filter
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSidebarTab("raster")}
                  className={`h-8 rounded-md text-xs font-semibold transition-colors ${
                    activeSidebarTab === "raster"
                      ? "bg-blue-600 text-white"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  Raster
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSidebarTab("optimisation")}
                  className={`h-8 rounded-md text-xs font-semibold transition-colors ${
                    activeSidebarTab === "optimisation"
                      ? "bg-blue-600 text-white"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  Optimisation
                </button>
              </div>

              {(activeSidebarTab === "filter" || activeSidebarTab === "raster") && (
                <>
              {activeSidebarTab === "filter" && (
              <CollapsibleSection
                title="Data Layer"
                icon={Database}
                defaultOpen={true}
              >
                <ToggleRow
                  label="Log View"
                  checked={enableDataToggle}
                  onChange={setEnableDataToggle}
                  useSwitch={true}
                />

                
            <ToggleRow
              label="Secondary Logs"
              description={
                sessionNeighborLoading
                  ? "Checking data..."
                  : neighborLogsAvailable
                    ? undefined
                    : "No secondary logs available"
              }
              checked={Boolean(showSessionNeighbors)}
              onChange={(checked) => {
                if (colorBy === "mac_detail") return;
                if (!neighborLogsAvailable) return;
                setShowSessionNeighbors?.(checked);
              }}
              disabled={
                colorBy === "mac_detail" || !neighborLogsAvailable || sessionNeighborLoading
              }
              useSwitch={true}
            />

            <ToggleRow
              label="Insights"
              description={insightsLoading ? "Loading insights..." : "Show upload insights on the map"}
              checked={Boolean(showInsights)}
              onChange={setShowInsights}
              useSwitch={true}
            />

            <ToggleRow
              label="Show Hotspot"
              description={hotspotsLoading
                ? "Loading hotspots..."
                : hotspotsError
                  ? `Could not load hotspots: ${hotspotsError}`
                  : showHotspots
                    ? hotspotCount > 0
                      ? `${hotspotCount} hotspot${hotspotCount === 1 ? "" : "s"} shown on the map`
                      : "No hotspots saved for this project"
                    : "Show saved hotspot symbols and details"}
              checked={Boolean(showHotspots)}
              onChange={setShowHotspots}
              disabled={!projectId}
              useSwitch={true}
            />

            <ToggleRow
              label="Buildings"
              checked={Boolean(showPolygons && polygonSource === "save")}
              onChange={(checked) => {
                if (checked) {
                  if (enableGrid) {
                    setEnableGrid?.(false);
                  }
                  setShowPolygons?.(true);
                  setPolygonSource?.("save");
                  return;
                }
                setShowPolygons?.(false);
                setPolygonSource?.(buildingBorderEnabled ? "save" : "map");
              }}
              useSwitch={true}
            />

            <div className={clutterSetupLocked ? "pointer-events-none select-none opacity-50 blur-[1px]" : ""}>
            <ToggleRow
              label="Clutter Tiles"
              description={
                !clutterTilesAvailable
                  ? "Temporarily unavailable"
                  : !canLoadClutterTiles
                  ? projectId
                    ? "The selected project has an invalid ID"
                    : "Open a project to enable clutter tiles"
                  : clutterTileLoading
                    ? clutterTileCount > 0
                      ? `${clutterTileCount.toLocaleString()} clutter tiles shown; loading more...`
                      : "Loading project clutter tiles..."
                    : clutterTileError
                      ? `Error: ${clutterTileError}`
                      : clutterTilesHaveMore
                        ? `${clutterTileCount.toLocaleString()} clutter tiles loaded; more available`
                        : clutterTileCount > 0
                          ? `${clutterTileCount.toLocaleString()} clutter tiles loaded`
                          : "Show classified clutter tiles across the project"
              }
              checked={Boolean(showClutterTiles)}
              onChange={setShowClutterTiles}
              disabled={!clutterTilesAvailable || !canLoadClutterTiles || clutterSetupLocked}
              useSwitch={true}
            />
            </div>
            {clutterSetupLocked && (
              <div className="pb-1 text-xs text-amber-300/90">
                Clutter is still processing. Available when setup finishes.
              </div>
            )}
            {!clutterSetupLocked && clutterSetupIncomplete && (
              <div className="pb-1 text-xs text-amber-300/90">
                {clutterSetupIncomplete === "cancelled"
                  ? "Project setup was cancelled, so clutter tiles may be missing."
                  : "Project setup did not finish, so clutter tiles may be missing."}
              </div>
            )}

            <div className={`rounded-lg border border-slate-700/60 bg-slate-900/40 p-2 ${buildingsSetupLocked ? "pointer-events-none select-none opacity-50" : ""}`}>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-300">Real Source Layers</span>
                <span className="text-[10px] text-slate-500">
                  {sourceGeometryLoading
                    ? sourceGeometryCount > 0
                      ? `${sourceGeometryCount.toLocaleString()} loaded`
                      : "Loading"
                    : sourceGeometryError
                      ? "Error"
                      : sourceGeometryHasMore
                        ? `${sourceGeometryCount.toLocaleString()}+`
                        : sourceGeometryCount > 0
                          ? sourceGeometryCount.toLocaleString()
                          : ""}
                </span>
              </div>
              {sourceGeometryError && (
                <div className="mb-1.5 text-[11px] text-rose-300">
                  {sourceGeometryError}
                </div>
              )}
              {[
                ["buildings", "Buildings"],
                ["roads", "Roads"],
                ["highways", "Highways"],
                ["railways", "Railways"],
                ["water", "Water"],
              ].map(([key, label]) => (
                <ToggleRow
                  key={key}
                  label={label}
                  checked={Boolean(sourceGeometryLayers?.[key])}
                  onChange={(checked) =>
                    setSourceGeometryLayers?.((current) => ({
                      ...(current || {}),
                      [key]: checked,
                    }))
                  }
                  disabled={!projectId || buildingsSetupLocked}
                  useSwitch={true}
                />
              ))}
              {buildingsSetupLocked && (
                <div className="mt-1 text-[11px] text-amber-300/90">
                  Still processing. Available when setup finishes.
                </div>
              )}
            </div>

            {Boolean(deltaGridApiState?.gridVisible) && ( 
              <ToggleRow
                label="Border"
                description="Color building edges from the stored grid under each edge"
                checked={Boolean(buildingBorderEnabled)}
                onChange={(checked) => {
                  setBuildingBorderEnabled?.(checked);
                  if (checked) setPolygonSource?.("save");
                  if (!checked && !showPolygons) setPolygonSource?.("map");
                }}
                useSwitch={true}
              />
            )}

            <ToggleRow
              label="Edit Polygon"
              description="Enable drag and reshape for the map boundary polygon"
              checked={Boolean(projectPolygonEditEnabled)}
              onChange={setProjectPolygonEditEnabled}
              useSwitch={true}
            />

            {Boolean(projectPolygonEditEnabled && editedProjectPolygonCount > 0) && (
              <div className="mt-2 rounded-lg border border-blue-500/30 bg-blue-950/25 p-2">
                <div className="text-xs font-medium text-blue-100">
                  {editedProjectPolygonCount} polygon{editedProjectPolygonCount === 1 ? "" : "s"} edited
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={onSaveEditedProjectPolygons}
                    disabled={isSavingEditedProjectPolygons}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-md bg-blue-600 px-2 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {isSavingEditedProjectPolygons ? "Saving" : "Save"}
                  </button>
                  <button
                    type="button"
                    onClick={onDiscardEditedProjectPolygons}
                    disabled={isSavingEditedProjectPolygons}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-md border border-slate-600 bg-slate-900 px-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <X className="h-3.5 w-3.5" />
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {Boolean(canSaveDrawnPolygonToProject) && (
              <div className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-950/25 p-2">
                <div className="text-xs font-medium text-emerald-100">
                  Drawn shape ready
                </div>
                <Input
                  value={newProjectPolygonName}
                  onChange={(e) => setNewProjectPolygonName?.(e.target.value)}
                  placeholder="Shape name"
                  className="mt-2 h-8 border-slate-700 bg-slate-900 text-xs text-white placeholder:text-slate-500"
                />
                <button
                  type="button"
                  onClick={onSaveDrawnPolygonToProject}
                  disabled={isSavingProjectPolygon || !newProjectPolygonName.trim()}
                  className="mt-2 inline-flex h-8 w-full items-center justify-center gap-1 rounded-md bg-emerald-600 px-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Check className="h-3.5 w-3.5" />
                  {isSavingProjectPolygon ? "Saving" : "Save Shape"}
                </button>
              </div>
            )}

            <ToggleRow
              label="Area Zone"
              checked={Boolean(areaEnabled)}
              onChange={(checked) => {
                if (checked) {
                  areaZoneAvailabilityToastPendingRef.current = true;
                  toast.info("Checking area zone availability...");
                } else {
                  areaZoneAvailabilityToastPendingRef.current = false;
                  toast.info("Area zones hidden.");
                }
                setAreaEnabled?.(checked);
              }}
              useSwitch={true}
            />
            {/* yaha pe hum sub session ko toggle kar rahe hai */}
            <ToggleRow    
                  label="Sub Sessions"
                  checked={Boolean(showSubSession)}
                  onChange={(checked) => {
                    if (checked) {
                      subSessionAvailabilityToastPendingRef.current = true;
                      toast.info("Checking sub-session availability...");
                    } else {
                      subSessionAvailabilityToastPendingRef.current = false;
                      toast.info("Sub sessions hidden.");
                    }
                    setShowSubSession?.(checked);
                  }}
                  useSwitch={true}
                />

                {showSubSession && (
                  <div className="rounded-lg border border-slate-700 bg-slate-900/40 p-2">
                    <div className="mb-2 text-xs font-medium text-slate-300">
                      Sub-Session Type
                    </div>
                    <SegmentedControl
                      value={subSessionTypeFilter}
                      onChange={(value) => setSubSessionTypeFilter?.(value)}
                      options={[
                        { value: "all", label: "All" },
                        { value: "CS", label: "CS only" },
                        { value: "PS", label: "PS only" },
                      ]}
                    />
                  </div>
                )}

                  <>
                    <ToggleRow
                      label="Grid View"
                      description="Aggregate logs into threshold-colored cells"
                      checked={Boolean(enableGrid)}
                      onChange={(checked) => {
                        if (checked) setEnableDataToggle?.(true);
                        setEnableGrid?.(checked);
                      }}
                      disabled={!canEnableGridView}
                      useSwitch={true}
                    />

                    {enableGrid && (
                      <div className="rounded-lg border border-cyan-700/40 bg-cyan-950/20 p-2 text-xs space-y-2">
                        <SelectRow
                          label="Grid Aggregate"
                          value={normalizedLteGridAggregationMethod}
                          onChange={handleLteGridAggregationMethodChange}
                          options={[
                            { value: "median", label: "Median" },
                            { value: "mean", label: "Mean" },
                            { value: "min", label: "Min" },
                            { value: "max", label: "Max" },
                          ]}
                          placeholder="Select grid aggregate"
                        />

                        <div className="rounded-lg bg-slate-900/40 p-2">
                          <div className="flex items-center justify-between text-xs mb-2">
                            <span className="text-slate-400">Log Grid Size</span>
                            {logGridDirty && (
                              <button
                                type="button"
                                onClick={() => onSaveLogGridSize?.(logGridDraft)}
                                disabled={logGridSaving}
                                className="px-2 py-0.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {logGridSaving ? "Saving…" : "Save"}
                              </button>
                            )}
                          </div>
                          <ThresholdInput
                            value={Number(logGridDraft) || 25}
                            onChange={(next) => setLogGridDraft(Math.round(next))}
                            min={5}
                            max={1000}
                            step={5}
                            unit="m"
                          />
                        </div>
                      </div>
                    )}
                  </>

                <ToggleRow
                  label="Sites"
                  checked={enableSiteToggle}
                  onChange={handleSiteToggleChange}
                  disabled={!hasValidProjectId}
                  useSwitch={true}
                />

                {enableSiteToggle && (
                  <div className="rounded-lg border border-slate-700 bg-slate-900/40 p-2">
                    <div className="grid grid-cols-2 gap-2">
                      <ToggleRow
                        label="Site"
                        checked={Boolean(showSiteMarkers)}
                        onChange={setShowSiteMarkers}
                        disabled={!hasValidProjectId}
                        useSwitch={true}
                      />
                      <ToggleRow
                        label="Sector"
                        checked={Boolean(showSiteSectors)}
                        onChange={setShowSiteSectors}
                        disabled={!hasValidProjectId}
                        useSwitch={true}
                      />
                    </div>
                  </div>
                )}

                

                <ToggleRow
                  label="Metric Labels"
                  description="Show selected KPI value beside each log"
                  checked={Boolean(showMetricLabels)}
                  onChange={setShowMetricLabels}
                  useSwitch={true}
                />

                <SelectRow
                  label="Overlapping Logs"
                  value={ui?.overlapDrawOrder || "original"}
                  onChange={(value) => onUIChange?.({ overlapDrawOrder: value })}
                  options={[
                    { value: "original", label: "Original order" },
                    { value: "highest_metric", label: "Highest KPI on top" },
                    { value: "lowest_metric", label: "Lowest KPI on top" },
                  ]}
                  placeholder="Choose top log"
                  disabled={!enableDataToggle}
                />
          </CollapsibleSection>
              )}

          {activeSidebarTab === "raster" && (
          <CollapsibleSection
            title="Raster"
            icon={Grid3X3}
            defaultOpen={true}
            badge={activeDataFiltersCount > 0 ? activeDataFiltersCount : null}
          >
            {shouldShowMetricSelector ? (
              <div className="space-y-3">
                 <span className="text-xs text-slate-400">KPI Filters</span>

                <SelectRow
                  label={colorBy === "mac_detail" ? "L3 KPIs" : undefined}
                  value={metric}
                  onChange={setMetric}
                  options={colorBy === "mac_detail" ? macDetailMetricOptions : metricOptions}
                  searchable={true}
                  placeholder={
                    colorBy === "mac_detail" ? "Select L3 KPI" : "Select metric"
                  }
                />

                {colorBy !== "mac_detail" && String(metric || "").toLowerCase() === "dominance" && (
                  <div className="border border-slate-700/50 rounded-lg p-2.5 bg-slate-900/40 space-y-3">
                    <div className="text-xs font-semibold text-amber-300">
                      Dominance Analysis
                    </div>
                    {loading ? (
                      <div className="flex items-center gap-2 text-xs text-slate-300">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        Loading dominance analysis...
                      </div>
                    ) : (
                      <>
                        <div className="space-y-2">
                          <Label className="text-xs text-slate-400">
                            Range Mask (±dB)
                          </Label>
                          <Input
                            type="number"
                            value={dominanceThreshold ?? 6}
                            min={0}
                            disabled={!supportsSessionFilters}
                            onChange={(e) => {
                              const parsed = Number(e.target.value);
                              if (Number.isFinite(parsed)) {
                                setDominanceThreshold(Math.max(0, parsed));
                              }
                            }}
                            className="bg-slate-800 border-slate-600 text-white h-8 text-sm"
                          />
                          <p className="text-[10px] text-slate-500 italic">
                            Showing logs with anchor within{" "}
                            {-Math.abs(Number(dominanceThreshold ?? 6))} to{" "}
                            {Math.abs(Number(dominanceThreshold ?? 6))} dB. Colors reflect the count
                            of overlapping signals.
                          </p>
                          {!supportsSessionFilters && (
                            <p className="text-[10px] text-amber-400">
                              Available only in Data Layer sample mode.
                            </p>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {colorBy !== "mac_detail" && String(metric || "").toLowerCase() === "coverage_violation" && (
                  <div className="border border-slate-700/50 rounded-lg p-2.5 bg-slate-900/40 space-y-3">
                    <div className="text-xs font-semibold text-amber-300">
                      Coverage Violation
                    </div>
                    {loading ? (
                      <div className="flex items-center gap-2 text-xs text-slate-300">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        Loading coverage violation...
                      </div>
                    ) : (
                      <>
                        <div className="space-y-2">
                          <Label className="text-xs text-slate-400">
                            Range Start (Negative dB)
                          </Label>
                          <Input
                            type="number"
                            value={coverageViolationThreshold ?? -10}
                            max={0}
                            disabled={!supportsSessionFilters}
                            onChange={(e) => {
                              const parsed = Number(e.target.value);
                              if (Number.isFinite(parsed)) {
                                setCoverageViolationThreshold?.(Math.min(0, parsed));
                              }
                            }}
                            className="bg-slate-800 border-slate-600 text-white h-8 text-sm"
                          />
                          <p className="text-[10px] text-slate-500 italic">
                            Showing logs with neighbors between{" "}
                            {Number(coverageViolationThreshold ?? -10)} dB and 0 dB relative to
                            primary. Colors reflect count of signals.
                          </p>
                          {!supportsSessionFilters && (
                            <p className="text-[10px] text-amber-400">
                              Available only in Data Layer sample mode.
                            </p>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                <SelectRow
                  label="Color By"
                  value={colorBy || "metric"}
                  onChange={handleColorByChange}
                  options={colorOptions}
                  placeholder="Select color scheme"
                  disabled={!enableDataToggle}
                />

                <div className="border-t border-slate-700/50 pt-3">
                  <div className="flex items-center justify-between mb-2">
                   
                    {activeDataFiltersCount > 0 && (
                      <button
                        onClick={clearAllDataFilters}
                        className="text-[10px] text-blue-400 hover:underline"
                      >
                        Clear All
                      </button>
                    )}
                  </div>

                  <div className="space-y-2">
                    <MultiSelectRow
                      label="Provider"
                      values={dataFilters?.providers || []}
                      onChange={(v) => updateDataFilter("providers", v)}
                      options={[
                        { value: "all", label: "All Providers" },
                        ...(accumulatedFilterOptions.providers.map((p) => ({
                          value: p,
                          label: p,
                        }))),
                      ]}
                      placeholder="All Providers"
                      disabled={!enableDataToggle}
                    />

                    <MultiSelectRow
                      label="Band"
                      values={dataFilters?.bands || []}
                      onChange={(v) => updateDataFilter("bands", v)}
                      options={[
                        { value: "all", label: "All Bands" },
                        ...(accumulatedFilterOptions.bands.map((b) => ({
                          value: b,
                          label: b,
                        }))),
                      ]}
                      placeholder="All Bands"
                      disabled={!enableDataToggle}
                    />

                    <MultiSelectRow
                      label="Technology"
                      values={dataFilters?.technologies || []}
                      onChange={handleStoredGridTechnologyChange}
                      options={[
                        { value: "all", label: "All Technologies" },
                        ...([...new Set([
                          ...(availableFilterOptions?.technologies || []),
                          ...(dataFilters?.technologies || []),
                        ])].map((technology) => ({
                          value: technology,
                          label: technology,
                        }))),
                      ]}
                      placeholder="All Technologies"
                      disabled={!enableDataToggle}
                    />

                    <MultiSelectRow
                      label="Cell ID"
                      values={dataFilters?.cellIds || []}
                      onChange={(v) => updateDataFilter("cellIds", v)}
                      options={[
                        { value: "all", label: "All Cell IDs" },
                        ...(accumulatedFilterOptions.cellIds.map((cellId) => ({
                          value: cellId,
                          label: cellId,
                        }))),
                      ]}
                      placeholder="All Cell IDs"
                      disabled={!enableDataToggle}
                    />

                    <MultiSelectRow
                      label="Node ID"
                      values={dataFilters?.nodeIds || []}
                      onChange={(v) => updateDataFilter("nodeIds", v)}
                      options={[
                        { value: "all", label: "All Node IDs" },
                        ...(accumulatedFilterOptions.nodeIds.map((nodeId) => ({
                          value: nodeId,
                          label: nodeId,
                        }))),
                      ]}
                      placeholder="All Node IDs"
                      disabled={!enableDataToggle}
                    />

                  </div>
                </div>

                <div className="border border-slate-700/50 rounded-lg p-2.5 bg-slate-900/40 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">Site</span>
                    {activeSiteFiltersCount > 0 && (
                      <button
                        onClick={clearAllSiteFilters}
                        className="text-[10px] text-blue-400 hover:underline"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  <MultiSelectRow
                    label="Technology"
                    values={siteFilters?.technologies || []}
                    onChange={handleStoredGridTechnologyChange}
                    options={[
                      { value: "all", label: "All Technologies" },
                      ...([...new Set([
                        ...(siteFilterOptions?.technologies || []),
                        ...(siteFilters?.technologies || []),
                      ].map(getTechnologyFamily))].map((technology) => ({
                        value: technology,
                        label: technology,
                      }))),
                    ]}
                    placeholder="All Technologies"
                    disabled={!enableSiteToggle || !hasValidProjectId}
                  />

                  <MultiSelectRow
                    label="Operator"
                    values={siteFilters?.operators || []}
                    onChange={(v) => updateSiteFilter("operators", v)}
                    options={[
                      { value: "all", label: "All Operators" },
                      ...((siteFilterOptions?.operators || []).map((item) => ({
                        value: item,
                        label: item,
                      }))),
                    ]}
                    placeholder="All Operators"
                    disabled={!enableSiteToggle || !hasValidProjectId}
                  />

                  <MultiSelectRow
                    label="Band"
                    values={siteFilters?.bands || []}
                    onChange={(v) => updateSiteFilter("bands", v)}
                    options={[
                      { value: "all", label: "All Bands" },
                      ...((siteFilterOptions?.bands || []).map((item) => ({
                        value: item,
                        label: item,
                      }))),
                    ]}
                    placeholder="All Bands"
                    disabled={!enableSiteToggle || !hasValidProjectId}
                  />

                  <MultiSelectRow
                    label="PCI"
                    values={siteFilters?.pcis || []}
                    onChange={(v) => updateSiteFilter("pcis", v)}
                    options={[
                      { value: "all", label: "All PCIs" },
                      ...((siteFilterOptions?.pcis || []).map((item) => ({
                        value: item,
                        label: item,
                      }))),
                    ]}
                    placeholder="All PCIs"
                    disabled={!enableSiteToggle || !hasValidProjectId}
                  />
                </div>
                
                <MultiSelectRow
                  label="Environment"
                  values={selectedEnvironment}
                  onChange={updateEnvironment}
                  disabled={!enableDataToggle}
                  options={[
                    { value: "all", label: "All" },
                    { value: "Indoor", label: "Indoor" },
                    { value: "Outdoor", label: "Outdoor" },
                  ]}
                  placeholder="All"
                  className="pt-1"
                />

                {activeDataFiltersCount > 0 && (
                  <div className="mt-1 p-2 bg-blue-900/20 border border-blue-700/50 rounded text-xs text-blue-300">
                    Filters active: {activeDataFiltersCount}
                  </div>
                )}

              </div>
            ) : (
              <p className="text-[11px] text-slate-400 pt-1">
                Enable Data, Sites prediction, Stored Grid, or Polygons to configure Raster KPI.
              </p>
            )}
          </CollapsibleSection>
          )}
          {activeSidebarTab === "raster" && (
            <CollapsibleSection
              title="App"
              icon={Smartphone}
              defaultOpen={false}
              badge={activeAppFiltersCount > 0 ? activeAppFiltersCount : null}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs text-slate-400">
                    All Available Apps
                  </Label>
                  {activeAppFiltersCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDataFilters?.((prev) => ({
                          ...prev,
                          apps: [],
                        }))
                      }
                      className="text-[10px] text-blue-400 hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {appFilterOptions.length > 0 ? (
                  <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                    {appFilterOptions.map((appName) => {
                      const checked = Boolean(dataFilters?.apps?.includes(appName));
                      return (
                        <label
                          key={appName}
                          className={`flex items-center gap-2 rounded px-1.5 py-1 text-xs text-slate-200 ${
                            enableDataToggle
                              ? "cursor-pointer hover:bg-slate-800/70"
                              : "opacity-50"
                          }`}
                        >
                          <Checkbox
                            checked={checked}
                            disabled={!enableDataToggle}
                            onChange={(nextChecked) =>
                              toggleAppFilter(appName, nextChecked)
                            }
                          />
                          <span className="min-w-0 flex-1 truncate" title={appName}>
                            {appName}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-500">
                    No app names found in loaded logs.
                  </div>
                )}
              </div>
            </CollapsibleSection>
          )}
          {activeSidebarTab === "filter" && (
          <CollapsibleSection
            title="Mobility"
            icon={ArrowLeftRight}
            badge={
              (techHandover ? (technologyTransitions?.length || 0) : 0) +
              (bandHandover ? (bandTransitions?.length || 0) : 0) +
              (pciHandover ? (pciTransitions?.length || 0) : 0)
            }
          >
            {/* Tech Handover */}
            <ToggleRow
              label="Tech Handovers"
              description="Technology change points"
              checked={techHandover}
              onChange={setTechHandover}
              useSwitch={true}
            />
            {techHandover && technologyTransitions?.length > 0 && (
              <div className="bg-slate-800/50 rounded p-2 text-xs mb-2">
                <InfoBadge
                  label="Count"
                  value={technologyTransitions.length}
                  color="blue"
                />
              </div>
            )}

            {/* Band Handover */}
            <ToggleRow
              label="Band Handovers"
              description="Frequency band changes"
              checked={bandHandover}
              onChange={setBandHandover}
              useSwitch={true}
            />
            {bandHandover && bandTransitions?.length > 0 && (
              <div className="bg-slate-800/50 rounded p-2 text-xs mb-2">
                <InfoBadge
                  label="Count"
                  value={bandTransitions.length}
                  color="green"
                />
              </div>
            )}

            {/* PCI Handover */}
            <ToggleRow
              label="PCI Handovers"
              description="PCI changes"
              checked={pciHandover}
              onChange={setPciHandover}
              useSwitch={true}
            />
            {pciHandover && pciTransitions?.length > 0 && (
              <div className="bg-slate-800/50 rounded p-2 text-xs">
                <InfoBadge
                  label="Count"
                  value={pciTransitions.length}
                  color="orange"
                />
              </div>
            )}
          </CollapsibleSection>
          )}

              </>
              )}

          {activeSidebarTab === "optimisation" && (
            <>
          {activeSidebarTab === "optimisation" && (
          <CollapsibleSection title="Prediction" icon={Radio}>
            {(enableSiteToggle || Boolean(deltaGridApiState?.gridVisible)) && (
              <SegmentedControl
                value={enableSiteToggle
                  ? String(sitePredictionVersion || "original").trim().toLowerCase()
                  : normalizedStoredGridVersion}
                onChange={handleSitePredictionVersionChange}
                options={[
                  { value: "original", label: "Baseline" },
                  { value: "updated", label: "Optimized" },
                  { value: "delta", label: "Delta" },
                ]}
              />
            )}
            {enableSiteToggle && (
              <>
                
                <div className="mt-3 pt-3 border-t border-slate-700/50 space-y-2">
                  

                  {lteGridAvailable ? (
                    <>
                      {!isCellMode && (
                        <div className="pt-1 bg-slate-800/50 rounded-lg p-2">
                          <div className="flex items-center justify-between text-xs mb-2">
                            <span className="text-slate-400">Grid Size</span>
                          </div>
                          <ThresholdInput
                            value={Number(lteGridSizeMeters) || 50}
                            onChange={(next) =>
                              setLteGridSizeMeters?.(Math.round(next))
                            }
                            min={5}
                            max={500}
                            step={5}
                            unit="m"
                          />
                        </div>
                      )}

                      <SelectRow
                        label="Aggregation"
                        value={normalizedLteGridAggregationMethod}
                        onChange={handleLteGridAggregationMethodChange}
                        options={[
                          { value: "median", label: "Median" },
                          { value: "mean", label: "Mean" },
                          { value: "min", label: "Min" },
                          { value: "max", label: "Max" },
                        ]}
                        placeholder="Select aggregation"
                      />
                      <p className="text-[10px] text-slate-500">
                        Controls all selected sectors and the stored grid aggregate.
                      </p>
                    </>
                  ) : (
                    <p className="text-[10px] text-slate-400">
                      Select any site or sector prediction first.
                    </p>
                  )}

                  {enableSiteToggle && (
                    <div className="pt-1 bg-slate-800/50 rounded-lg p-2 space-y-2">
                      <span className="text-xs text-slate-400">Sector Grid</span>
                      {loadedSectorGridOptions.length === 0 ? (
                        <p className="text-[10px] text-slate-400">
                          Click a sector triangle on the map to manage its grid settings.
                        </p>
                      ) : (
                        <ToggleRow
                          label="All Sector Grids"
                          description={
                            allSectorGridsEnabled
                              ? "All loaded sectors are included"
                              : "All loaded sectors are excluded"
                          }
                          checked={allSectorGridsEnabled}
                          onChange={handleAllSectorGridsToggle}
                          useSwitch={true}
                        />
                      )}
                    </div>
                  )}

                  {isCellMode && (
                    <div className="pt-1 bg-slate-800/50 rounded-lg p-2 space-y-2">
                      {isBaselineCellMode && canRunPrediction && (
                        <div className="pt-1 bg-slate-900/40 rounded-lg p-2 space-y-2">
                          <Label className="text-xs font-semibold text-blue-400 flex items-center gap-1">
                            <Radio className="w-3 h-3" /> Baseline Prediction
                          </Label>

                          <SelectRow
                            label="Provider"
                            value={ltePredictionOperator}
                            onChange={setLtePredictionOperator}
                            options={ltePredictionOperatorOptions}
                            placeholder="Select provider"
                            disabled={!canRunPrediction || isRunningLtePrediction}
                          />
                        
                          <div className="pt-1 bg-slate-800/60 rounded-lg p-2">
                            <div className="flex items-center justify-between text-xs mb-2">
                              <span className="text-slate-400">Grid Size</span>
                            </div>
                            <ThresholdInput
                              value={Number(lteGridSizeMeters) || 25}
                              onChange={(next) =>
                                setLteGridSizeMeters?.(Math.round(next))
                              }
                              min={5}
                              max={500}
                              step={5}
                              unit="m"
                            />
                          </div>
                          <div className="pt-1 bg-slate-800/60 rounded-lg p-2">
                            <div className="flex items-center justify-between text-xs mb-2">
                              <span className="text-slate-400">Prediction Scope</span>
                            </div>
                            <SegmentedControl
                              value={ltePredictionScope}
                              onChange={setLtePredictionScope}
                              options={[
                                { value: "radius", label: "Radius" },
                                { value: "hcell", label: "H Cell" },
                              ]}
                            />
                            {ltePredictionScope === "radius" ? (
                              <div className="mt-2">
                                <div className="flex items-center justify-between text-xs mb-2">
                                  <span className="text-slate-400">Radius</span>
                                </div>
                                <ThresholdInput
                                  value={Number(ltePredictionRadiusMeters) || 500}
                                  onChange={(next) =>
                                    setLtePredictionRadiusMeters(Math.round(next))
                                  }
                                  min={100}
                                  max={20000}
                                  step={100}
                                  unit="m"
                                />
                              </div>
                            ) : (
                              <div className="mt-2">
                                <div className="flex items-center justify-between text-xs mb-2">
                                  <span className="text-slate-400">Cell Edge</span>
                                </div>
                                <ThresholdInput
                                  value={Number(ltePredictionCellEdgeDbm) || -110}
                                  onChange={(next) =>
                                    setLtePredictionCellEdgeDbm(Math.round(next))
                                  }
                                  min={-130}
                                  max={-90}
                                  step={1}
                                  unit="dBm"
                                />
                                <p className="text-[10px] text-slate-400 mt-1">
                                  Each cell's radius is solved from its own link budget
                                  down to this level. Lower = larger cells (about 1.37x
                                  per 5 dB).
                                </p>
                              </div>
                            )}
                          </div>
                          <ToggleRow
                            label="Buildings"
                            description="Include building data in prediction"
                            checked={Boolean(ltePredictionUseBuildings)}
                            onChange={setLtePredictionUseBuildings}
                            useSwitch={true}
                          />
                          <Button
                            type="button"
                            onClick={handleRunLtePrediction}
                            disabled={ltePredictionButtonDisabled}
                            className="w-full h-8 text-xs font-semibold"
                            title={!canRunPrediction ? "Disabled by license" : "Run Prediction"}
                          >
                            {isRunningLtePrediction ? (
                              <span className="inline-flex items-center gap-2">
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                Running...
                              </span>
                            ) : (
                              "Run Prediction"
                            )}
                          </Button>
                        </div>
                      )}

                      {isOptimizedCellMode && canRunPrediction && (
                        <div className="pt-1 bg-slate-900/40 rounded-lg p-2 space-y-2">
                          <Label className="text-xs font-semibold text-emerald-400 flex items-center gap-1">
                            <Radio className="w-3 h-3" /> Optimized Prediction
                          </Label>
                          <p className="text-[10px] text-slate-400">
                            Run the optimisation pipeline for this project and store the optimized output in DB.
                          </p>
                          <div className="pt-1 bg-slate-800/60 rounded-lg p-2">
                            <div className="flex items-center justify-between text-xs mb-2">
                              <span className="text-slate-400">Grid Size</span>
                            </div>
                            <ThresholdInput
                              value={Number(lteGridSizeMeters) || 25}
                              onChange={(next) =>
                                setLteGridSizeMeters?.(Math.round(next))
                              }
                              min={5}
                              max={500}
                              step={5}
                              unit="m"
                            />
                          </div>
                          <div className="pt-1 bg-slate-800/60 rounded-lg p-2">
                            <div className="flex items-center justify-between text-xs mb-2">
                              <span className="text-slate-400">Prediction Scope</span>
                            </div>
                            <SegmentedControl
                              value={ltePredictionScope}
                              onChange={setLtePredictionScope}
                              options={[
                                { value: "radius", label: "Radius" },
                                { value: "hcell", label: "H Cell" },
                              ]}
                            />
                            {ltePredictionScope === "radius" ? (
                              <div className="mt-2">
                                <div className="flex items-center justify-between text-xs mb-2">
                                  <span className="text-slate-400">Radius</span>
                                </div>
                                <ThresholdInput
                                  value={Number(ltePredictionRadiusMeters) || 500}
                                  onChange={(next) =>
                                    setLtePredictionRadiusMeters(Math.round(next))
                                  }
                                  min={100}
                                  max={20000}
                                  step={100}
                                  unit="m"
                                />
                              </div>
                            ) : (
                              <div className="mt-2">
                                <div className="flex items-center justify-between text-xs mb-2">
                                  <span className="text-slate-400">Cell Edge</span>
                                </div>
                                <ThresholdInput
                                  value={Number(ltePredictionCellEdgeDbm) || -110}
                                  onChange={(next) => setLtePredictionCellEdgeDbm(Math.round(next))}
                                  min={-130}
                                  max={-90}
                                  step={1}
                                  unit="dBm"
                                />
                                <p className="text-[10px] text-slate-400 mt-1">
                                  Each modified cell uses a newly solved link-budget radius.
                                </p>
                              </div>
                            )}
                          </div>
                          <div className="pt-1 bg-slate-800/60 rounded-lg p-2 space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-slate-400">Operators</span>
                              <button
                                type="button"
                                onClick={() => setLteOptimisedSelectedOperators([])}
                                className="text-[10px] text-cyan-400 hover:text-cyan-300"
                              >
                                All
                              </button>
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              {(lteOptimisedOperatorOptions.length > 0
                                ? lteOptimisedOperatorOptions
                                : [{ value: "all", label: "All" }]
                              ).map((opt) => {
                                const checked = lteOptimisedSelectedOperators.includes(opt.value);
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() =>
                                      setLteOptimisedSelectedOperators((prev) =>
                                        prev.includes(opt.value)
                                          ? prev.filter((v) => v !== opt.value)
                                          : [...prev, opt.value],
                                      )
                                    }
                                    className={`h-7 rounded border text-[11px] transition-colors ${
                                      checked
                                        ? "bg-emerald-600/30 border-emerald-400 text-emerald-200"
                                        : "bg-slate-900 border-slate-600 text-slate-300 hover:border-slate-500"
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                            <p className="text-[10px] text-slate-500">
                              No selection means all operators.
                            </p>
                          </div>
                          <Button
                            type="button"
                            onClick={handleRunLteOptimisedPrediction}
                            disabled={lteOptimisedPredictionButtonDisabled}
                            className="w-full h-8 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500"
                            title={!canRunPrediction ? "Disabled by license" : "Run optimized prediction"}
                          >
                            {isRunningLteOptimisedPrediction ? (
                              <span className="inline-flex items-center gap-2">
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                Running...
                              </span>
                            ) : (
                              "Run Optimized Prediction"
                            )}
                          </Button>
                        </div>
                      )}

                      {isDeltaCellMode && canUseGridApi && (
                        <>
                          <Label className="text-xs font-semibold text-blue-400 flex items-center gap-1">
                            <Grid3X3 className="w-3 h-3" /> Delta Grid Scope
                          </Label>
                          <SegmentedControl
                            value={deltaGridScope || "selected"}
                            onChange={(nextValue) => setDeltaGridScope?.(nextValue)}
                            options={[
                              { value: "selected", label: "Selected" },
                              { value: "complete", label: "Complete" },
                            ]}
                          />
                          <p className="text-[10px] text-slate-400">
                            Selected uses currently selected sites/sectors. Complete uses project map regions and compares baseline vs optimized for full-grid delta.
                          </p>
                        </>
                      )}

                    </div>
                  )}
                </div>

              </>
            )}


          {unifiedScenarioControlVisible && (
            <div className="pt-2 border-t border-slate-700/50 space-y-1.5">
              <div className="min-w-0 flex-1 space-y-1.5 relative">
                <Label className="text-sm font-semibold text-white">Scenario</Label>
                <button
                  type="button"
                  ref={unifiedScenarioTriggerRef}
                  onClick={() => {
                    if (unifiedScenarioOptions.length === 0) return;
                    setStoredGridScenarioMenuOpen((prev) => !prev);
                  }}
                  className="h-8 w-full min-w-0 rounded border border-slate-600 bg-slate-800 px-2 text-xs text-white flex items-center justify-between disabled:opacity-50"
                  disabled={
                    unifiedScenarioOptions.length === 0 ||
                    Boolean(deltaGridApiState?.computing) ||
                    Boolean(deltaGridApiState?.fetching)
                  }
                >
                  <span className="truncate">
                    {Number.isFinite(Number(unifiedScenarioId)) && Number(unifiedScenarioId) > 0
                      ? getUnifiedScenarioLabel(selectedUnifiedScenario)
                      : "No scenarios"}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-300 shrink-0" />
                </button>
                {storedGridScenarioMenuOpen && typeof document !== "undefined" && createPortal(
                  <div
                    style={{
                      position: "fixed",
                      top: `${unifiedScenarioMenuPosition.top}px`,
                      left: `${unifiedScenarioMenuPosition.left}px`,
                      width: `${unifiedScenarioMenuPosition.width}px`,
                      zIndex: 3000,
                    }}
                    className="max-h-56 overflow-y-auto rounded border border-slate-600 bg-slate-900 shadow-lg"
                  >
                    {unifiedScenarioOptions.length > 0 ? (
                      unifiedScenarioOptions.map((item) => {
                        const scenarioId = Number(item.scenario_id);
                        const isSelected = item.menu_key === selectedUnifiedScenario?.menu_key;
                        return (
                          <div
                            key={`unified-scenario-${item.menu_key}`}
                            className="flex items-center gap-1 border-b border-slate-800 px-2 py-1.5 last:border-b-0"
                          >
                            {renamingScenarioId === scenarioId ? (
                              <>
                                <input
                                  autoFocus
                                  value={renamingScenarioName}
                                  onChange={(event) => setRenamingScenarioName(event.target.value)}
                                  onKeyDown={(event) => {
                                    if (event.key === "Enter") submitScenarioRename(scenarioId);
                                    if (event.key === "Escape") setRenamingScenarioId(null);
                                  }}
                                  maxLength={200}
                                  placeholder={`Scenario ${scenarioId} name`}
                                  className="h-6 min-w-0 flex-1 rounded border border-slate-600 bg-slate-800 px-1.5 text-xs text-white outline-none focus:border-cyan-400"
                                />
                                <button
                                  type="button"
                                  onClick={() => submitScenarioRename(scenarioId)}
                                  disabled={!renamingScenarioName.trim()}
                                  className="inline-flex h-6 w-6 items-center justify-center rounded bg-emerald-600/90 text-white hover:bg-emerald-500 disabled:opacity-50"
                                  title="Save name"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRenamingScenarioId(null)}
                                  className="inline-flex h-6 w-6 items-center justify-center rounded bg-slate-600 text-white hover:bg-slate-500"
                                  title="Cancel"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </>
                            ) : (
                              <>
                            <button
                              type="button"
                              onClick={() => {
                                handleUnifiedScenarioChange(item);
                                setStoredGridScenarioMenuOpen(false);
                              }}
                              title={`Scenario ${scenarioId}: ${getUnifiedScenarioLabel(item)}`}
                              className={`flex-1 truncate text-left text-xs ${isSelected ? "text-cyan-300" : "text-white"}`}
                            >
                              {`${getUnifiedScenarioLabel(item)}${item.status ? ` (${item.status})` : ""}`}
                            </button>
                            {item.renamable && onRenameStoredGridScenario && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingScenarioId(scenarioId);
                                  setRenamingScenarioName(
                                    item.scenario_name &&
                                      item.scenario_name.toLowerCase() !== `scenario ${scenarioId}`
                                      ? item.scenario_name
                                      : "",
                                  );
                                }}
                                className="inline-flex h-6 w-6 items-center justify-center rounded bg-blue-600/90 text-white hover:bg-blue-500"
                                title={`Rename Scenario ${scenarioId}`}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleUnifiedScenarioDelete(item)}
                              className="inline-flex h-6 w-6 items-center justify-center rounded bg-red-600/90 text-white hover:bg-red-500"
                              title={`Delete Scenario ${scenarioId}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                              </>
                            )}
                          </div>
                        );
                      })
                    ) : (
                      <div className="px-2 py-2 text-xs text-slate-400">No scenarios</div>
                    )}
                  </div>,
                  document.body,
                )}
              </div>
              <p className="text-[10px] text-slate-500">
                Used by the active optimized site or stored grid.
              </p>
              {selectedScenarioNotRunYet && (
                <p className="text-[10px] text-amber-400">
                  {getUnifiedScenarioLabel(selectedUnifiedScenario)} has no optimized
                  results yet. Run Optimized Prediction to create them
                  {stillShownGridScenario
                    ? `; the grid on the map is still ${getUnifiedScenarioLabel(stillShownGridScenario)}.`
                    : "."}
                </p>
              )}
            </div>
          )}

          {canUseGridApi && (
            <div className="pt-2 border-t border-slate-700/50 space-y-2">
              <ToggleRow
                label={`Show  ${
                  normalizedStoredGridVersion === "updated"
                    ? "Optimized"
                    : normalizedStoredGridVersion === "delta"
                      ? "Delta"
                      : "Baseline"
                } Prediction Grid`}
                description={
                  deltaGridApiState?.computing
                    ? "Computing grid..."
                    : deltaGridApiState?.fetching
                      ? "Fetching stored grid..."
                      : ""
                }
                checked={Boolean(deltaGridApiState?.gridVisible)}
                onChange={(nextChecked) =>
                  onDeltaGridFetchStored?.({
                    version: normalizedStoredGridVersion,
                    scenarioId: storedGridScenarioId,
                    technology: storedGridTechnology,
                    visible: Boolean(nextChecked),
                  })
                }
                disabled={
                  deltaGridButtonsDisabled ||
                  Boolean(deltaGridApiState?.computing) ||
                  Boolean(deltaGridApiState?.fetching)
                }
                useSwitch={true}
              />
              {Boolean(deltaGridApiState?.gridVisible) && (
                <div className="pt-1 bg-slate-900/40 rounded-lg p-2 space-y-2">
                  {predictionGridTechnologies.length > 1 ? (
                    <MultiSelectRow
                      label="Technology"
                      values={storedGridTechnology === "ALL" ? [] : storedGridTechnology.split(",")}
                      onChange={handleStoredGridTechnologyChange}
                      options={predictionGridTechnologyOptions}
                      placeholder="Select technology"
                    />
                  ) : predictionGridTechnologies.length === 1 ? (
                    // One technology: nothing to choose, the grid is that technology.
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium text-slate-200">Technology</span>
                      <span className="text-slate-300">{predictionGridTechnologies[0]}</span>
                    </div>
                  ) : null}
                </div>
              )}
              {(deltaGridApiState?.computing || deltaGridApiState?.fetching) && (
                <p className="pt-1 text-[10px] text-blue-300">
                  {deltaGridApiState?.computing
                    ? "Computing grid..."
                    : "Fetching stored grid..."}
                </p>
              )}

              {showDeltaGridAdvancedControls && (
                <>
                  <div className="pt-1 bg-slate-900/40 rounded-lg p-2">
                    <div className="flex items-center justify-between text-xs mb-2">
                      <span className="text-slate-400">Manual Grid Size</span>
                      <button
                        type="button"
                        onClick={() =>
                          onDeltaGridComputeStore?.({
                            scenarioId:
                              normalizedStoredGridVersion === "updated" ||
                              normalizedStoredGridVersion === "optimized" ||
                              normalizedStoredGridVersion === "optimised" ||
                              normalizedStoredGridVersion === "delta"
                                ? storedGridScenarioId
                                : undefined,
                            technology: storedGridTechnology,
                          })
                        }
                        disabled={
                          deltaGridButtonsDisabled ||
                          Boolean(deltaGridApiState?.computing) ||
                          Boolean(deltaGridApiState?.fetching)
                        }
                        className="px-2 py-1 rounded text-[10px] font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50 disabled:cursor-not-allowed"
                        title={!canUseGridApi ? "Disabled by license" : "Compute and store with current manual grid size"}
                      >
                        {deltaGridApiState?.computing ? "Computing..." : "Compute"}
                      </button>
                    </div>
                    <ThresholdInput
                      value={Number(lteGridSizeMeters) || 50}
                      onChange={(next) => setLteGridSizeMeters?.(Math.round(next))}
                      min={5}
                      max={500}
                      step={5}
                      unit="m"
                      showButtons={false}
                    />
                  </div>

                  <SelectRow
                    label="Layer"
                    value={storedGridLayerMode}
                    onChange={handleStoredGridLayerModeChange}
                    options={[
                      { value: "kpi", label: "KPI" },
                      { value: "operator", label: "Customer Benchmark" },
                    ]}
                    placeholder="Select layer"
                  />

                </>
              )}
            </div>
          )}
          </CollapsibleSection>
          )}


            <CollapsibleSection
              title="Coverage Holes"
              icon={AlertTriangle}
              badge={
                activeCoverageFiltersCount > 0
                  ? activeCoverageFiltersCount
                  : null
              }
            >
              <label className="flex items-center gap-2 py-1 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={Boolean(includePredictionInCoverageHoles)}
                  onChange={(event) => setIncludePredictionInCoverageHoles?.(event.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-500 bg-slate-800 accent-blue-500"
                />
                <span>Include Prediction</span>
              </label>

              {/* RSRP */}
              <div className="flex items-center gap-3 py-1">
                <Checkbox
                  checked={coverageHoleFilters.rsrp?.enabled}
                  onChange={(v) => updateCoverageFilter("rsrp", "enabled", v)}
                />
                <span className="text-sm w-12 text-slate-200">RSRP</span>
                <ThresholdInput
                  value={coverageHoleFilters.rsrp?.threshold ?? -110}
                  onChange={(v) => updateCoverageFilter("rsrp", "threshold", v)}
                  min={-150}
                  max={-50}
                  step={1}
                  unit="dBm"
                  disabled={!coverageHoleFilters.rsrp?.enabled}
                />
              </div>

              {/* RSRQ */}
              <div className="flex items-center gap-3 py-1">
                <Checkbox
                  checked={coverageHoleFilters.rsrq?.enabled}
                  onChange={(v) => updateCoverageFilter("rsrq", "enabled", v)}
                />
                <span className="text-sm w-12 text-slate-200">RSRQ</span>
                <ThresholdInput
                  value={coverageHoleFilters.rsrq?.threshold ?? -15}
                  onChange={(v) => updateCoverageFilter("rsrq", "threshold", v)}
                  min={-30}
                  max={0}
                  step={0.5}
                  unit="dB"
                  disabled={!coverageHoleFilters.rsrq?.enabled}
                />
              </div>

              {/* SINR */}
              <div className="flex items-center gap-3 py-1">
                <Checkbox
                  checked={coverageHoleFilters.sinr?.enabled}
                  onChange={(v) => updateCoverageFilter("sinr", "enabled", v)}
                />
                <span className="text-sm w-12 text-slate-200">SINR</span>
                <ThresholdInput
                  value={coverageHoleFilters.sinr?.threshold ?? 0}
                  onChange={(v) => updateCoverageFilter("sinr", "threshold", v)}
                  min={-20}
                  max={30}
                  step={1}
                  unit="dB"
                  disabled={!coverageHoleFilters.sinr?.enabled}
                />
              </div>

              {activeCoverageFiltersCount > 0 && (
                <div className="p-2 bg-yellow-900/20 border border-yellow-700/50 rounded text-xs text-yellow-300 mt-2">
                  <div className="font-medium mb-1">
                    {activeCoverageFiltersCount} filter
                    {activeCoverageFiltersCount > 1 ? "s" : ""} active
                  </div>
                  <div className="text-yellow-400/80 text-[10px]">
                    All conditions must be met (AND logic)
                  </div>
                </div>
              )}

              {activeCoverageFiltersCount === 0 && (
                <div className="p-2 bg-slate-800/50 rounded text-xs text-slate-500 text-center">
                  Enable filters to identify coverage holes
                </div>
              )}
            </CollapsibleSection>

              {SHOW_SWAP_SECTOR && (
              <CollapsibleSection
              title="Swap Sector"
              icon={ArrowLeftRight}>
              {canRunPrediction && (
                  <SwapSectorPanel
                    key={`${projectId}:${(sessionIds || []).join(",")}`}
                    projectId={projectId}
                    sessionIds={sessionIds}
                    region={lteRegion}
                    countryCode={lteCountryCode}
                    operatorOptions={optimizationProviderOptions}
                  />
                )}
              </CollapsibleSection>
              )}
          

          {activeSidebarTab === "optimisation" && (
          <CollapsibleSection
          title="Optimisation" 
          icon={TowerControl} >
                
                <div className="mt-3 pt-3 border-t border-slate-700/50 space-y-1.5">
            {canRunPrediction && (
              <>
                      <Label className="text-xs font-semibold text-cyan-400 flex items-center gap-1">
                        <Radio className="w-3 h-3" /> LTE Tilt Recommendation
                      </Label>
                      
                      <div className="rounded-lg bg-slate-800/60 p-2">
                        <SelectRow
                          label="Provider"
                          value={lteTiltRecommendationOperator || "all"}
                          onChange={setLteTiltRecommendationOperator}
                          options={optimizationProviderOptions}
                          placeholder="All"
                        />
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <div className="rounded-lg bg-slate-800/60 p-2">
                          <div className="flex items-center justify-between text-xs mb-2">
                            <span className="text-slate-400">RSRP</span>
                          </div>
                          <ThresholdInput
                            value={Number(lteTiltRecommendationRsrp) || -105}
                            onChange={(next) => setLteTiltRecommendationRsrp(Number(next))}
                            min={-140}
                            max={0}
                            step={1}
                            unit="dBm"
                            showButtons={false}
                          />
                        </div>
                        <div className="rounded-lg bg-slate-800/60 p-2">
                          <div className="flex items-center justify-between text-xs mb-2">
                            <span className="text-slate-400">RSRQ</span>
                          </div>
                          <ThresholdInput
                            value={Number(lteTiltRecommendationRsrq) || -15}
                            onChange={(next) => setLteTiltRecommendationRsrq(Number(next))}
                            min={-40}
                            max={0}
                            step={1}
                            unit="dB"
                            showButtons={false}
                          />
                        </div>
                        <div className="rounded-lg bg-slate-800/60 p-2">
                          <div className="flex items-center justify-between text-xs mb-2">
                            <span className="text-slate-400">SINR</span>
                          </div>
                          <ThresholdInput
                            value={Number(lteTiltRecommendationSinr) || 0}
                            onChange={(next) => setLteTiltRecommendationSinr(Number(next))}
                            min={-20}
                            max={40}
                            step={1}
                            unit="dB"
                            showButtons={false}
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <div className="rounded-lg bg-slate-800/60 p-2">
                          <div className="flex items-center justify-between text-xs mb-2">
                            <span className="text-slate-400">RSRP Weight</span>
                          </div>
                          <ThresholdInput
                            value={
                              Number.isFinite(Number(lteTiltRecommendationRsrpWeight))
                                ? Number(lteTiltRecommendationRsrpWeight)
                                : 20
                            }
                            onChange={(next) => setLteTiltRecommendationRsrpWeight(Number(next))}
                            min={0}
                            max={100}
                            step={5}
                            unit="%"
                            showButtons={false}
                          />
                        </div>
                        <div className="rounded-lg bg-slate-800/60 p-2">
                          <div className="flex items-center justify-between text-xs mb-2">
                            <span className="text-slate-400">RSRQ Weight</span>
                          </div>
                          <ThresholdInput
                            value={
                              Number.isFinite(Number(lteTiltRecommendationRsrqWeight))
                                ? Number(lteTiltRecommendationRsrqWeight)
                                : 20
                            }
                            onChange={(next) => setLteTiltRecommendationRsrqWeight(Number(next))}
                            min={0}
                            max={100}
                            step={5}
                            unit="%"
                            showButtons={false}
                          />
                        </div>
                        <div className="rounded-lg bg-slate-800/60 p-2">
                          <div className="flex items-center justify-between text-xs mb-2">
                            <span className="text-slate-400">SINR Weight</span>
                          </div>
                          <ThresholdInput
                            value={
                              Number.isFinite(Number(lteTiltRecommendationSinrWeight))
                                ? Number(lteTiltRecommendationSinrWeight)
                                : 0
                            }
                            disabled
                            onChange={(next) => setLteTiltRecommendationSinrWeight(Number(next))}
                            min={0}
                            max={100}
                            step={5}
                            unit="%"
                            showButtons={false}
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <div className="rounded-lg bg-slate-800/60 p-2">
                          <div className="flex items-center justify-between text-xs mb-2">
                            <span className="text-slate-400">Etilt Candidate Max Delta</span>
                          </div>
                          <ThresholdInput
                            value={
                              Number.isFinite(Number(lteTiltRecommendationEtltCandidateMaxDeltaDeg))
                                ? Number(lteTiltRecommendationEtltCandidateMaxDeltaDeg)
                                : LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.etiltCandidateMaxDeltaDeg
                            }
                            onChange={(next) =>
                              setLteTiltRecommendationEtltCandidateMaxDeltaDeg(Number(next))
                            }
                            min={0}
                            max={20}
                            step={1}
                            unit="deg"
                            showButtons={false}
                          />
                        </div>
                        <div className="rounded-lg bg-slate-800/60 p-2">
                          <div className="flex items-center justify-between text-xs mb-2">
                            <span className="text-slate-400">Azimuth Fallback Max Delta</span>
                          </div>
                          <ThresholdInput
                            value={
                              Number.isFinite(Number(lteTiltRecommendationAzimuthFallbackMaxDeltaDeg))
                                ? Number(lteTiltRecommendationAzimuthFallbackMaxDeltaDeg)
                                : LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.azimuthFallbackMaxDeltaDeg
                            }
                            onChange={(next) =>
                              setLteTiltRecommendationAzimuthFallbackMaxDeltaDeg(Number(next))
                            }
                            min={0}
                            max={180}
                            step={1}
                            unit="deg"
                            showButtons={false}
                          />
                        </div>
                        <div className="rounded-lg bg-slate-800/60 p-2">
                          <div className="flex items-center justify-between text-xs mb-2">
                            <span className="text-slate-400">Azimuth Fallback Step</span>
                          </div>
                          <ThresholdInput
                            value={
                              Number.isFinite(Number(lteTiltRecommendationAzimuthFallbackStepDeg))
                                ? Number(lteTiltRecommendationAzimuthFallbackStepDeg)
                                : LTE_RECOMMENDATION_OPTIMIZED_DEFAULTS.azimuthFallbackStepDeg
                            }
                            onChange={(next) =>
                              setLteTiltRecommendationAzimuthFallbackStepDeg(Number(next))
                            }
                            min={1}
                            max={90}
                            step={1}
                            unit="deg"
                            showButtons={false}
                          />
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-800/60 p-2 space-y-1.5">
                        <Label className="mb-1 block text-[11px] text-slate-400">
                          Threshold File (optional)
                        </Label>
                        <input
                          ref={lteTiltFileInputRef}
                          type="file"
                          accept=".csv,.xlsx,.xls"
                          onChange={(e) =>
                            setLteTiltRecommendationFile(e.target.files?.[0] || null)
                          }
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => lteTiltFileInputRef.current?.click()}
                          className="h-8 w-full rounded border border-slate-600 bg-slate-800 px-2 text-left text-xs text-slate-200 hover:border-slate-500"
                        >
                          {lteTiltRecommendationFile
                            ? lteTiltRecommendationFile.name
                            : "Choose .csv/.xlsx file"}
                        </button>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] text-slate-500 truncate">
                            {lteTiltRecommendationFile
                              ? `Selected: ${lteTiltRecommendationFile.name}`
                              : "No file selected"}
                          </p>
                          {lteTiltRecommendationFile && (
                            <button
                              type="button"
                              onClick={() => {
                                setLteTiltRecommendationFile(null);
                                if (lteTiltFileInputRef.current) {
                                  lteTiltFileInputRef.current.value = "";
                                }
                              }}
                              className="text-[10px] text-cyan-400 hover:text-cyan-300"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>
                      <Button
                        type="button"
                        onClick={handleRunLteTiltRecommendation}
                        disabled={lteTiltRecommendationButtonDisabled}
                        className="w-full h-8 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500"
                        title={!canRunPrediction ? "Disabled by license" : "Run LTE tilt recommendation"}
                      >
                        {isRunningLteTiltRecommendation ? (
                          <span className="inline-flex items-center gap-2">
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                            Running...
                          </span>
                        ) : (
                          "Run LTE Tilt Recommendation"
                        )}
                      </Button>
                      <Button
                        type="button"
                        onClick={handleRerunTiltRecommendationOptimised}
                        disabled={
                          !canRunPrediction ||
                          isRunningLteOptimisedPrediction ||
                          isRunningLteTiltRecommendation
                        }
                        className="w-full h-8 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500"
                        title={
                          lastTiltRecommendationScenarioId
                            ? `Run the optimised prediction from tilt recommendation scenario ${lastTiltRecommendationScenarioId}`
                            : "Run the optimised prediction from the latest saved tilt recommendation"
                        }
                      >
                        {isRunningLteOptimisedPrediction ? (
                          <span className="inline-flex items-center gap-2">
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                            Optimised prediction running...
                          </span>
                        ) : (
                          "Run Optimised from Tilt Recommendation"
                        )}
                      </Button>
                      <div className="mt-2 border-t border-slate-700/50 pt-3 space-y-2">
                        <Label className="text-xs font-semibold text-emerald-400 flex items-center gap-1">
                          <Radio className="w-3 h-3" /> PCI Optimisation
                        </Label>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div className="rounded-lg bg-slate-800/60 p-2">
                            <Label className="mb-1 block text-[11px] text-slate-400">
                              Project ID
                            </Label>
                            <Input
                              value={pciOptimizationProjectId}
                              onChange={(e) => setPciOptimizationProjectId(e.target.value)}
                              placeholder="193"
                              className="h-8 bg-slate-800 border-slate-600 text-white text-sm"
                            />
                          </div>
                          <div className="rounded-lg bg-slate-800/60 p-2">
                            <Label className="mb-1 block text-[11px] text-slate-400">
                              Region
                            </Label>
                            <Input
                              value={pciOptimizationRegion}
                              onChange={(e) => setPciOptimizationRegion(e.target.value)}
                              placeholder="india"
                              className="h-8 bg-slate-800 border-slate-600 text-white text-sm"
                            />
                          </div>
                        </div>
                        <div className="rounded-lg bg-slate-800/60 p-2">
                          <SelectRow
                            label="Provider"
                            value={pciOptimizationOperator || "all"}
                            onChange={setPciOptimizationOperator}
                            options={optimizationProviderOptions}
                            placeholder="All"
                          />
                        </div>
                        <div className="rounded-lg bg-slate-800/60 p-2">
                          <div className="flex items-center justify-between text-xs mb-2">
                            <span className="text-slate-400">Neighbor Distance</span>
                          </div>
                          <ThresholdInput
                            value={Number(pciOptimizationNeighborDistanceMeters) || 500}
                            onChange={(next) =>
                              setPciOptimizationNeighborDistanceMeters(Math.round(next))
                            }
                            min={0}
                            max={5000}
                            step={50}
                            unit="m"
                            showButtons={false}
                          />
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <ToggleRow
                            label="Primary Only"
                            checked={Boolean(pciOptimizationPrimaryOnly)}
                            onChange={setPciOptimizationPrimaryOnly}
                            useSwitch={true}
                          />
                          <ToggleRow
                            label="Run Optimizer"
                            checked={Boolean(pciOptimizationRunOptimizer)}
                            onChange={setPciOptimizationRunOptimizer}
                            useSwitch={true}
                          />
                          <ToggleRow
                            label="Filter Sites To Polygon"
                            checked={Boolean(pciOptimizationFilterSitesToPolygon)}
                            onChange={setPciOptimizationFilterSitesToPolygon}
                            useSwitch={true}
                          />
                          <ToggleRow
                            label="Filter Logs To Polygon"
                            checked={Boolean(pciOptimizationFilterLogsToPolygon)}
                            onChange={setPciOptimizationFilterLogsToPolygon}
                            useSwitch={true}
                          />
                        </div>
                        <div className="rounded-lg bg-slate-800/60 p-2 space-y-2">
                          <Label className="block text-[11px] text-slate-400">
                            Rules
                          </Label>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <ToggleRow
                              label="Collision"
                              checked={Boolean(pciOptimizationCollisionRule)}
                              onChange={setPciOptimizationCollisionRule}
                              useSwitch={true}
                            />
                            <ToggleRow
                              label="Confusion"
                              checked={Boolean(pciOptimizationConfusionRule)}
                              onChange={setPciOptimizationConfusionRule}
                              useSwitch={true}
                            />
                            <ToggleRow
                              label="Grouped"
                              checked={Boolean(pciOptimizationGroupedRule)}
                              onChange={setPciOptimizationGroupedRule}
                              useSwitch={true}
                            />
                            <ToggleRow
                              label="Co-Centric"
                              checked={Boolean(pciOptimizationCoCentricRule)}
                              onChange={setPciOptimizationCoCentricRule}
                              useSwitch={true}
                            />
                          </div>
                          <div className="rounded-lg bg-slate-900/60 p-2">
                            <Label className="mb-1 block text-[11px] text-slate-400">
                              Mod Rules
                            </Label>
                            <Input
                              value={pciOptimizationModRules}
                              onChange={(e) => setPciOptimizationModRules(e.target.value)}
                              placeholder="3"
                              className="h-8 bg-slate-800 border-slate-600 text-white text-sm"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div className="rounded-lg bg-slate-800/60 p-2">
                            <Label className="mb-1 block text-[11px] text-slate-400">
                              Site IDs
                            </Label>
                            <Input
                              value={pciOptimizationSiteIds}
                              onChange={(e) => setPciOptimizationSiteIds(e.target.value)}
                              placeholder="Leave empty for all project sites"
                              className="h-8 bg-slate-800 border-slate-600 text-white text-sm"
                            />
                          </div>
                          <div className="rounded-lg bg-slate-800/60 p-2">
                            <Label className="mb-1 block text-[11px] text-slate-400">
                              Max Sites
                            </Label>
                            <Input
                              value={pciOptimizationMaxSites}
                              onChange={(e) => setPciOptimizationMaxSites(e.target.value)}
                              placeholder="0"
                              className="h-8 bg-slate-800 border-slate-600 text-white text-sm"
                            />
                          </div>
                        </div>
                        <Button
                          type="button"
                          onClick={handleRunPciOptimization}
                          disabled={pciOptimizationButtonDisabled}
                          className="w-full h-8 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500"
                          title="Run PCI optimisation"
                        >
                          {isRunningPciOptimization ? (
                            <span className="inline-flex items-center gap-2">
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              Running...
                            </span>
                          ) : (
                            "Run PCI Optimisation"
                          )}
                        </Button>
                        {(pciOptimizationLastStatus || pciOptimizationResult) && (
                          <div className="rounded-lg bg-slate-900/50 border border-slate-700/60 p-2 space-y-1">
                            {pciOptimizationLastStatus && (
                              <InfoBadge
                                label="Status"
                                value={pciOptimizationLastStatus}
                                color="green"
                              />
                            )}
                            {pciOptimizationResult?.job_id && (
                              <InfoBadge
                                label="Job ID"
                                value={pciOptimizationResult.job_id}
                                color="cyan"
                              />
                            )}
                            {pciOptimizationResult?.summary && (
                              <>
                                <InfoBadge
                                  label="Sites"
                                  value={pciOptimizationResult.summary.site_count ?? 0}
                                />
                                <InfoBadge
                                  label="Sectors"
                                  value={pciOptimizationResult.summary.sector_count ?? 0}
                                />
                                <InfoBadge
                                  label="Transitions"
                                  value={pciOptimizationResult.summary.transition_event_count ?? 0}
                                />
                                <InfoBadge
                                  label="Neighbors"
                                  value={pciOptimizationResult.summary.neighbor_edge_count ?? 0}
                                />
                                <InfoBadge
                                  label="Collisions"
                                  value={pciOptimizationResult.summary.collision_count ?? 0}
                                  color="orange"
                                />
                                <InfoBadge
                                  label="Confusions"
                                  value={pciOptimizationResult.summary.confusion_count ?? 0}
                                  color="orange"
                                />
                                <InfoBadge
                                  label="Mod Conflicts"
                                  value={pciOptimizationResult.summary.mod_conflict_count ?? 0}
                                  color="yellow"
                                />
                                <InfoBadge
                                  label="Recommendations"
                                  value={pciOptimizationResult.summary.recommendation_count ?? 0}
                                  color="green"
                                />
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </CollapsibleSection>

            
          )}
            </>
          )}
              </div>

              {/* Footer */}
              <div className="p-3 border-t border-slate-700 bg-slate-900 shrink-0">
                <Button
                  className="w-full bg-blue-600 hover:bg-blue-700 h-9"
                  onClick={reloadData}
                  disabled={loading}
                >
                  <RefreshCw
                    className={`h-4 w-4 mr-2 ${loading ? "animate-spin" : ""}`}
                  />
                  {loading ? "Loading..." : "Reload Data"}
                </Button>
              </div>
            </div>
          </Rnd>
        )}
      </div>
    </>
  );
};

export default memo(UnifiedMapSidebar);
