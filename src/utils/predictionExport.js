// Data preparation for the prediction PDF export. Everything here follows the
// same rules as the stored grid on the map (UnifiedMapView -> storedDeltaGridCells),
// so the PDF shows exactly the pixels and values the user sees on screen.

export const EXPORT_METRICS = [
  { key: "rsrp", label: "RSRP" },
  { key: "rsrq", label: "RSRQ" },
  { key: "sinr", label: "SINR" },
  { key: "pci", label: "Best PCI" },
];

export const EXPORT_AGGREGATIONS = [
  { key: "max", label: "Maximum" },
  { key: "avg", label: "Average" },
  { key: "min", label: "Minimum" },
];

export const BASELINE_KEY = "baseline";

const finite = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const responseRoot = (response) =>
  response?.data && typeof response.data === "object" && !Array.isArray(response.data)
    ? response.data
    : response || {};

/**
 * Choices for one project: Baseline plus the scenarios that have saved results.
 * The response of GetOptimizationScenarios is the only source, so nothing is
 * listed that the project does not have.
 */
export const buildExportOptions = (response) => {
  const root = responseRoot(response);
  const rows = [root?.Data, root?.data?.Data, root?.data, response?.data].find(Array.isArray) || [];
  const byId = new Map();
  rows.forEach((row) => {
    const id = finite(row?.public_scenario_id ?? row?.publicScenarioId ?? row?.scenario_id ?? row?.id);
    if (!id || id <= 0 || byId.has(id)) return;
    byId.set(id, {
      key: `scenario:${id}`,
      kind: "scenario",
      scenarioId: id,
      siteScenarioId: finite(row?.site_prediction_scenario_id ?? row?.sitePredictionScenarioId) || id,
      label: String(row?.scenario_name ?? row?.name ?? "").trim() || `Scenario ${id}`,
    });
  });
  const scenarios = [...byId.values()].sort((a, b) => a.scenarioId - b.scenarioId);
  const nameCounts = new Map();
  scenarios.forEach(({ label }) => nameCounts.set(label, (nameCounts.get(label) || 0) + 1));
  return [
    { key: BASELINE_KEY, kind: "baseline", scenarioId: null, siteScenarioId: null, label: "Baseline" },
    // Two scenarios may carry the same name; the number keeps them apart.
    ...scenarios.map((item) =>
      nameCounts.get(item.label) > 1 || item.label === "Baseline"
        ? { ...item, label: `${item.label} (Scenario ${item.scenarioId})` }
        : item,
    ),
  ];
};

/** `{ grids, gridSize }` from a GetGridAnalytics / ComputeAndStore response. */
export const readGridResponse = (response, fallbackGridSize) => {
  const root = responseRoot(response);
  const data =
    root?.Data && typeof root.Data === "object"
      ? root.Data
      : root?.data && typeof root.data === "object"
        ? root.data
        : null;
  return {
    grids: Array.isArray(data?.grids) ? data.grids : [],
    gridSize: finite(data?.grid_size_meters ?? data?.gridSizeMeters) || fallbackGridSize,
  };
};

const sideOf = (variant) => (variant === "scenario" ? "optimized" : "baseline");

/** Grid column of a KPI; PCI is the one with the strongest RSRP, like the Best PCI layer. */
const metricField = (metric, aggregation) =>
  metric === "pci" ? `best_pci_${aggregation}` : `${aggregation}_${metric}`;

/** True when the grid was stored before PCI was saved with it, so it has to be computed again. */
export const gridLacksPci = (grids, variant) =>
  grids.length > 0 && grids.every((row) => finite(row?.[sideOf(variant)]?.best_pci_avg) === null);

/** The map's colour for every PCI in the cells and on the sites: `{ pci: "#rrggbb" }`. */
export const buildExportPciColors = (selections, colorOf) => {
  const pcis = new Set(
    selections.flatMap(({ cells, sites }) => [...(cells.pci || []), ...sites.flatMap((site) => site.pcis)]),
  );
  return Object.fromEntries(
    [...pcis].filter((pci) => pci !== null).map((pci) => [pci, normalizeHexColor(colorOf(pci))]),
  );
};

