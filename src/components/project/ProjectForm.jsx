// components/project/ProjectForm.jsx
import React, { useState, useEffect, useRef } from "react";
import { toast } from "react-toastify";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Upload,
  FileText,
  X,
  CheckSquare,
  Square,
  Download,
  Play,
  Settings,
  ChevronDown,
  ChevronUp,
  Trash2,
  Search,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  mapViewApi,
  buildingApi,
  excelApi,
  cellSiteApi,
  areaBreakdownApi,
  predictionApi,
} from "../../api/apiEndpoints";
import { useAuth } from "../../context/AuthContext";
import Spinner from "../common/Spinner";
import { upsertProjectInProjectsCache } from "@/utils/projectsCache";
import { resolveCompanyId } from "@/utils/authSession";
import { getUserCountryCode, getProjectRegionFromCountryCode } from "@/utils/projectRegion";
import { normalizeSiteUploadFile, getSiteUploadValidationMessage } from "@/utils/siteUpload";
import SiteUploadValidationDialog from "@/components/common/SiteUploadValidationDialog";
import ReportProgressToast from "../unifiedMap/ReportProgressToast";
import { runProjectSetupJob, ProjectSetupUnavailableError } from "@/utils/projectSetupJob";
import { projectSetupApi } from "../../api/apiEndpoints";

const DEFAULT_MIN_SAMPLES = 10;

