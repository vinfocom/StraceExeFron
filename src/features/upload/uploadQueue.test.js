import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyUploadError,
  classifyUploadResponse,
  dedupeUploadFiles,
  getEligibleUploadFiles,
  runSequentialUploadBatch,
  summarizeUploadQueue,
} from "./uploadQueue.js";

const file = (name, size = 10, lastModified = 1) => ({ name, size, lastModified });

test("duplicate selections are removed using file identity", () => {
  const original = file("session.zip");
  const duplicate = file("session.zip");
  const next = dedupeUploadFiles([original], [duplicate, file("next.csv")]);
  assert.equal(next.length, 2);
  assert.equal(next[0], original);
});

test("completed, processing and unconfirmed files are excluded from the next batch", () => {
  const files = [file("queued.zip"), file("done.zip"), file("processing.zip"), file("unknown.zip"), file("failed.zip")];
  const statuses = {
    ["done.zip::10::1"]: { status: "completed" },
    ["processing.zip::10::1"]: { status: "processing" },
    ["unknown.zip::10::1"]: { status: "unconfirmed" },
    ["failed.zip::10::1"]: { status: "failed" },
  };
  assert.deepEqual(getEligibleUploadFiles(files, statuses).map((item) => item.name), ["queued.zip"]);
  assert.deepEqual(getEligibleUploadFiles(files.slice(1), statuses), []);
});

test("batch execution is sequential and preserves partial results", async () => {
  const files = [file("a.zip"), file("b.zip"), file("c.zip")];
  let active = 0;
  let peak = 0;
  const results = await runSequentialUploadBatch(files, async (item) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 2));
    active -= 1;
    return item.name === "b.zip" ? "failed" : "completed";
  });
  assert.equal(peak, 1);
  assert.deepEqual(results.map((result) => result.status), ["completed", "failed", "completed"]);
});

test("server and transport results have distinct classifications", () => {
  assert.equal(classifyUploadResponse({ Status: 1 }), "completed");
  assert.equal(classifyUploadResponse({ Status: 2 }), "processing");
  assert.equal(classifyUploadResponse({ Status: 0 }), "failed");
  assert.equal(classifyUploadResponse({ Status: 1, localOnly: true, Message: "Offline import is disabled" }), "failed");
  assert.equal(classifyUploadResponse({ Status: 1, localOnly: true, Cached: true }), "cached_offline");
  assert.equal(classifyUploadError({ isNetworkError: true }), "unconfirmed");
  assert.equal(classifyUploadError({ status: 413, response: {} }), "failed");
  assert.equal(classifyUploadError({ isCancelled: true }), "cancelled");
});

test("queue summary counts file states and transferred bytes", () => {
  const files = [file("a.zip", 100), file("b.zip", 200), file("c.zip", 300)];
  const summary = summarizeUploadQueue(files, {
    "a.zip::100::1": { status: "uploading", loadedBytes: 50 },
    "b.zip::200::1": { status: "processing", loadedBytes: 200 },
    "c.zip::300::1": { status: "failed", loadedBytes: 10 },
  });
  assert.equal(summary.selected, 3);
  assert.equal(summary.uploading, 1);
  assert.equal(summary.processing, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.totalBytes, 600);
  assert.equal(summary.transferredBytes, 260);
});