/**
 * Stored grid rows -> compact columns for the PDF service.
 * `variant` is "baseline" or "scenario" (its optimized values).
 */
export const buildExportCells = (grids, { variant, aggregation, metrics, gridSize }) => {
  const side = sideOf(variant);
  const maxCellMeters = Math.max(5, Number(gridSize) || 50) * 1.75;
  const byBounds = new Map();

  grids.forEach((row) => {
    const bounds = [row?.min_lon, row?.min_lat, row?.max_lon, row?.max_lat].map(finite);
    if (bounds.includes(null)) return;
    const [minLon, minLat, maxLon, maxLat] = bounds;
    const centerLat = finite(row?.center_lat) ?? (minLat + maxLat) / 2;
    const height = Math.abs(maxLat - minLat) * 111320;
    const width =
      Math.abs(maxLon - minLon) * 111320 * Math.max(Math.abs(Math.cos((centerLat * Math.PI) / 180)), 1e-6);
    if (height > maxCellMeters || width > maxCellMeters) return;

    const values = metrics.map((metric) => finite(row?.[side]?.[metricField(metric, aggregation)]));
    // A pixel without any value for this selection is not part of it: a
    // scenario grid also stores the cells only the baseline covers.
    // A predicted pixel without a PCI still counts, as "No PCI".
    const predicted = metrics.includes("pci") && finite(row?.[side]?.[`${aggregation}_rsrp`]) !== null;
    if (!predicted && values.every((value) => value === null)) return;
    const samples = (finite(row?.baseline?.point_count) || 0) + (finite(row?.optimized?.point_count) || 0);
    const key = bounds.map((value) => value.toFixed(7)).join("|");
    const existing = byBounds.get(key);
    if (!existing || samples > existing.samples) byBounds.set(key, { bounds, values, samples });
  });

  const cells = { bounds: [] };
  metrics.forEach((metric) => {
    cells[metric] = [];
  });
  byBounds.forEach((cell) => {
    cells.bounds.push(cell.bounds);
    metrics.forEach((metric, index) => cells[metric].push(cell.values[index]));
  });
  return cells;
};

const normalizeHexColor = (value) => {
  const raw = String(value || "").trim();
  if (/^#[0-9a-f]{3}$/i.test(raw)) return `#${[...raw.slice(1)].map((c) => c + c).join("")}`;
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(raw)) return raw.slice(0, 7);
  return "#808080";
};

/** The client's configured ranges for each KPI, in the form the PDF service needs. */
export const buildExportThresholds = (thresholds, metrics) =>
  Object.fromEntries(
    metrics.map((metric) => [
      metric,
      (Array.isArray(thresholds?.[metric]) ? thresholds[metric] : [])
        .filter((row) => row?.color)
        .map((row) => ({ min: finite(row.min), max: finite(row.max), color: normalizeHexColor(row.color) }))
        .filter((row) => row.min !== null && row.max !== null),
    ]),
  );

/** Outer ring of every project polygon as [lon, lat] points. */
export const buildExportPolygons = (polygons) =>
  (Array.isArray(polygons) ? polygons : [])
    .map((polygon) =>
      (Array.isArray(polygon?.paths?.[0]) ? polygon.paths[0] : [])
        .map((point) => [finite(point?.lng), finite(point?.lat)])
        .filter((point) => !point.includes(null)),
    )
    .filter((ring) => ring.length >= 3);

const text = (value) => String(value ?? "").trim();
const siteKey = (row, withCell) =>
  [text(row?.site), Number(row?.sector) || text(row?.sector), withCell ? text(row?.cellId ?? row?.cell_id) : ""]
    .join("|")
    .toLowerCase();

