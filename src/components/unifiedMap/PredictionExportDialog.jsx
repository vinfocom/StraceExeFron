import React, { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "react-toastify";
import { gridAnalyticsApi, predictionExportApi } from "@/api/apiEndpoints";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { fetchAllSitePredictionRows, processSitePredictionResponse } from "@/hooks/useSiteData";
import { getRegisteredColor } from "@/utils/colorUtils";
import { getPciColor } from "@/utils/metrics";
import {
  BASELINE_KEY,
  EXPORT_AGGREGATIONS,
  EXPORT_METRICS,
  buildExportCells,
  buildExportOptions,
  buildExportPciColors,
  buildExportPolygons,
  buildExportSites,
  buildExportThresholds,
  exportFileName,
  gridLacksPci,
  readGridResponse,
} from "@/utils/predictionExport";
import ReportProgressToast from "./ReportProgressToast";

const POLL_INTERVAL_MS = 1000;
const MAX_STATUS_ERRORS = 30;
const EXPORT_TIMEOUT_MS = 30 * 60 * 1000;
const ALL_METRIC_KEYS = EXPORT_METRICS.map(({ key }) => key);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const errorText = (error) =>
  error?.response?.data?.error || error?.response?.data?.Message || error?.message || "Export failed.";

const downloadBlob = (blob, filename) => {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
};

/**
 * The stored grid of one selection; computed once when it was never stored (or
 * was stored before PCI was saved with it and PCI is wanted), like the map does.
 */
const loadGrid = async (option, { projectId, technology, gridSize, needsPci }) => {
  const isScenario = option.kind === "scenario";
  const scenario_id = isScenario ? option.scenarioId : undefined;
  const stored = readGridResponse(
    await gridAnalyticsApi.getGridAnalytics({
      projectId,
      version: isScenario ? "updated" : "original",
      scenario_id,
      technology,
    }),
    gridSize,
  );
  const outdated = needsPci && gridLacksPci(stored.grids, option.kind);
  if (stored.grids.length > 0 && !outdated) return stored;
  const size = stored.grids.length > 0 ? stored.gridSize : gridSize;
  const compute = async () =>
    readGridResponse(
      await gridAnalyticsApi.computeAndStoreGridAnalytics({ projectId, gridSize: size, scenario_id, technology }),
      size,
    );
  if (!outdated) return compute();
  // The other KPIs are still usable when computing again fails.
  const computed = await compute().catch(() => stored);
  return computed.grids.length > 0 ? computed : stored;
};

const fetchSiteRows = async (projectId, version, scenario) => {
  const response = await fetchAllSitePredictionRows({ projectId, version, scenario });
  return processSitePredictionResponse(response, version).rows;
};

/** Sites of one selection; a scenario's sectors are marked as added / changed against the baseline. */
const loadSites = async (option, projectId, baselineRows) => {
  const base = await baselineRows;
  if (option.kind !== "scenario") return buildExportSites(base);
  const rows = await fetchSiteRows(projectId, "combined", option.siteScenarioId);
  // A scenario that changed no site has no rows of its own.
  return buildExportSites(rows.length > 0 ? rows : base, base);
};

function CheckRow({ checked, onChange, children }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-slate-100">
      <input type="checkbox" className="h-4 w-4 shrink-0 accent-blue-600" checked={checked} onChange={onChange} />
      <span className="min-w-0 break-words">{children}</span>
    </label>
  );
}

/**
 * "Export" in the unified map header: pick Baseline and/or any of the open
 * project's scenarios, the KPIs and the pixel value, and download one PDF.
 * `context` carries what the map currently shows (see UnifiedMapView).
 */