const PolygonDropdown = ({
  polygons,
  selectedPolygon,
  setSelectedPolygon,
  disabled,
  deletingPolygonId,
  onDeletePolygon,
}) => {
  const [open, setOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const dropdownRef = useRef(null);
  const searchInputRef = useRef(null);
  const safePolygons = Array.isArray(polygons) ? polygons : [];
  const selected = safePolygons.find((p) => p.value === selectedPolygon);
  const normalizedSearchTerm = searchTerm.trim().toLowerCase();
  const filteredPolygons = normalizedSearchTerm
    ? safePolygons.filter((polygon) =>
        `${polygon.label ?? ""} ${polygon.value ?? ""}`
          .toLowerCase()
          .includes(normalizedSearchTerm),
      )
    : safePolygons;

  useEffect(() => {
    if (!open) {
      setSearchTerm("");
      return;
    }

    searchInputRef.current?.focus();

    const handlePointerDown = (event) => {
      if (!dropdownRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  return (
    <div ref={dropdownRef} className="relative">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 border border-gray-300 rounded-lg px-3 py-2.5 bg-white text-gray-900 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100 disabled:cursor-not-allowed transition-colors"
        onClick={() => setOpen((value) => !value)}
        disabled={disabled}
      >
        <span className={selected ? "truncate" : "text-gray-500"}>
          {selected
            ? `${selected.label}${
                selected.sessionIds?.length > 0
                  ? ` (${selected.sessionIds.length} sessions)`
                  : ""
              }`
            : safePolygons.length === 0
              ? "No polygons available"
              : "Select polygon..."}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-gray-500" />
      </button>

      {open && !disabled && (
        <div className="absolute z-30 mt-1 flex max-h-72 w-full flex-col rounded-lg border border-gray-200 bg-white shadow-lg">
          {safePolygons.length > 0 && (
            <div className="border-b border-gray-100 p-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setOpen(false);
                  }}
                  placeholder="Search polygons..."
                  aria-label="Search polygons"
                  className="w-full rounded-md border border-gray-200 py-2 pl-9 pr-3 text-sm text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
                />
              </div>
            </div>
          )}
          {safePolygons.length === 0 ? (
            <div className="px-3 py-2.5 text-sm text-gray-500">
              No polygons available
            </div>
          ) : filteredPolygons.length === 0 ? (
            <div className="px-3 py-2.5 text-sm text-gray-500">
              No polygons match “{searchTerm.trim()}”
            </div>
          ) : (
            <div className="min-h-0 overflow-y-auto">
              {filteredPolygons.map((p) => {
              const isSelected = Number(p.value) === Number(selectedPolygon);
              const isDeleting = Number(deletingPolygonId) === Number(p.value);

              return (
                <div
                  key={p.value}
                  className={`flex items-center gap-2 border-b border-gray-100 last:border-b-0 ${
                    isSelected ? "bg-blue-50" : "bg-white"
                  }`}
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 px-3 py-2.5 text-left hover:bg-blue-50"
                    onClick={() => {
                      setSelectedPolygon(Number(p.value));
                      setOpen(false);
                    }}
                  >
                    <span className="block truncate text-sm font-medium text-gray-800">
                      {p.label}
                    </span>
                    <span className="block text-xs text-gray-500">
                      {p.sessionIds?.length > 0
                        ? `${p.sessionIds.length} sessions`
                        : "No linked sessions"}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="mr-2 inline-flex h-8 w-8 items-center justify-center rounded-md text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                    title="Delete polygon"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDeletePolygon?.(p);
                    }}
                    disabled={isDeleting}
                  >
                    {isDeleting ? (
                      <Spinner className="h-4 w-4" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                  </button>
                </div>
              );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const SessionSelector = ({
  sessions,
  selectedSessions,
  setSelectedSessions,
  disabled,
}) => {
  const allSelected =
    sessions.length > 0 && selectedSessions.length === sessions.length;

  const toggleAll = () => {
    setSelectedSessions(allSelected ? [] : [...sessions]);
  };

  const toggleSession = (sessionId) => {
    setSelectedSessions(
      selectedSessions.includes(sessionId)
        ? selectedSessions.filter((id) => id !== sessionId)
        : [...selectedSessions, sessionId]
    );
  };

  if (!sessions || sessions.length === 0) return null;

  return (
    <div className="space-y-3 p-4 bg-blue-50 border border-blue-200 rounded-lg">
      <div className="flex items-center justify-between">
        <Label className="text-sm font-semibold text-blue-900">
          Sessions ({selectedSessions.length}/{sessions.length} selected)
        </Label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={toggleAll}
          disabled={disabled}
          className="h-8 text-xs border-blue-300 hover:bg-blue-100"
        >
          {allSelected ? (
            <CheckSquare className="h-3.5 w-3.5 mr-1.5" />
          ) : (
            <Square className="h-3.5 w-3.5 mr-1.5" />
          )}
          {allSelected ? "Deselect All" : "Select All"}
        </Button>
      </div>

      <div className="space-y-1 max-h-36 overflow-y-auto rounded-md bg-white border border-blue-100 p-1">
        {sessions.map((sessionId) => (
          <label
            key={sessionId}
            className="flex items-center gap-3 px-3 py-2 hover:bg-blue-50 rounded-md cursor-pointer transition-colors"
          >
            <input
              type="checkbox"
              checked={selectedSessions.includes(sessionId)}
              onChange={() => toggleSession(sessionId)}
              disabled={disabled}
              className="h-4 w-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
            />
            <span className="text-sm text-gray-700 font-medium">
              Session {sessionId}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
};

const GridSizeInput = ({
  gridSize,
  setGridSize,
  disabled,
  label = "Area Grid Size (meters)",
  description = "Grid block size for area breakdown",
  presets = [50, 100, 200, 500],
  max = 10000,
}) => {
  return (
    <div className="space-y-4 p-4 bg-gray-50 border border-gray-200 rounded-lg">
      <div className="space-y-2">
        <Label className="text-sm font-semibold text-gray-700">
          {label} <span className="text-red-500">*</span>
        </Label>
        <div className="flex flex-wrap gap-2 items-center">
          <Input
            type="number"
            value={gridSize}
            onChange={(e) => setGridSize(e.target.value)}
            disabled={disabled}
            min="1"
            max={String(max)}
            className="w-24 h-9"
          />
          <div className="flex gap-1.5">
            {presets.map((size) => (
              <Button
                key={size}
                type="button"
                variant={gridSize == size ? "default" : "outline"}
                size="sm"
                onClick={() => setGridSize(size.toString())}
                disabled={disabled}
                className="h-9 px-3 text-xs font-medium"
              >
                {size}m
              </Button>
            ))}
          </div>
        </div>
        <p className="text-xs text-gray-500">
          {description}
        </p>
      </div>
    </div>
  );
};

const ClutterOption = ({ enabled, setEnabled, disabled }) => (
  <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg">
    <div className="flex items-center gap-2.5">
      <input
        type="checkbox"
        id="run-clutter"
        checked={enabled}
        onChange={(e) => setEnabled(e.target.checked)}
        disabled={disabled}
        className="h-4 w-4 text-amber-600 rounded border-gray-300 focus:ring-amber-500"
      />
      <Label htmlFor="run-clutter" className="text-sm font-semibold text-amber-900 cursor-pointer">
        Run clutter processing
      </Label>
    </div>
    
  </div>
);

// Shown when creation finishes, so the new project can be opened straight away.
const OpenProjectToast = ({ projectName, onOpen }) => (
  <div className="flex items-center justify-between gap-3">
    <span className="text-sm">
      Project <span className="font-semibold">{projectName}</span> is ready.
    </span>
    <Button type="button" size="sm" className="h-7 text-xs shrink-0" onClick={onOpen}>
      Open project
    </Button>
  </div>
);

const PredictionOptions = ({
  enabled,
  setEnabled,
  indoorMode,
  setIndoorMode,
  predictionGrid,
  setPredictionGrid,
  disabled,
  sessionCount,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const gridPresets = [10, 22, 50, 100];

  return (
    <div className="space-y-3 p-4 bg-purple-50 border border-purple-200 rounded-lg">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <input
            type="checkbox"
            id="run-prediction"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            disabled={disabled || sessionCount === 0}
            className="h-4 w-4 text-purple-600 rounded border-gray-300 focus:ring-purple-500"
          />
          <Label
            htmlFor="run-prediction"
            className="text-sm font-semibold text-purple-900 cursor-pointer"
          >
          Predict estimated sites location          </Label>
        </div>

        {enabled && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="h-8 text-xs text-purple-700 hover:bg-purple-100"
          >
            <Settings className="h-3.5 w-3.5 mr-1" />
            {showAdvanced ? "Hide" : "Options"}
            {showAdvanced ? (
              <ChevronUp className="h-3.5 w-3.5 ml-1" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 ml-1" />
            )}
          </Button>
        )}
      </div>

      {sessionCount === 0 && (
        <p className="text-xs text-orange-600 font-medium">
          ⚠️ Select sessions to enable prediction
        </p>
      )}

      {enabled && sessionCount > 0 && (
        <p className="text-xs text-purple-600 font-medium">
          ✓ Will run prediction on {sessionCount} session(s) after project
          creation
        </p>
      )}

      {enabled && showAdvanced && (
        <div className="pt-3 border-t border-purple-200 space-y-4">
          <div className="space-y-2">
            <Label className="text-sm font-semibold text-purple-800">
              Indoor Detection Mode <span className="text-red-500">*</span>
            </Label>
            <select
              value={indoorMode}
              onChange={(e) => setIndoorMode(e.target.value)}
              disabled={disabled}
              className="w-full border border-purple-200 rounded-lg px-3 py-2.5 bg-white text-sm focus:ring-2 focus:ring-purple-500"
            >
              <option value="heuristic">Heuristic (Default)</option>
              <option value="ml">Machine Learning</option>
              <option value="none">None</option>
            </select>
            <p className="text-xs text-gray-500">
              Method used to detect indoor/outdoor locations
            </p>
          </div>

          <div className="space-y-2">
            <Label className="text-sm font-semibold text-purple-800">
              Prediction Grid Size (meters){" "}
              <span className="text-red-500">*</span>
            </Label>
            <div className="flex flex-wrap gap-2 items-center">
              <Input
                type="number"
                value={predictionGrid}
                onChange={(e) => setPredictionGrid(e.target.value)}
                disabled={disabled}
                min="1"
                max="1000"
                className="w-24 h-9"
              />
              <div className="flex gap-1.5">
                {gridPresets.map((size) => (
                  <Button
                    key={size}
                    type="button"
                    variant={predictionGrid == size ? "default" : "outline"}
                    size="sm"
                    onClick={() => setPredictionGrid(size.toString())}
                    disabled={disabled}
                    className="h-9 px-3 text-xs font-medium"
                  >
                    {size}m
                  </Button>
                ))}
              </div>
            </div>
            <p className="text-xs text-gray-500">
              Grid resolution for prediction output (default: 22m)
            </p>
          </div>
        </div>
      )}
    </div>
  );
};

// Same normalization used by UnifiedMapSideBar - the ML buildings/generate
// endpoint defaults to region="india" when no region is sent, so without
// this every project (regardless of actual country) silently generated its
// buildings/clutter against the wrong regional database.
export const ProjectForm = ({
  polygons,
  loading: parentLoading,
  onProjectCreated,
  onPolygonDeleted,
}) => {
  const { user } = useAuth();
  const userCountryCode = getUserCountryCode(user);
  const userRegion = getProjectRegionFromCountryCode(userCountryCode);
  const [projectName, setProjectName] = useState("");
  const [selectedPolygon, setSelectedPolygon] = useState(null);
  const [selectedPolygonData, setSelectedPolygonData] = useState(null);
  const [selectedSessions, setSelectedSessions] = useState([]);
  const [gridSize, setGridSize] = useState("100");
  const [logGridSize, setLogGridSize] = useState("20");
  const [siteFile, setSiteFile] = useState(null);
  const [siteValidationMessage, setSiteValidationMessage] = useState("");
  const [isValidatingSiteFile, setIsValidatingSiteFile] = useState(false);

  const navigate = useNavigate();
  const [runPrediction, setRunPrediction] = useState(false);
  const [runClutter, setRunClutter] = useState(true);
  const [indoorMode, setIndoorMode] = useState("heuristic");
  const [predictionGrid, setPredictionGrid] = useState("22");

  const [loading, setLoading] = useState(false);
  const [deletingPolygonId, setDeletingPolygonId] = useState(null);
  const [currentStep, setCurrentStep] = useState("");

  const fileInputRef = useRef(null);

  useEffect(() => {
    if (selectedPolygon) {
      const polygon = polygons.find((p) => p.value === selectedPolygon);
      setSelectedPolygonData(polygon);
      setSelectedSessions(polygon?.sessionIds || []);
    } else {
      setSelectedPolygonData(null);
      setSelectedSessions([]);
    }
  }, [selectedPolygon, polygons]);

  useEffect(() => {
    if (selectedSessions.length === 0) {
      setRunPrediction(false);
    }
  }, [selectedSessions]);

  const handleFileChange = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    setSiteFile(null);
    setSiteValidationMessage("");
    if (file) {
      const ext = file.name.split(".").pop().toLowerCase();
      if (ext === "csv") {
        setIsValidatingSiteFile(true);
        try {
          const result = await normalizeSiteUploadFile(file);
          if (!result.ok) {
            setSiteValidationMessage(getSiteUploadValidationMessage(result));
            return;
          }
          setSiteFile(file);
          toast.success(`File selected: ${file.name}`);
        } catch {
          toast.error("Unable to read file. Please verify CSV format.");
        } finally {
          setIsValidatingSiteFile(false);
        }
      } else {
        toast.error("Invalid file type. Only CSV is supported for site prediction upload");
      }
    }
  };

  const removeFile = () => {
    setSiteFile(null);
    if (fileInputRef.current) fileInputRef.current.value = null;
  };

  const handleDeletePolygon = async (polygon) => {
    if (!polygon?.value || loading || deletingPolygonId) return;

    const confirmed = window.confirm(
      `Delete polygon "${polygon.label}" from the database? This cannot be undone.`
    );
    if (!confirmed) return;

    try {
      setDeletingPolygonId(polygon.value);
      const response = await mapViewApi.deleteAvailablePolygon(
        polygon.value,
        Number.isFinite(scopedCompanyId) && scopedCompanyId > 0
          ? scopedCompanyId
          : undefined
      );

      if (response?.Status !== 1) {
        throw new Error(response?.Message || "Polygon deletion failed");
      }

      if (Number(selectedPolygon) === Number(polygon.value)) {
        setSelectedPolygon(null);
      }

      toast.success("Polygon deleted");
      await onPolygonDeleted?.();
    } catch (err) {
      const message =
        err.response?.data?.Message ||
        err.response?.data?.message ||
        err.message ||
        "Failed to delete polygon";
      toast.error(message);
    } finally {
      setDeletingPolygonId(null);
    }
  };

  const validateForm = () => {
    const errors = [];

    if (!projectName.trim()) {
      errors.push("Project name is required");
    }

    if (!selectedPolygon) {
      errors.push("Please select a polygon");
    }

    const numGridSize = parseFloat(gridSize);
    if (isNaN(numGridSize) || numGridSize < 1 || numGridSize > 10000) {
      errors.push("Grid size must be between 1 and 10000");
    }

    const numLogGridSize = parseFloat(logGridSize);
    if (
      isNaN(numLogGridSize) ||
      numLogGridSize < 1 ||
      numLogGridSize > 10000
    ) {
      errors.push("Log grid size must be between 1 and 10000");
    }

    if (runPrediction) {
      const numPredictionGrid = parseFloat(predictionGrid);
      if (
        isNaN(numPredictionGrid) ||
        numPredictionGrid < 1 ||
        numPredictionGrid > 1000
      ) {
        errors.push("Prediction grid must be between 1 and 1000");
      }
    }

    return errors;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isValidatingSiteFile || loading) return;

    const validationErrors = validateForm();
    if (validationErrors.length > 0) {
      toast.error(validationErrors.join(", "));
      return;
    }

    setLoading(true);
    // The form is reset before the "Open project" toast is used, so keep what was submitted.
    const submittedProjectName = projectName.trim();
    const submittedSessions = [...selectedSessions];
    let projectId = null;
    let projectData = null;
    let predictionResult = null;
    let buildingProcessingToastId = null;
    const completedSteps = [];

    // One progress toast for the whole creation. The backend job covers geo setup,
    // area breakup and cell sites; the site-file upload and LTE prediction are
    // separate calls that continue the same bar. Each extra stage owns a share of it.
    const EXTRA_STAGE_SHARE = { site: 4, prediction: 30 };
    const extraStages = [];
    if (siteFile) extraStages.push({ key: "site", label: "Site file" });
    if (runPrediction && selectedSessions.length > 0) extraStages.push({ key: "prediction", label: "Prediction" });
    const jobShare = 100 - extraStages.reduce((sum, stage) => sum + EXTRA_STAGE_SHARE[stage.key], 0);
    const setupStartedAt = Date.now();
    let setupToastId = null;
    let setupJobHandled = false;
    let jobStagesTotal = 2 + (selectedSessions.length > 0 ? 1 : 0);
    let setupHadIssues = false;
    let setupCancelled = false;
    let setupJobId = null;
    let setupCancelling = false;
    let lastSetupProgress = null;
    // Cancel is offered only while the backend job runs (setup, area breakup, cell sites);
    // the site-file upload and LTE prediction that follow are single calls that cannot be stopped.
    const cancelSetupJob = async () => {
      if (!setupJobId || setupCancelling) return;
      setupCancelling = true;
      if (lastSetupProgress) showSetupProgress({ ...lastSetupProgress, cancellable: true });
      try {
        await projectSetupApi.cancel(setupJobId);
      } catch (err) {
        setupCancelling = false;
        toast.warn("Could not cancel the setup. It is still running.");
        if (lastSetupProgress) showSetupProgress({ ...lastSetupProgress, cancellable: true });
      }
    };
    const showSetupProgress = ({ percent, label, stageLabel, etaSeconds = null, cancellable = false }) => {
      lastSetupProgress = { percent, label, stageLabel, etaSeconds };
      const content = (
        <ReportProgressToast
          percent={percent}
          label={label}
          stageLabel={stageLabel}
          elapsedSeconds={Math.floor((Date.now() - setupStartedAt) / 1000)}
          etaSeconds={etaSeconds}
          onCancel={cancellable ? cancelSetupJob : undefined}
          cancelling={cancellable && setupCancelling}
        />
      );
      if (setupToastId === null) {
        // type "info" from the first render: a plain loading toast is white and the white bar would be invisible
        setupToastId = toast.loading(content, { type: "info" });
      } else {
        toast.update(setupToastId, { render: content, type: "info", isLoading: true });
      }
    };
    const showExtraStage = (key, label) => {
      if (!setupJobHandled) return;
      const position = extraStages.findIndex((stage) => stage.key === key);
      const before = extraStages.slice(0, position).reduce((sum, stage) => sum + EXTRA_STAGE_SHARE[stage.key], 0);
      showSetupProgress({
        percent: jobShare + before,
        label,
        stageLabel: `Stage ${jobStagesTotal + position + 1} of ${jobStagesTotal + extraStages.length} · ${extraStages[position].label}`,
      });
    };

    // The previous step-by-step setup, kept as the fallback when the setup job is unavailable.
    const runLegacyGeoSteps = async () => {
      setCurrentStep("Generating buildings...");
      buildingProcessingToastId = toast.loading(
        "Processing building and cluster data..."
      );

      try {
        const buildingPayload = {
          WKT: selectedPolygonData.wkt,
          Name: selectedPolygonData.label || projectName.trim(),
          project_id: projectId,
          ...(userRegion ? { region: userRegion } : {}),
          ...(userCountryCode ? { country_code: userCountryCode } : {}),
        };

        const buildingRes = await buildingApi.generateBuildings(
          buildingPayload
        );

        if (buildingRes.Status === 1 || buildingRes.success) {
          toast.dismiss(buildingProcessingToastId);
          buildingProcessingToastId = null;
          toast.success(
            `Generated ${buildingRes.Stats?.extracted || 0} buildings`
          );
          completedSteps.push("buildings_generated");
        } else {
          toast.dismiss(buildingProcessingToastId);
          buildingProcessingToastId = null;
        }
      } catch (err) {
        toast.dismiss(buildingProcessingToastId);
        buildingProcessingToastId = null;
        toast.warn("Building generation skipped");
      }

      setCurrentStep(`Analyzing area (${gridSize}m grid)...`);

      try {
        const breakdownPayload = {
          WKT: selectedPolygonData.wkt,
          project_id: projectId,
          Name: projectName.trim(),
          grid: parseFloat(gridSize),
          min_samples: DEFAULT_MIN_SAMPLES,
        };

        const breakdownRes = await areaBreakdownApi.getAreaBreakdown(
          breakdownPayload
        );

        if (breakdownRes?.status === "success") {
          const details = breakdownRes.details || [];
          toast.success(
            `Area analysis complete: ${details.length} items processed`
          );
          completedSteps.push("breakdown_processed");
        }
      } catch (err) {
        toast.warn(
          "Area breakdown failed: " + (err.message || "Unknown error")
        );
      }
    };

    try {
      // Validate before creating a project or making any upload request.
      let uploadFile = siteFile;
      if (siteFile) {
        const result = await normalizeSiteUploadFile(siteFile);
        if (!result.ok) {
          setSiteValidationMessage(getSiteUploadValidationMessage(result));
          return;
        }
        uploadFile = result.file;
      }
      setCurrentStep("Creating project...");

      const projectPayload = {
        ProjectName: projectName.trim(),
        PolygonIds: [selectedPolygon],
        SessionIds: selectedSessions,
        GridSize: String(parseFloat(gridSize)),
        grid_size: String(parseFloat(gridSize)),
        LogGrid: String(parseFloat(logGridSize)),
        log_grid: String(parseFloat(logGridSize)),
        ...(Number.isFinite(scopedCompanyId) && scopedCompanyId > 0
          ? { company_id: scopedCompanyId }
          : {}),
      };

      const projectRes = await mapViewApi.createProjectWithPolygons(
        projectPayload
      );

      if (!projectRes || projectRes.Status !== 1) {
        throw new Error(projectRes?.Message || "Project creation failed");
      }

      projectId =
        projectRes?.Data?.projectId ||
        projectRes?.Data?.project_id ||
        projectRes?.Data?.id;
      if (!projectId) throw new Error("No project ID received");

      projectData = projectRes.Data?.project || projectRes.Data;
      upsertProjectInProjectsCache({
        ...(projectData || {}),
        id: projectId,
        project_name: projectData?.project_name || projectName.trim(),
        ref_session_id: Array.isArray(selectedSessions)
          ? selectedSessions.join(",")
          : projectData?.ref_session_id,
        grid_size: String(parseFloat(gridSize)),
        log_grid: String(parseFloat(logGridSize)),
        created_on: projectData?.created_on || new Date().toISOString(),
        status: projectData?.status ?? 1,
      });
      toast.success(`Project created! ID: ${projectId}`);
      completedSteps.push("project_created");

      if (selectedPolygonData?.wkt) {
        setCurrentStep("Setting up project...");
        try {
          showSetupProgress({
            percent: 0,
            label: "Starting",
            stageLabel: `Stage 1 of ${jobStagesTotal + extraStages.length} · Setup`,
          });
          const jobStatus = await runProjectSetupJob(
            {
              project_id: projectId,
              WKT: selectedPolygonData.wkt,
              Name: selectedPolygonData.label || projectName.trim(),
              area_name: projectName.trim(),
              grid: parseFloat(gridSize),
              min_samples: DEFAULT_MIN_SAMPLES,
              session_ids: selectedSessions,
              run_clutter: runClutter,
              ...(userRegion ? { region: userRegion } : {}),
              ...(userCountryCode ? { country_code: userCountryCode } : {}),
            },
            (status) => {
              setupJobHandled = true;
              if (status?.job_id) setupJobId = status.job_id;
              if (status?.cancel_requested) setupCancelling = true;
              if (status?.stages_total) jobStagesTotal = status.stages_total;
              if (status?.status && status.status !== "processing") return;
              const index = Math.min(Math.max(status?.stage_index || 1, 1), jobStagesTotal);
              showSetupProgress({
                percent: ((status?.progress || 0) * jobShare) / 100,
                label: status?.step_label || "Working",
                stageLabel: `Stage ${index} of ${jobStagesTotal + extraStages.length} · ${status?.stage_label || "Setup"}`,
                etaSeconds: status?.eta_seconds ?? null,
                cancellable: true,
              });
            }
          );
          setupJobHandled = true;
          if (jobStatus?.status === "cancelled") setupCancelled = true;
          const stageByKey = Object.fromEntries((jobStatus?.stages || []).map((stage) => [stage.key, stage]));
          if (stageByKey.setup?.state === "done") completedSteps.push("buildings_generated");
          if (stageByKey.area?.state === "done") completedSteps.push("breakdown_processed");
          if (stageByKey.sites?.state === "done") completedSteps.push("sessions_uploaded");
          (jobStatus?.stages || [])
            .filter((stage) => stage.state === "failed")
            .forEach((stage) => {
              setupHadIssues = true;
              toast.warn(`${stage.label}: ${stage.message || "could not be completed"}`);
            });
          if (jobStatus?.status === "failed") {
            setupHadIssues = true;
            toast.warn(jobStatus.error || "Project setup did not finish");
          }
        } catch (err) {
          if (err instanceof ProjectSetupUnavailableError) {
            // The setup job could not be started (for example an older backend):
            // fall back to the step-by-step calls this form always used.
            console.warn("Project setup job unavailable, using step-by-step setup:", err.message);
            if (setupToastId !== null) {
              toast.dismiss(setupToastId);
              setupToastId = null;
            }
            setupJobHandled = false;
            await runLegacyGeoSteps();
          } else {
            setupHadIssues = true;
            toast.warn(err.message || "Project setup did not finish");
          }
        }
      }

      if (siteFile && !setupCancelled) {
        setCurrentStep(`Saving ${siteFile.name} to site prediction...`);
        showExtraStage("site", "Saving site file");

        try {
          const formData = new FormData();
          formData.append("ProjectId", projectId.toString());
          formData.append("File", uploadFile);

          const uploadRes = await cellSiteApi.uploadSitePredictionCsv(formData);

          if (uploadRes.success || uploadRes.Status === 1) {
            const inserted = Number(uploadRes.Inserted ?? uploadRes.inserted ?? 0);
            const skipped = Number(uploadRes.Skipped ?? uploadRes.skipped ?? 0);
            if (skipped > 0) {
              toast.warn(`${inserted} rows uploaded; ${skipped} rows skipped. Please check the file for missing or invalid values.`, { autoClose: false });
            } else {
              toast.success(
                inserted > 0
                  ? `Site prediction saved (${inserted} rows)`
                  : "Site file processed"
              );
            }
            completedSteps.push("site_uploaded");
          }
        } catch (err) {
          toast.warn(`Site upload failed: ${err.message}`);
        }
      }

      if (selectedSessions.length > 0 && !setupJobHandled && !setupCancelled) {
        setCurrentStep(`Processing ${selectedSessions.length} sessions...`);

        try {
          const sessionPayload = {
            project_id: projectId,
            project_name: projectName.trim(),
            polygon_id: selectedPolygon,
            session_ids: selectedSessions,
            method: "noml",
          };

          const sessionRes = await cellSiteApi.uploadSessions(sessionPayload);

          if (sessionRes.success || sessionRes.Status === 1) {
            toast.success(`Processed ${selectedSessions.length} sessions`);
            completedSteps.push("sessions_uploaded");
          }
        } catch (err) {
          if (!err.message?.includes("already exists")) {
            toast.warn(`Session upload issue: ${err.message}`);
          }
        }
      }

      if (runPrediction && selectedSessions.length > 0 && !setupCancelled) {
        setCurrentStep(`Running prediction (${predictionGrid}m grid)...`);
        showExtraStage("prediction", "Running prediction");

        try {
          const predictionPayload = {
            Project_id: projectId,
            Session_ids: selectedSessions,
            indoor_mode: indoorMode,
            grid: parseFloat(predictionGrid),
          };

          const predRes = await predictionApi.runPrediction(predictionPayload);

          if (predRes.status === "success" || predRes.message) {
            predictionResult = predRes;
            toast.success(
              `Prediction complete! ${
                predRes.predictions_saved || 0
              } predictions saved`
            );
            completedSteps.push("prediction_completed");
          }
        } catch (err) {
          toast.warn(`Prediction failed: ${err.message}`);
        }
      }

      setCurrentStep("");
      if (setupToastId !== null) {
        const finalPercent = setupCancelled ? Math.round(lastSetupProgress?.percent || 0) : 100;
        toast.update(setupToastId, {
          render: (
            <ReportProgressToast
              percent={finalPercent}
              label={
                setupCancelled
                  ? "Setup cancelled. Finished steps were kept."
                  : setupHadIssues
                    ? "Project created with some steps incomplete"
                    : "Project processing completed"
              }
              elapsedSeconds={Math.floor((Date.now() - setupStartedAt) / 1000)}
              etaSeconds={null}
            />
          ),
          type: setupCancelled || setupHadIssues ? "warning" : "success",
          isLoading: false,
          autoClose: 8000,
        });
        setupToastId = null;
      } else {
        toast.success("🎉 Project created successfully!", { autoClose: 5000 });
      }

      setProjectName("");
      setSelectedPolygon(null);
      setSelectedSessions([]);
      setSiteFile(null);
      setGridSize("100");
      setLogGridSize("20");
      setRunPrediction(false);
      setRunClutter(true);
      setIndoorMode("heuristic");
      setPredictionGrid("22");
      if (fileInputRef.current) fileInputRef.current.value = null;

      if (!setupCancelled) {
        const createdName = projectData?.project_name || submittedProjectName;
        const sessionParam = submittedSessions.join(",");
        const openToastId = toast.success(
          <OpenProjectToast
            projectName={createdName}
            onOpen={() => {
              toast.dismiss(openToastId);
              const params = new URLSearchParams({ project_id: String(projectId), enableL3: "0" });
              if (sessionParam) params.set("session", sessionParam);
              navigate(`/unified-map?${params.toString()}`, {
                state: {
                  project: {
                    ...(projectData || {}),
                    id: projectId,
                    project_name: createdName,
                    ref_session_id: sessionParam,
                  },
                  source: "cloud",
                  sessionIds: submittedSessions.map(String),
                },
              });
            }}
          />,
          { autoClose: 15000, closeOnClick: false },
        );
      }

      if (onProjectCreated) {
        onProjectCreated({
          projectId,
          projectData,
          completedSteps,
          predictionResult,
          gridSize: parseFloat(gridSize),
          logGridSize: parseFloat(logGridSize),
          minSamples: DEFAULT_MIN_SAMPLES,
          predictionGrid: parseFloat(predictionGrid),
        });
      }
    } catch (err) {
      if (buildingProcessingToastId) {
        toast.dismiss(buildingProcessingToastId);
        buildingProcessingToastId = null;
      }
      if (setupToastId !== null) {
        toast.dismiss(setupToastId);
        setupToastId = null;
      }

      let errorMessage = "Failed to create project";
      if (err.response?.data?.Message) {
        errorMessage = err.response.data.Message;
      } else if (err.response?.data?.detail) {
        errorMessage = err.response.data.detail;
      } else if (err.message) {
        errorMessage = err.message;
      }

      toast.error(errorMessage, { autoClose: 8000 });
    } finally {
      if (buildingProcessingToastId) {
        toast.dismiss(buildingProcessingToastId);
      }
      if (setupToastId !== null) {
        toast.dismiss(setupToastId);
      }
      setLoading(false);
      setCurrentStep("");
    }
  };

  const canSubmit =
    projectName.trim() &&
    selectedPolygon &&
    parseFloat(gridSize) > 0 &&
    parseFloat(logGridSize) > 0;
  const isLoadingPolygons =
    parentLoading && (!polygons || polygons.length === 0);
  const scopedCompanyId = resolveCompanyId(user);

  return (
    <Card className="shadow-lg border-gray-200">
      <SiteUploadValidationDialog message={siteValidationMessage} onClose={() => setSiteValidationMessage("")} />
      <CardHeader className="pb-4">
        <CardTitle className="text-xl">Create New Project</CardTitle>
        <CardDescription className="text-gray-500">
          Set up a project with polygon, buildings, area breakdown, and optional
          prediction
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label className="text-sm font-semibold">
              Project Name <span className="text-red-500">*</span>
            </Label>
            <Input
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="e.g., City Coverage Analysis"
              disabled={loading}
              maxLength={255}
              className="h-10"
            />
          </div>

          <div className="space-y-3">
            <Label className="text-sm font-semibold">
              Select Polygon <span className="text-red-500">*</span>
            </Label>

            {isLoadingPolygons ? (
              <div className="flex items-center gap-2 p-4 bg-gray-50 rounded-lg border border-gray-200">
                <Spinner className="h-4 w-4" />
                <span className="text-sm text-gray-600">
                  Loading polygons...
                </span>
              </div>
            ) : (
              <PolygonDropdown
                polygons={polygons || []}
                selectedPolygon={selectedPolygon}
                setSelectedPolygon={setSelectedPolygon}
                disabled={loading}
                deletingPolygonId={deletingPolygonId}
                onDeletePolygon={handleDeletePolygon}
              />
            )}

            {selectedPolygonData?.wkt && (
              <div className="p-3 bg-green-50 border border-green-200 rounded-lg">
                <p className="text-xs text-green-800 font-semibold">
                  ✓ Polygon WKT loaded
                </p>
                <p
                  className="text-xs text-green-600 mt-1 truncate font-mono"
                  title={selectedPolygonData.wkt}
                >
                  {selectedPolygonData.wkt.substring(0, 80)}...
                </p>
              </div>
            )}

            {selectedPolygonData && (
              <div className="space-y-3">
                <GridSizeInput
                  gridSize={gridSize}
                  setGridSize={setGridSize}
                  disabled={loading}
                />
                <GridSizeInput
                  gridSize={logGridSize}
                  setGridSize={setLogGridSize}
                  disabled={loading}
                  label="Log Grid Size (meters)"
                  description="Grid size used by Unified Map log Grid View"
                  presets={[10, 20, 25, 50]}
                />
              </div>
            )}
          </div>

          {selectedPolygonData?.sessionIds?.length > 0 && (
            <SessionSelector
              sessions={selectedPolygonData.sessionIds}
              selectedSessions={selectedSessions}
              setSelectedSessions={setSelectedSessions}
              disabled={loading}
            />
          )}

          {selectedPolygonData && (
            <ClutterOption enabled={runClutter} setEnabled={setRunClutter} disabled={loading} />
          )}

          {selectedPolygonData && (
            <PredictionOptions
              enabled={runPrediction}
              setEnabled={setRunPrediction}
              indoorMode={indoorMode}
              setIndoorMode={setIndoorMode}
              predictionGrid={predictionGrid}
              setPredictionGrid={setPredictionGrid}
              disabled={loading}
              sessionCount={selectedSessions.length}
            />
          )}

          <details className="group">
            <summary className="cursor-pointer list-none">
              <div className="flex items-center gap-2 p-3 bg-gray-50 rounded-lg border border-gray-200 hover:bg-gray-100 transition-colors">
                <Upload className="h-4 w-4 text-gray-500" />
                <span className="text-sm font-medium text-gray-700">
                  Upload Site Data (Optional)
                </span>
                {siteFile && (
                  <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-medium">
                    1 file
                  </span>
                )}
                <ChevronDown className="h-4 w-4 ml-auto text-gray-400 group-open:rotate-180 transition-transform" />
              </div>
            </summary>

            <div className="mt-2 p-4 bg-gray-50 rounded-lg border border-gray-200 space-y-3">
              <p className="text-xs text-gray-600">
                Band and cluster are mandatory for every site row. Use decimal degrees: latitude -90 to 90, longitude -180 to 180.
              </p>
              {isValidatingSiteFile && <p role="status" className="text-sm text-gray-600">Checking required fields...</p>}
              <div className="flex justify-end">
                <Button
                  type="button"
                  onClick={() => excelApi.downloadTemplate(3)}
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Download Template
                </Button>
              </div>

              {!siteFile ? (
                <Input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv"
                  onChange={handleFileChange}
                  disabled={loading || isValidatingSiteFile}
                  className="file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
                />
              ) : (
                <div className="flex items-center justify-between p-3 bg-blue-50 border border-blue-200 rounded-lg">
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-blue-100 rounded-lg">
                      <FileText className="h-5 w-5 text-blue-600" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-blue-900">
                        {siteFile.name}
                      </p>
                      <p className="text-xs text-blue-600">
                        {(siteFile.size / 1024).toFixed(1)} KB
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={removeFile}
                    disabled={loading}
                    className="h-8 w-8 p-0 text-gray-500 hover:text-red-500 hover:bg-red-50"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>
          </details>

          

          <div className="flex justify-end pt-3">
            <Button
              type="submit"
              disabled={loading || isValidatingSiteFile || !canSubmit || isLoadingPolygons}
              className="min-w-[180px] h-10 font-semibold"
            >
              {loading ? (
                <>
                  <Spinner className="mr-2 h-6 w-6" />
                  Processing...
                </>
              ) : (
                <>
                  <Play className="mr-2 h-4 w-4" />
                  Create Project
                </>
              )}
            </Button>
          </div>

          {/* {selectedPolygonData && !loading && (
            <div className="text-xs text-gray-500 border-t border-gray-200 h-2 pt-4 mt-4">
              <p className="font-semibold text-gray-700 mb-2">Pipeline Steps:</p>
              <ol className="list-decimal list-inside space-y-1 ml-1 text-gray-600">
                <li>Create project with polygon</li>
                <li>Generate buildings from WKT</li>
                <li>Area breakdown (grid: {gridSize}m)</li>
                {selectedSessions.length > 0 && <li>Process {selectedSessions.length} session(s)</li>}
                {siteFile && <li>Upload site data</li>}
                {runPrediction && selectedSessions.length > 0 && (
                  <li className="text-purple-600">Run prediction (grid: {predictionGrid}m, mode: {indoorMode})</li>
                )}
              </ol>
            </div>
          )} */}
        </form>
      </CardContent>
    </Card>
  );
};

export default ProjectForm;