const COMPARED_FIELDS = [
  { label: "Azimuth", unit: "°", read: (row) => row?.azimuth },
  { label: "Electrical tilt", unit: "°", read: (row) => row?.eTilt ?? row?.e_tilt },
  { label: "Mechanical tilt", unit: "°", read: (row) => row?.mTilt ?? row?.m_tilt },
  { label: "Height", unit: " m", read: (row) => row?.height },
  { label: "Tx power", unit: " dBm", read: (row) => row?.txPower ?? row?.tx_power },
  { label: "EARFCN", unit: "", read: (row) => row?.earfcn },
  { label: "PCI", unit: "", read: (row) => row?.pci },
];

const round = (value) => Math.round(value * 100) / 100;

const distanceMeters = (a, b) => {
  const north = (Number(a.lat) - Number(b.lat)) * 111320;
  const east = (Number(a.lng) - Number(b.lng)) * 111320 * Math.cos((Number(a.lat) * Math.PI) / 180);
  return Math.hypot(north, east);
};

const describeChanges = (row, base) => {
  const changes = COMPARED_FIELDS.flatMap(({ label, unit, read }) => {
    const [before, after] = [finite(read(base)), finite(read(row))];
    if (before === null || after === null || Math.abs(before - after) < 0.005) return [];
    return [`${label} ${round(before)}${unit} to ${round(after)}${unit}`];
  });
  const moved = distanceMeters(row, base);
  return moved >= 1 ? [`Moved ${Math.round(moved)} m`, ...changes] : changes;
};

const STATUS_ORDER = { baseline: 0, changed: 1, added: 2 };

/**
 * Site sectors of one selection for the PDF: the markers (one per position and
 * direction, because a site repeats per band) and the list of changes.
 *
 * Each scenario sector is compared with the project's baseline sectors. The
 * saved `status` is not used: an added site that was edited afterwards is
 * stored as "updated". The cell id alone does not identify a sector either,
 * because added sites can reuse the id of an existing cell.
 */
export const buildExportSites = (rows, baselineRows = null) => {
  const byCell = new Map();
  const bySector = new Map();
  (baselineRows || []).forEach((row) => {
    byCell.set(siteKey(row, true), row);
    bySector.set(siteKey(row, false), row);
  });

  const markers = new Map();
  const changes = [];
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const lat = finite(row?.lat);
    const lon = finite(row?.lng);
    if (lat === null || lon === null || Math.abs(lat) > 85 || Math.abs(lon) > 180) return;
    const azimuth = finite(row?.azimuth);
    const site = text(row?.site);
    let status = "baseline";
    if (baselineRows) {
      const base = byCell.get(siteKey(row, true)) || bySector.get(siteKey(row, false));
      const detail = base
        ? describeChanges(row, base)
        : COMPARED_FIELDS.slice(0, 5).flatMap(({ label, unit, read }) => {
            const value = finite(read(row));
            return value === null ? [] : [`${label} ${round(value)}${unit}`];
          });
      if (!base) status = "added";
      else if (detail.length > 0) status = "changed";
      if (status !== "baseline") {
        changes.push({ status, site, sector: text(row?.sector), cell: text(row?.cellId ?? row?.cell_id), detail: detail.join(", ") });
      }
    }
    const pci = finite(row?.pci);
    const key = `${lat.toFixed(6)}|${lon.toFixed(6)}|${azimuth}`;
    const marker = markers.get(key) || { lat, lon, azimuth, status, site, sector: text(row?.sector), pcis: [] };
    if (STATUS_ORDER[status] > STATUS_ORDER[marker.status]) Object.assign(marker, { status, site });
    if (pci !== null && !marker.pcis.includes(pci)) marker.pcis.push(pci); // bands may use different PCIs
    markers.set(key, marker);
  });
  return { sites: [...markers.values()], changes };
};

export const exportFileName = (projectName, projectId, date = new Date()) => {
  const name = String(projectName || "").trim().replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 60);
  return `Prediction_${name || `project_${projectId}`}_${date.toISOString().slice(0, 10)}.pdf`;
};
