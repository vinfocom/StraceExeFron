import test from "node:test";
import assert from "node:assert/strict";
import {
  buildExportCells,
  buildExportOptions,
  buildExportPciColors,
  buildExportPolygons,
  buildExportSites,
  buildExportThresholds,
  gridLacksPci,
  readGridResponse,
} from "./predictionExport.js";

const cell = (index, extra) => ({
  min_lon: 85 + index * 0.0002,
  max_lon: 85 + (index + 1) * 0.0002,
  min_lat: 22,
  max_lat: 22.0002,
  center_lat: 22.0001,
  baseline: { point_count: 1 },
  optimized: {},
  ...extra,
});

test("options come only from the project's own scenarios", () => {
  assert.deepEqual(buildExportOptions({ Status: 1, Data: [] }).map((o) => o.label), ["Baseline"]);
  const options = buildExportOptions({
    Data: [
      { public_scenario_id: 3, scenario_name: "Tilt" },
      { public_scenario_id: 1, scenario_name: "" },
      { public_scenario_id: 3, scenario_name: "Tilt" },
      { public_scenario_id: 2, scenario_name: "Tilt", site_prediction_scenario_id: 5 },
    ],
  });
  assert.deepEqual(options.map((o) => o.label), ["Baseline", "Scenario 1", "Tilt (Scenario 2)", "Tilt (Scenario 3)"]);
  assert.deepEqual(options.map((o) => o.siteScenarioId), [null, 1, 5, 3]);
});

test("cells use the chosen side and aggregation, and skip pixels without a value", () => {
  const grids = [
    cell(0, { baseline: { max_rsrp: -80, avg_rsrp: -85 }, optimized: { max_rsrp: -70 } }),
    cell(1, { baseline: { max_rsrp: -90 }, optimized: { max_rsrp: null } }),
    cell(2, { baseline: {}, optimized: { max_rsrp: 0, max_sinr: 3 } }),
  ];
  const options = { aggregation: "max", metrics: ["rsrp", "sinr"], gridSize: 20 };
  assert.deepEqual(buildExportCells(grids, { ...options, variant: "baseline" }).rsrp, [-80, -90]);
  const scenario = buildExportCells(grids, { ...options, variant: "scenario" });
  assert.deepEqual(scenario.rsrp, [-70, 0]);
  assert.deepEqual(scenario.sinr, [null, 3]);
  assert.equal(scenario.bounds.length, 2);
  assert.deepEqual(buildExportCells(grids, { ...options, aggregation: "avg", variant: "baseline" }).rsrp, [-85]);
});

test("best PCI follows the aggregation and keeps predicted pixels without a PCI", () => {
  const grids = [
    cell(0, { baseline: { max_rsrp: -80, best_pci_max: 12, best_pci_avg: 11 } }),
    cell(1, { baseline: { max_rsrp: -90, best_pci_max: null }, optimized: { best_pci_avg: 7 } }),
    cell(2, { baseline: {} }),
  ];
  const options = { variant: "baseline", aggregation: "max", metrics: ["pci"], gridSize: 20 };
  assert.deepEqual(buildExportCells(grids, options).pci, [12, null]);
  assert.deepEqual(buildExportCells(grids, { ...options, aggregation: "avg" }).pci, [11]);
  assert.equal(gridLacksPci(grids, "baseline"), false);
  assert.equal(gridLacksPci(grids.slice(1), "baseline"), true);
  assert.equal(gridLacksPci([], "baseline"), false);
  const { sites } = buildExportSites([
    { site: "1", sector: "1", cellId: "7", lat: 22, lng: 85, azimuth: 0, pci: 12 },
    { site: "1", sector: "1", cellId: "8", lat: 22, lng: 85, azimuth: 0, pci: 40 },
    { site: "2", sector: "1", cellId: "9", lat: 22.1, lng: 85, azimuth: 0, pci: null },
  ]);
  assert.deepEqual(sites.map((site) => site.pcis), [[12, 40], []]);
  assert.deepEqual(buildExportPciColors([{ cells: { pci: [12, null] }, sites }], (pci) => (pci === 12 ? "#abc" : "#010203")), {
    12: "#aabbcc",
    40: "#010203",
  });
});

test("oversized cells are dropped and duplicate cells keep the better sampled one", () => {
  const grids = [
    cell(0, { baseline: { max_rsrp: -80, point_count: 1 } }),
    cell(0, { baseline: { max_rsrp: -75, point_count: 4 } }),
    cell(5, { max_lat: 22.01, baseline: { max_rsrp: -60 } }),
  ];
  const cells = buildExportCells(grids, { variant: "baseline", aggregation: "max", metrics: ["rsrp"], gridSize: 20 });
  assert.deepEqual(cells.rsrp, [-75]);
});

test("response, thresholds, polygons and sites", () => {
  assert.deepEqual(readGridResponse({ Status: 1, Data: null }, 30), { grids: [], gridSize: 30 });
  assert.equal(readGridResponse({ data: { Data: { grid_size_meters: 20, grids: [1] } } }, 30).gridSize, 20);
  assert.deepEqual(
    buildExportThresholds(
      { rsrp: [{ min: "-140", max: "-105", color: "#f00" }, { min: "", max: 1, color: "#ffffff" }] },
      ["rsrp", "sinr"],
    ),
    { rsrp: [{ min: -140, max: -105, color: "#ff0000" }], sinr: [] },
  );
  const ring = [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }, { lat: 5, lng: 6 }];
  assert.deepEqual(buildExportPolygons([{ paths: [ring] }, { paths: [] }]), [[[2, 1], [4, 3], [6, 5]]]);
});

test("sites: added and changed sectors are found by comparing with the baseline", () => {
  const base = [
    { site: "104", sector: "1.0", cellId: "4433", lat: 22, lng: 85, azimuth: 40, eTilt: 2, mTilt: 4 },
    { site: "104", sector: "2.0", cellId: "4434", lat: 22, lng: 85, azimuth: 190, eTilt: 2, mTilt: 4 },
  ];
  assert.deepEqual(buildExportSites([...base, base[0]]).sites.map((s) => s.status), ["baseline", "baseline"]);

  const { sites, changes } = buildExportSites(
    [
      { ...base[0], sector: "1", eTilt: 4 },
      base[1],
      // New site, stored as "updated" and reusing an existing cell id.
      { site: "new01", sector: "1", cellId: "4433", status: "updated", lat: 22.01, lng: 85, azimuth: 30, eTilt: 2 },
    ],
    base,
  );
  assert.deepEqual(sites.map((s) => s.status), ["changed", "baseline", "added"]);
  assert.deepEqual(changes.map((c) => [c.status, c.site, c.detail]), [
    ["changed", "104", "Electrical tilt 2° to 4°"],
    ["added", "new01", "Azimuth 30°, Electrical tilt 2°"],
  ]);
});

test("sites: a moved sector is reported as changed", () => {
  const base = [{ site: "1", sector: "1", cellId: "7", lat: 22, lng: 85, azimuth: 0 }];
  const { changes } = buildExportSites([{ ...base[0], lat: 22.001 }], base);
  assert.equal(changes[0].detail, "Moved 111 m");
});
