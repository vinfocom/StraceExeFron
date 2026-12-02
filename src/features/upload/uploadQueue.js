export const getUploadFileKey = (file) =>
  `${file?.name || ""}::${file?.size || 0}::${file?.lastModified || 0}`;

export const dedupeUploadFiles = (existing, incoming) => {
  const result = [...existing];
  const seen = new Set(result.map(getUploadFileKey));
  for (const file of incoming) {
    const key = getUploadFileKey(file);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(file);
  }
  return result;
};

export const getEligibleUploadFiles = (files, statuses = {}) =>
  files.filter((file) => [undefined, "queued", "ready"].includes(statuses[getUploadFileKey(file)]?.status));

export const runSequentialUploadBatch = async (files, uploadOne) => {
  const results = [];
  for (const file of files) results.push({ file, status: await uploadOne(file) });
  return results;
};

export const summarizeUploadQueue = (files, statuses = {}) => {
  const summary = { selected: files.length, queued: 0, uploading: 0, processing: 0, completed: 0, failed: 0, unconfirmed: 0, cachedOffline: 0, totalBytes: 0, transferredBytes: 0 };
  for (const file of files) {
    summary.totalBytes += Number(file?.size) || 0;
    const status = statuses[getUploadFileKey(file)] || { status: "queued" };
    if (status.status === "queued" || status.status === "ready") summary.queued += 1;
    else if (status.status === "uploading" || status.status === "validating") summary.uploading += 1;
    else if (status.status === "processing") summary.processing += 1;
    else if (status.status === "completed") summary.completed += 1;
    else if (status.status === "failed") summary.failed += 1;
    else if (status.status === "unconfirmed") summary.unconfirmed += 1;
    else if (status.status === "cached_offline") summary.cachedOffline += 1;
    summary.transferredBytes += Math.min(Number(status.loadedBytes) || 0, Number(file?.size) || 0);
  }
  return summary;
};

export const classifyUploadResponse = (response) => {
  if (response?.localOnly) {
    const message = String(response?.Message ?? response?.message ?? "").toLowerCase();
    if (/disabled|not cached|not stored/.test(message)) return "failed";
    return response?.Cached === true || response?.Queued === true || response?.cached === true ? "cached_offline" : "unconfirmed";
  }
  if (Number(response?.Status ?? response?.status) === 1) return "completed";
  if (Number(response?.Status ?? response?.status) === 2) return "processing";
  return "failed";
};

export const classifyUploadError = (error) => {
  if (error?.isCancelled || error?.code === "ERR_CANCELED" || error?.name === "AbortError") return "cancelled";
  if (error?.isNetworkError || !error?.response || /timeout|timed out|no response|network error/i.test(String(error?.message || ""))) return "unconfirmed";
  return "failed";
};

export const getUploadResponseDetails = (response = {}) => ({
  message: response?.Message ?? response?.message ?? "",
  uploadIds: (response?.UploadIds ?? response?.uploadIds ?? [response?.UploadId ?? response?.uploadId]).filter((id) => id != null).concat(
    (response?.Failures ?? response?.failures ?? []).map((failure) => failure?.UploadHistoryId ?? failure?.uploadHistoryId ?? failure?.upload_history_id).filter((id) => id != null),
  ),
  failures: response?.Failures ?? response?.failures ?? [],
});
