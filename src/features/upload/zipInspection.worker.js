import JSZip from "jszip";

const MAX_INSPECT_BYTES = 32 * 1024 * 1024;
const MAX_ENTRIES = 2000;

const categorize = (path) => {
  const name = path.toLowerCase();
  if (/networklogoffline.*\.csv$/.test(name)) return "NetworkLogOffline CSV";
  if (/networklog.*\.csv$/.test(name)) return "NetworkLog CSV";
  if (/l3.*\.csv$/.test(name)) return "L3 CSV";
  if (/event.*\.csv$/.test(name)) return "Event CSV";
  if (/insight.*\.txt$/.test(name)) return "Insights text";
  if (/session.*param|param.*session/.test(name)) return "Session parameters";
  if (/\.(png|jpe?g|webp|bmp)$/.test(name)) return "Screenshot or image";
  if (/\.ndjson$/.test(name)) return "Offline NDJSON payload";
  if (/\.zip$/.test(name)) return "Nested archive (not expanded)";
  return "Additional diagnostic file";
};

self.onmessage = async ({ data }) => {
  const { id, file } = data || {};
  try {
    const extension = String(file?.name || "").toLowerCase().split(".").pop();
    if (!file || !["zip", "csv"].includes(extension)) throw new Error("Choose a CSV or ZIP file.");
    if (file.size === 0) throw new Error("The selected file is empty.");
    if (file.size > 523239424) throw new Error("File exceeds the multipart-aware 499 MiB upload limit.");

    if (extension === "csv") {
      const header = (await file.slice(0, 64 * 1024).text()).split(/\r?\n/, 1)[0] || "";
      const columns = header.split(",").map((value) => value.trim().replace(/^"|"$/g, "")).filter(Boolean);
      self.postMessage({ id, valid: true, kind: "csv", columns, warning: columns.length ? "Header inspected; backend remains authoritative for CSV compatibility." : "Could not identify a header row. The backend will validate this CSV." });
      return;
    }

    const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const validSignature = signature[0] === 0x50 && signature[1] === 0x4b &&
      ((signature[2] === 0x03 && signature[3] === 0x04) ||
        (signature[2] === 0x05 && signature[3] === 0x06) ||
        (signature[2] === 0x07 && signature[3] === 0x08));
    if (!validSignature) throw new Error("This file does not have a recognizable ZIP signature.");
    if (file.size > MAX_INSPECT_BYTES) {
      self.postMessage({ id, valid: true, kind: "zip", partial: true, entries: [], warning: "ZIP signature is valid. Archive contents were not listed because this file is larger than 32 MiB." });
      return;
    }

    const archive = await JSZip.loadAsync(file, { checkCRC32: false, createFolders: false });
    const entries = Object.values(archive.files).filter((entry) => !entry.dir).slice(0, MAX_ENTRIES).map((entry) => ({
      name: entry.name,
      category: categorize(entry.name),
    }));
    const allFiles = Object.values(archive.files).filter((entry) => !entry.dir).length;
    self.postMessage({
      id,
      valid: true,
      kind: "zip",
      entries,
      partial: allFiles > MAX_ENTRIES,
      warning: allFiles > MAX_ENTRIES ? `Inspection limited to ${MAX_ENTRIES} entries.` : "",
    });
  } catch (error) {
    self.postMessage({ id, valid: false, message: error?.message || "Could not inspect this file." });
  }
};