export default function PredictionExportDialog({ open, onOpenChange, projectId, projectName, context }) {
  const numericProjectId = Number(projectId);
  const [list, setList] = useState(null); // null while loading, then { options } or { error }
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedKeys, setSelectedKeys] = useState([]);
  const [metrics, setMetrics] = useState(ALL_METRIC_KEYS);
  const [aggregation, setAggregation] = useState("max");
  const [running, setRunning] = useState(false);
  const contextRef = useRef(context);
  useEffect(() => {
    contextRef.current = context;
  }, [context]);

  // Ask the server every time the dialog opens, so a scenario that was just
  // created, renamed or deleted is right without reloading the page.
  useEffect(() => {
    if (!open || !(numericProjectId > 0)) return undefined;
    let cancelled = false;
    const shown = contextRef.current || {};
    setList(null);
    setSelectedKeys([]);
    setAggregation("max");
    gridAnalyticsApi
      .getOptimizationScenarios({ projectId: numericProjectId }, { dedupe: false })
      .then((response) => {
        if (cancelled) return;
        const options = buildExportOptions(response);
        // Start with the baseline and the scenario that is on the map.
        const shownKey = shown.version === "original" ? BASELINE_KEY : `scenario:${shown.scenarioId}`;
        setList({ options });
        setSelectedKeys(
          options.map(({ key }) => key).filter((key) => key === BASELINE_KEY || key === shownKey),
        );
      })
      .catch((error) => {
        if (!cancelled) setList({ error: errorText(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [open, numericProjectId, reloadKey]);

  const options = list?.options || [];
  const selected = options.filter(({ key }) => selectedKeys.includes(key));
  const allSelected = options.length > 0 && selected.length === options.length;
  const canExport = selected.length > 0 && metrics.length > 0 && !running;
  const technology = String(context?.technology || "ALL").toUpperCase();
  const technologyLabel = technology === "ALL" ? "All technologies" : technology.split(",").join(", ");

  const toggleSelection = (key) =>
    setSelectedKeys((previous) =>
      previous.includes(key) ? previous.filter((item) => item !== key) : [...previous, key],
    );
  const toggleMetric = (key) =>
    setMetrics((previous) =>
      ALL_METRIC_KEYS.filter((item) => (item === key ? !previous.includes(item) : previous.includes(item))),
    );

  const runExport = async () => {
    if (!canExport) return;
    setRunning(true);
    onOpenChange(false);

    const startedAt = Date.now();
    let exportId = null;
    let cancelling = false;
    let progress = { percent: 0, label: "Loading prediction data" };
    const toastId = toast.loading("Preparing export...");

    const showProgress = (next) => {
      progress = { ...progress, ...next };
      toast.update(toastId, {
        render: (
          <ReportProgressToast
            {...progress}
            elapsedSeconds={(Date.now() - startedAt) / 1000}
            onCancel={cancel}
            cancelling={cancelling}
          />
        ),
        type: "info",
        isLoading: true,
      });
    };
    async function cancel() {
      if (cancelling) return;
      cancelling = true;
      showProgress();
      if (!exportId) return; // still loading data: the steps below stop by themselves
      try {
        await predictionExportApi.cancel(exportId);
      } catch {
        cancelling = false;
        toast.warn("Could not cancel the export. It is still running.");
      }
    }
    const finish = (render, type) =>
      toast.update(toastId, {
        render,
        type,
        isLoading: false,
        autoClose: type === "error" ? 8000 : 4000,
        closeButton: true,
      });

    try {
      const gridSize = Math.max(5, Number(context?.gridSize) || 50);
      const selections = [];
      const empty = [];
      let sitesMissing = false;
      const baselineRows = fetchSiteRows(numericProjectId, "original");
      baselineRows.catch(() => {}); // handled where each selection loads its sites
      for (const [index, option] of selected.entries()) {
        if (cancelling) break;
        showProgress({
          percent: (20 * index) / selected.length,
          label: `Loading ${option.label} (${index + 1} of ${selected.length})`,
        });
        const [grid, siteData] = await Promise.all([
          loadGrid(option, { projectId: numericProjectId, technology, gridSize, needsPci: metrics.includes("pci") }),
          loadSites(option, numericProjectId, baselineRows).catch(() => {
            sitesMissing = true;
            return { sites: [], changes: [] };
          }),
        ]);
        const cells = buildExportCells(grid.grids, {
          variant: option.kind,
          aggregation,
          metrics,
          gridSize: grid.gridSize,
        });
        if (cells.bounds.length === 0) empty.push(option.label);
        else {
          selections.push({
            label: option.label,
            grid_size: grid.gridSize,
            cells,
            sites: siteData.sites,
            site_changes: siteData.changes,
          });
        }
      }
      if (cancelling) {
        finish("Export cancelled.", "info");
        return;
      }
      if (empty.length > 0) {
        throw new Error(
          `No prediction results (${technologyLabel}) for ${empty.join(", ")}. Run the prediction first or untick it.`,
        );
      }

      const started = await predictionExportApi.generate({
        project_id: numericProjectId,
        project_name: projectName || "",
        technology: technologyLabel,
        aggregation,
        metrics,
        // Nearly solid, so the pixels keep the colours of the legend on paper.
        opacity: Math.max(0.85, Number(context?.opacity) || 0),
        thresholds: buildExportThresholds(context?.thresholds, metrics.filter((metric) => metric !== "pci")),
        pci_colors: metrics.includes("pci")
          ? buildExportPciColors(selections, (pci) => getRegisteredColor("pci", pci) || getPciColor(pci))
          : {},
        polygons: buildExportPolygons(context?.polygons),
        selections,
      });
      exportId = started?.export_id;
      if (!exportId) throw new Error("The export service did not start the export.");
      if (cancelling) await predictionExportApi.cancel(exportId).catch(() => {});

      let status = null;
      let statusErrors = 0;
      while (Date.now() - startedAt < EXPORT_TIMEOUT_MS) {
        try {
          status = await predictionExportApi.getStatus(exportId);
          statusErrors = 0;
        } catch (error) {
          statusErrors += 1;
          if (statusErrors >= MAX_STATUS_ERRORS) throw error;
          await wait(POLL_INTERVAL_MS);
          continue;
        }
        if (status?.status !== "processing") break;
        showProgress({
          percent: 20 + 0.8 * (Number(status.progress) || 0),
          label: status.step_label,
          etaSeconds: status.eta_seconds,
        });
        await wait(POLL_INTERVAL_MS);
      }
      if (status?.status === "cancelled") {
        finish("Export cancelled.", "info");
        return;
      }
      if (status?.status !== "ready") throw new Error(status?.error || "The export did not finish in time.");

      const file = await predictionExportApi.download(exportId);
      downloadBlob(
        file instanceof Blob ? file : new Blob([file], { type: "application/pdf" }),
        exportFileName(projectName, numericProjectId),
      );
      finish(
        sitesMissing ? "Export downloaded, but some site markers could not be loaded." : "Export downloaded.",
        sitesMissing ? "warning" : "success",
      );
    } catch (error) {
      console.error("Prediction export failed:", error);
      finish(errorText(error), "error");
    } finally {
      setRunning(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Export prediction to PDF" style={{ width: "min(460px, 92vw)" }}>
        <div className="space-y-4 text-slate-900">
          <div>
            <h2 className="text-lg font-semibold">Export prediction to PDF</h2>
            <p className="text-sm text-slate-600">
              {projectName || `Project ${projectId}`}, {technologyLabel}
            </p>
          </div>

          <section>
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Predictions</h3>
              {options.length > 1 && (
                <button
                  type="button"
                  className="text-xs font-medium text-blue-700 hover:underline"
                  onClick={() => setSelectedKeys(allSelected ? [] : options.map(({ key }) => key))}
                >
                  {allSelected ? "Clear all" : "Select all"}
                </button>
              )}
            </div>
            <div className="max-h-56 overflow-y-auto rounded border border-slate-300 p-1">
              {!list && (
                <div className="flex items-center gap-2 px-2 py-2 text-sm text-slate-600">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading scenarios...
                </div>
              )}
              {list?.error && (
                <div className="px-2 py-2 text-sm text-red-700">
                  Could not load the scenarios: {list.error}{" "}
                  <button
                    type="button"
                    className="font-medium underline"
                    onClick={() => setReloadKey((key) => key + 1)}
                  >
                    Try again
                  </button>
                </div>
              )}
              {options.map((option) => (
                <CheckRow
                  key={option.key}
                  checked={selectedKeys.includes(option.key)}
                  onChange={() => toggleSelection(option.key)}
                >
                  {option.label}
                </CheckRow>
              ))}
            </div>
            {options.length === 1 && (
              <p className="mt-1 text-xs text-slate-600">This project has no saved scenario results yet.</p>
            )}
            {selected.length > 1 && (
              <p className="mt-1 text-xs text-slate-600">A comparison page is added for each KPI, and a summary at the end.</p>
            )}
          </section>

          <section>
            <h3 className="mb-1 text-sm font-semibold">KPIs</h3>
            <div className="flex flex-wrap gap-2">
              {EXPORT_METRICS.map(({ key, label }) => (
                <CheckRow key={key} checked={metrics.includes(key)} onChange={() => toggleMetric(key)}>
                  {label}
                </CheckRow>
              ))}
            </div>
          </section>

          <label className="block text-sm font-semibold">
            Pixel value
            <select
              className="mt-1 block w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm font-normal"
              value={aggregation}
              onChange={(event) => setAggregation(event.target.value)}
            >
              {EXPORT_AGGREGATIONS.map(({ key, label }) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              className="bg-blue-600 text-white hover:bg-blue-500"
              disabled={!canExport}
              onClick={runExport}
            >
              {running ? "Exporting..." : "Export PDF"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
