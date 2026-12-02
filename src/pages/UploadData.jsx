import React, { useState, useCallback, useEffect, useRef } from "react";
import { toast } from "react-toastify";
import { useDropzone } from "react-dropzone";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UploadCloud, File, X, Download, MapPinned, RefreshCw } from "lucide-react";

import Spinner from "../components/common/Spinner";

import { excelApi, mapViewApi, uniReport } from "../api/apiEndpoints";
import { useFileUpload } from "../hooks/useFileUpload";
import { useAuth } from "@/context/AuthContext";
import { resolveCompanyId } from "@/utils/authSession";
import { dedupeUploadFiles, getEligibleUploadFiles, getUploadFileKey } from "../features/upload/uploadQueue";

const MAX_FILE_SIZE = 500 * 1024 * 1024;
const MAX_FILE_SIZE_LABEL = "500 MB";

const FILE_TYPES = [
  "text/csv",
  "application/zip",
  "application/vnd.ms-excel",
  "application/x-zip-compressed",   
  "application/octet-stream",
];

const SESSION_FILE_EXTENSIONS = [".csv", ".zip"];

const toSafeArray = (value) => {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.Data)) return value.Data;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.data?.Data)) return value.data.Data;
  if (Array.isArray(value?.AvailableBands)) return value.AvailableBands;
  return [];
};

const normalizeDiscoveredBands = (value) =>
  toSafeArray(value)
    .map((item) => {
      if (typeof item === "string") {
        const band = item.trim();
        return band ? { Band: band, Count: null, Percentage: null } : null;
      }

      const band = String(item?.Band ?? item?.band ?? "").trim();
      if (!band) return null;

      const count = Number(item?.Count ?? item?.count);
      const percentage = Number(item?.Percentage ?? item?.percentage);

      return {
        Band: band,
        Count: Number.isFinite(count) ? count : null,
        Percentage: Number.isFinite(percentage) ? percentage : null,
      };
    })
    .filter(Boolean);

const normalizeBandsByFile = (value) =>
  toSafeArray(value)
    .map((fileItem, index) => {
      const availableBands = normalizeDiscoveredBands(
        fileItem?.AvailableBands ?? fileItem?.availableBands ?? fileItem?.bands,
      );
      if (!availableBands.length) return null;

      return {
        FileIndex: Number(fileItem?.FileIndex ?? fileItem?.fileIndex ?? index),
        FileName:
          String(fileItem?.FileName ?? fileItem?.fileName ?? `File ${index + 1}`).trim() ||
          `File ${index + 1}`,
        TotalRows: Number(fileItem?.TotalRows ?? fileItem?.totalRows) || null,
        AvailableBands: availableBands,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.FileIndex - b.FileIndex);

const attachFileBandCounts = (bandsList, bandsByFile) =>
  bandsList.map((band) => ({
    ...band,
    Files: bandsByFile
      .map((fileItem) => {
        const fileBand = fileItem.AvailableBands.find(
          (item) => item.Band.toLowerCase() === band.Band.toLowerCase(),
        );
        if (!fileBand) return null;

        return {
          FileName: fileItem.FileName,
          Count: fileBand.Count,
          Percentage: fileBand.Percentage,
        };
      })
      .filter(Boolean),
  }));

const getFileBandKey = (fileName, bandName) => `${fileName || "File"}::${bandName || ""}`;

const getSelectedBandsFromFileBands = (discoveredBands, selectedFileBands) => {
  const bands = new Set();
  discoveredBands.forEach((band) => {
    const files = Array.isArray(band.Files) ? band.Files : [];
    if (files.length === 0 && selectedFileBands[getFileBandKey("All Files", band.Band)]) {
      bands.add(band.Band);
      return;
    }

    files.forEach((fileBand) => {
      if (selectedFileBands[getFileBandKey(fileBand.FileName, band.Band)]) {
        bands.add(band.Band);
      }
    });
  });
  return Array.from(bands);
};

const REPORT_TYPE_OPTIONS = {
  pdf: {
    label: "PDF",
    discover: (formData) => uniReport.getBand(formData),
    generate: (formData) => uniReport.generateFromZip(formData),
    extension: "pdf",
  },
  excel: {
    label: "Excel",
    discover: (formData) => uniReport.getExcelBands(formData),
    generate: (formData) => uniReport.generateExcelFromZip(formData),
    extension: "xlsx",
  },
};

const formatElapsedSeconds = (totalSeconds) => {
  const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
};

const normalizeSessionId = (value) => String(value ?? "").trim();

const formatSessionCell = (sessionValue) => {
  if (Array.isArray(sessionValue)) {
    const values = sessionValue.map(normalizeSessionId).filter(Boolean);
    return values.length ? values.join(", ") : "N/A";
  }
  const value = normalizeSessionId(sessionValue);
  return value || "N/A";
};

const normalizeStatus = (status) => String(status ?? "").trim().toLowerCase();
const isProcessingStatus = (status) => normalizeStatus(status) === "processing";

const extractResponseData = (response) => response?.data || response;

const closeLinearRing = (ring) => {
  if (!Array.isArray(ring) || ring.length < 3) return ring || [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first?.[0] === last?.[0] && first?.[1] === last?.[1]) return ring;
  return [...ring, first];
};

const ringToWkt = (ring) =>
  `(${closeLinearRing(ring)
    .map((point) => {
      const lon = Number(point?.[0]);
      const lat = Number(point?.[1]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
        throw new Error("GeoJSON coordinates must be numeric [longitude, latitude] pairs.");
      }
      return `${lon} ${lat}`;
    })
    .join(", ")})`;

const geometryToWkt = (geometry) => {
  const geom = geometry?.type === "Feature" ? geometry.geometry : geometry;
  if (!geom?.type) throw new Error("GeoJSON must contain a Polygon or MultiPolygon geometry.");

  if (geom.type === "Polygon") {
    return `POLYGON(${geom.coordinates.map(ringToWkt).join(", ")})`;
  }

  if (geom.type === "MultiPolygon") {
    return `MULTIPOLYGON(${geom.coordinates
      .map((polygon) => `(${polygon.map(ringToWkt).join(", ")})`)
      .join(", ")})`;
  }

  throw new Error("Only Polygon and MultiPolygon imports are supported.");
};

const parseMapInfoRegionToWkt = (raw) => {
  const lines = String(raw || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const polygons = [];

  for (let i = 0; i < lines.length; i++) {
    const regionMatch = lines[i].match(/^Region\s+(\d+)/i);
    if (!regionMatch) continue;

    const ringCount = Number.parseInt(regionMatch[1], 10);
    if (!Number.isInteger(ringCount) || ringCount <= 0) continue;

    const rings = [];
    i++;

    for (let ringIndex = 0; ringIndex < ringCount && i < lines.length; ringIndex++) {
      const pointCount = Number.parseInt(lines[i], 10);
      if (!Number.isInteger(pointCount) || pointCount < 3) {
        throw new Error("Invalid MapInfo MIF Region point count.");
      }

      const ring = [];
      i++;

      for (let pointIndex = 0; pointIndex < pointCount && i < lines.length; pointIndex++, i++) {
        const parts = lines[i].split(/\s+/);
        const lon = Number.parseFloat(parts[0]);
        const lat = Number.parseFloat(parts[1]);

        if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
          throw new Error("Invalid MapInfo MIF coordinate pair.");
        }

        ring.push([lon, lat]);
      }

      rings.push(closeLinearRing(ring));
    }

    i--;
    if (rings.length) polygons.push(rings);
  }

  if (!polygons.length) {
    throw new Error(
      "MapInfo file does not contain inline Region polygon coordinates. For TAB/MID imports, export the layer as MIF/MIFF first if the file only references .DAT/.MAP data.",
    );
  }

  if (polygons.length === 1) {
    return `POLYGON(${polygons[0].map(ringToWkt).join(", ")})`;
  }

  return `MULTIPOLYGON(${polygons
    .map((polygon) => `(${polygon.map(ringToWkt).join(", ")})`)
    .join(", ")})`;
};

const parseLatLonTextToWkt = (raw) => {
  const lines = String(raw || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 3) {
    throw new Error("Enter at least 3 coordinate lines in lat, lon format.");
  }

  const ring = lines.map((line) => {
    const parts = line.split(",").map((part) => part.trim());
    if (parts.length !== 2) {
      throw new Error("Each coordinate line must be in lat, lon format.");
    }

    const lat = Number.parseFloat(parts[0]);
    const lon = Number.parseFloat(parts[1]);

    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw new Error("Latitude must be a valid number between -90 and 90.");
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw new Error("Longitude must be a valid number between -180 and 180.");
    }

    return [lon, lat];
  });

  return `POLYGON(${ringToWkt(ring)})`;
};

const normalizePolygonInput = (raw) => {
  const text = String(raw || "").trim();
  if (!text) throw new Error("Paste a WKT polygon or upload a GeoJSON/WKT/MIF/TAB file.");

  if (/^(POLYGON|MULTIPOLYGON)\s*\(/i.test(text)) return text;
  if (/^Region\s+\d+/im.test(text)) return parseMapInfoRegionToWkt(text);
  if (/^(Version|Charset|Delimiter|CoordSys|Columns|Data|!table|Definition\s+Table|Type\s+NATIVE)\b/im.test(text)) {
    return parseMapInfoRegionToWkt(text);
  }
  if (/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?(?:\s*\r?\n\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?)+$/m.test(text)) {
    return parseLatLonTextToWkt(text);
  }

  const parsed = JSON.parse(text);
  if (parsed?.type === "FeatureCollection") {
    const feature = parsed.features?.find((item) =>
      ["Polygon", "MultiPolygon"].includes(item?.geometry?.type),
    );
    if (!feature) throw new Error("FeatureCollection does not contain a polygon geometry.");
    return geometryToWkt(feature);
  }

  return geometryToWkt(parsed);
};

const parsePolygonSessionIds = (value) =>
  String(value || "")
    .split(",")
    .map((item) => Number(item.trim()))
    .filter((item) => Number.isInteger(item) && item > 0);

const normalizeHistoryItems = (items) =>
  toSafeArray(items).map((item = {}) => ({
    ...item,
    id: item.id ?? item.upload_id ?? `${item.file_name ?? "file"}-${item.uploaded_on ?? "time"}`,
    session_id: item.session_id ?? item.session_ids ?? null,
    file_name: item.file_name ?? item.fileName ?? "N/A",
    uploaded_by: item.uploaded_by ?? item.uploadedBy ?? "Unknown",
    status: item.status ?? "N/A",
    remarks: item.remarks ?? "",
    errors: item.errors ?? item.error ?? "",
    uploaded_on: item.uploaded_on ?? item.uploadedOn ?? null,
  }));

// Per-file upload status shown next to each queued session file.
const FILE_STATUS_META = {
  queued: { label: "Queued", className: "bg-gray-300 text-gray-800" },
  uploading: { label: "Uploading…", className: "bg-blue-200 text-blue-800" },
  success: { label: "Uploaded", className: "bg-green-200 text-green-800" },
  processing: { label: "Processing…", className: "bg-yellow-200 text-yellow-800" },
  unconfirmed: { label: "Check upload history", className: "bg-yellow-200 text-yellow-800" },
  error: { label: "Failed", className: "bg-red-200 text-red-800" },
};

const fileStatusKey = getUploadFileKey;

const formatUploadBytes = (bytes) => {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "0 KB";
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(2)} MB`;
};

const normalizeUploadProgress = (progressEvent, file) => {
  const fallbackTotal = Number(file?.size || 0);
  const rawTotal = Number(progressEvent?.total || fallbackTotal);
  const totalBytes = Number.isFinite(rawTotal) && rawTotal > 0 ? rawTotal : fallbackTotal;
  const rawLoaded = Number(progressEvent?.loaded || 0);
  const loadedBytes = Math.max(0, Math.min(rawLoaded, totalBytes || rawLoaded));
  const percent = totalBytes > 0 ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : 0;

  return { loadedBytes, totalBytes, percent };
};

const getFileExtension = (fileName) => {
  const match = String(fileName || "").toLowerCase().match(/\.[^.]+$/);
  return match ? match[0] : "";
};

const getReportFileKey = (file) =>
  `${file?.name || "log"}-${file?.size || 0}-${file?.lastModified || 0}`;

const getDefaultSheetName = (file, index) => {
  const baseName = String(file?.name || "")
    .replace(/\.zip$/i, "")
    .trim();
  return baseName || `Floor ${index + 1}`;
};

const normalizePositiveGroup = (value, fallback = 1) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const buildReportFileGroups = (files, groupsByFile) =>
  files.map((file, index) =>
    normalizePositiveGroup(groupsByFile[getReportFileKey(file)], index + 1),
  );

const buildReportSheetNames = (files, sheetNamesByFile, reportMode, fileGroups = []) => {
  if (reportMode !== "combined") {
    return files
      .map((file) => String(sheetNamesByFile[getReportFileKey(file)] || "").trim())
      .filter(Boolean);
  }

  const firstNameByGroup = new Map();
  files.forEach((file, index) => {
    const group = fileGroups[index] ?? index + 1;
    if (!firstNameByGroup.has(group)) {
      firstNameByGroup.set(group, String(sheetNamesByFile[getReportFileKey(file)] || "").trim());
    }
  });

  return Array.from(firstNameByGroup.entries())
    .sort(([groupA], [groupB]) => groupA - groupB)
    .map(([, sheetName]) => sheetName)
    .filter(Boolean);
};

const UploadDataPage = () => {
  const { user } = useAuth();
  const [sessionFiles, setSessionFiles] = useState([]);
  // Per-file status for the current/last upload batch, keyed by fileStatusKey(file).
  const [fileStatuses, setFileStatuses] = useState({});
  // True for the whole duration of a sequential upload batch (distinct from the
  // per-request `loading` flag from useFileUpload, which toggles between files).
  const [batchUploading, setBatchUploading] = useState(false);
  const [remarks, setRemarks] = useState("");
  const [polygonName, setPolygonName] = useState("");
  const [polygonText, setPolygonText] = useState("");
  const [polygonSessionIdsText, setPolygonSessionIdsText] = useState("");
  const [polygonArea, setPolygonArea] = useState("");
  const [polygonImporting, setPolygonImporting] = useState(false);
  const [uploadedFiles, setUploadedFiles] = useState([]);
  const [activeTab, setActiveTab] = useState("session");
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const uploadLockRef = useRef(false);
  const historyRequestRef = useRef(false);
  const progressUpdateAtRef = useRef(new Map());

  // --- REPORT GENERATION STATE ---
  const [reportFiles, setReportFiles] = useState([]);
  const [discoveredBands, setDiscoveredBands] = useState([]);
  const [selectedBands, setSelectedBands] = useState([]);
  const [selectedFileBands, setSelectedFileBands] = useState({});
  const [reportTitle, setReportTitle] = useState("");
  const [reportType, setReportType] = useState("pdf");
  const [reportMode, setReportMode] = useState("separate");
  const [earfcnMode, setEarfcnMode] = useState("earfcn_wise");
  const [filterByImageName, setFilterByImageName] = useState(false);
  const [showSampleCount, setShowSampleCount] = useState(false);
  const [reportFileGroups, setReportFileGroups] = useState({});
  const [reportSheetNames, setReportSheetNames] = useState({});
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState(null);
  const [reportProgress, setReportProgress] = useState(0);
  const [reportStage, setReportStage] = useState("");
  const [reportElapsedSeconds, setReportElapsedSeconds] = useState(0);

  const { errorLog, uploadFile, setErrorLog } = useFileUpload();

  // ------------------ FILE UPLOAD LOGIC ------------------
  // Uploads a single file and records its status. Server-side, network-log ingestion
  // does a bulk row insert plus a heavy correlated UPDATE inside one DB transaction —
  // uploading files one at a time (never in parallel) keeps each request's transaction
  // short-lived and avoids two uploads locking each other out of the same table.
  const uploadOneFile = async (file) => {
    const key = fileStatusKey(file);
    setFileStatuses((prev) => ({
      ...prev,
      [key]: {
        status: "uploading",
        message: "",
        progress: 0,
        loadedBytes: 0,
        totalBytes: file.size,
      },
    }));

    const formData = new FormData();
    formData.append("UploadFile", file);
    formData.append("UploadFileType", "1");
    formData.append("remarks", remarks);
    formData.append("ProjectName", "");
    formData.append("SessionIds", "");

    const result = await uploadFile(formData, (progressEvent) => {
      const progress = normalizeUploadProgress(progressEvent, file);
      const now = Date.now();
      const lastUpdate = progressUpdateAtRef.current.get(key) || 0;
      if (now - lastUpdate < 120 && progress.percent < 100) return;
      progressUpdateAtRef.current.set(key, now);
      setFileStatuses((prev) => ({
        ...prev,
        [key]: {
          ...(prev[key] || {}),
          status: "uploading",
          message: "",
          progress: progress.percent,
          loadedBytes: progress.loadedBytes,
          totalBytes: progress.totalBytes,
        },
      }));
    });

    if (result.success) {
      setFileStatuses((prev) => ({
        ...prev,
        [key]: {
          ...(prev[key] || {}),
          status: result.isProcessing ? "processing" : "success",
          message: result.message || "",
          uploadHistoryId: result.uploadId ?? result.uploadIds?.[0] ?? null,
          progress: 100,
          loadedBytes: file.size,
          totalBytes: file.size,
        },
      }));
      return { ok: true, processing: Boolean(result.isProcessing) };
    }

    setFileStatuses((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] || {}),
        status: result.isUnconfirmed ? "unconfirmed" : "error",
        message: result.message || "Upload failed.",
        uploadHistoryId: result.uploadId ?? result.uploadIds?.[0] ?? null,
      },
    }));
    return { ok: false, processing: false, unconfirmed: Boolean(result.isUnconfirmed) };
  };

  // Uploads every selected file sequentially. You can select as many files as you
  // like; they queue up and are sent one request at a time, each shown with its own
  // status below, so a failure on one file doesn't block or get confused with the rest.
  const handleUpload = async () => {
    if (uploadLockRef.current) return;
    const files = getEligibleUploadFiles(toSafeArray(sessionFiles), fileStatuses);
    if (!files.length) {
      toast.warn(sessionFiles.length
        ? "No new files are ready. Retry failed files individually or check Upload History for pending files."
        : "Please select at least one data file.");
      return;
    }

    uploadLockRef.current = true;
    setBatchUploading(true);
    let successCount = 0;
    let failCount = 0;
    let processingCount = 0;
    let unconfirmedCount = 0;

    try {
      for (const file of files) {
        try {
          const result = await uploadOneFile(file);
          if (result.ok) successCount += 1;
          else failCount += 1;
          if (result.processing) processingCount += 1;
          if (result.unconfirmed) unconfirmedCount += 1;
        } catch (error) {
          failCount += 1;
          setFileStatuses((prev) => ({
            ...prev,
            [fileStatusKey(file)]: {
              ...(prev[fileStatusKey(file)] || {}),
              status: "error",
              message: error?.message || "Upload failed.",
            },
          }));
        }
      }
    } finally {
      uploadLockRef.current = false;
      setBatchUploading(false);
      fetchUploadedFiles({ showLoader: false, showError: false });
    }

    if (failCount === 0) {
      if (processingCount > 0) {
        toast.info(
          processingCount === 1
            ? "File uploaded. Processing is running in the background."
            : `${processingCount} files uploaded. Processing is running in the background.`
        );
      } else {
        toast.success(
          successCount === 1 ? "File uploaded successfully!" : `All ${successCount} files uploaded successfully!`
        );
        if (files.length === sessionFiles.length && successCount === files.length) {
          resetForm();
        }
      }
    } else {
      toast.error(
        `${successCount} of ${files.length} file(s) accepted. ${failCount} need attention${unconfirmedCount ? `; ${unconfirmedCount} outcome(s) are unknown, so check Upload History before retrying` : ""}.`
      );
    }
  };

  const retryFile = async (file) => {
    if (uploadLockRef.current || fileStatuses[fileStatusKey(file)]?.status !== "error") return;
    uploadLockRef.current = true;
    setBatchUploading(true);
    try {
      await uploadOneFile(file);
    } catch (error) {
      setFileStatuses((prev) => ({
        ...prev,
        [fileStatusKey(file)]: {
          ...(prev[fileStatusKey(file)] || {}),
          status: "error",
          message: error?.message || "Upload failed.",
        },
      }));
    } finally {
      uploadLockRef.current = false;
      setBatchUploading(false);
      fetchUploadedFiles({ showLoader: false, showError: false });
    }
  };

  const resetForm = () => {
    setSessionFiles([]);
    setRemarks("");
    setErrorLog("");
  };

  const validateFile = (file, allowedTypes, allowedExtensions = []) => {
    const extension = getFileExtension(file.name);
    if (allowedExtensions.length && !allowedExtensions.includes(extension)) {
      toast.error(`${file.name} is not supported. Upload a CSV file or session ZIP export.`);
      return false;
    }
    if (![...allowedTypes, ""].includes(file.type)) {
      toast.error(`File type '${file.type || "unknown"}' not supported.`);
      return false;
    }
    if (file.size === 0) {
      toast.error(`${file.name} is empty.`);
      return false;
    }
    if (file.size > MAX_FILE_SIZE) {
      toast.error(`Size limit exceeded. Maximum allowed file size is ${MAX_FILE_SIZE_LABEL}.`);
      return false;
    }
    return true;
  };

  const onDropSession = useCallback((files) => {
    const valid = toSafeArray(files).filter((f) => validateFile(f, FILE_TYPES, SESSION_FILE_EXTENSIONS));
    if (!valid.length) return;
    setSessionFiles((prev) => dedupeUploadFiles(prev, valid));
  }, []);

  const onDropSessionRejected = useCallback((fileRejections) => {
    toSafeArray(fileRejections).forEach(({ file, errors }) => {
      const hasSizeError = toSafeArray(errors).some((error) => error?.code === "file-too-large");
      if (hasSizeError) {
        toast.error(
          `Size limit exceeded for ${file?.name || "selected file"}. Maximum allowed file size is ${MAX_FILE_SIZE_LABEL}.`,
        );
        return;
      }

      const message = errors?.[0]?.message || "File rejected.";
      toast.error(`${file?.name || "Selected file"}: ${message}`);
    });
  }, []);

  const {
    getRootProps: getRootPropsSession,
    getInputProps: getInputPropsSession,
    isDragActive: isDragActiveSession,
  } = useDropzone({
    onDrop: onDropSession,
    onDropRejected: onDropSessionRejected,
    multiple: true,
    maxSize: MAX_FILE_SIZE,
    disabled: batchUploading,
  });

  const removeFile = (type, index = null) => {
    if (type === "session") {
      if (index === null) {
        setSessionFiles([]);
        return;
      }
      setSessionFiles((prev) => prev.filter((_, itemIndex) => itemIndex !== index));
    } else if (type === "report") {
      setReportFiles((prev) =>
        index === null ? [] : prev.filter((_, itemIndex) => itemIndex !== index),
      );
      setDiscoveredBands([]);
      setSelectedBands([]);
      setSelectedFileBands({});
      setReportTitle("");
      if (index === null) {
        setReportFileGroups({});
        setReportSheetNames({});
      }
      setReportError(null);
    }
  };

  // ------------------ REPORT GENERATION UPLOAD LOGIC ------------------
  const onDropReport = useCallback((files) => {
    const validFiles = toSafeArray(files).filter((file) => {
      if (file.size === 0) {
        toast.error(`${file.name} is empty.`);
        return false;
      }
      if (file.size <= MAX_FILE_SIZE) return true;
      toast.error(
        `Size limit exceeded for ${file.name}. Maximum allowed file size is ${MAX_FILE_SIZE_LABEL}.`,
      );
      return false;
    });
    if (!validFiles.length) return;

    setReportFiles((prev) => dedupeUploadFiles(prev, validFiles));
    setDiscoveredBands([]);
    setSelectedBands([]);
    setSelectedFileBands({});
    setReportError(null);
  }, []);

  const {
    getRootProps: getRootPropsReport,
    getInputProps: getInputPropsReport,
    isDragActive: isDragActiveReport,
  } = useDropzone({
    onDrop: onDropReport,
    accept: {
      'application/zip': ['.zip'],
      'application/x-zip-compressed': ['.zip']
    },
    multiple: true,
    maxSize: MAX_FILE_SIZE,
  });

  useEffect(() => {
    setReportSheetNames((prev) => {
      const next = {};
      reportFiles.forEach((file, index) => {
        const key = getReportFileKey(file);
        next[key] = prev[key] ?? getDefaultSheetName(file, index);
      });
      return next;
    });

    setReportFileGroups((prev) => {
      const next = {};
      reportFiles.forEach((file, index) => {
        const key = getReportFileKey(file);
        next[key] = String(prev[key] ?? index + 1);
      });
      return next;
    });
  }, [reportFiles]);

  const handleDiscoverBands = async () => {
    if (!reportFiles.length) return;
    setReportLoading(true);
    setReportError(null);
    setDiscoveredBands([]);
    setSelectedBands([]);
    setSelectedFileBands({});

    try {
      const formData = new FormData();
      const fileField = reportType === "excel" ? "LogZips" : "LogZip";
      reportFiles.forEach((file) => formData.append(fileField, file));
      formData.append("FilterByImageName", String(filterByImageName));
      if (reportType === "excel") {
        formData.append("EarfcnMode", earfcnMode);
        formData.append("EarfcnWise", String(earfcnMode === "earfcn_wise"));
      }

      const reportHandler = REPORT_TYPE_OPTIONS[reportType] || REPORT_TYPE_OPTIONS.pdf;
      const response = await reportHandler.discover(formData);
      const bandsList = normalizeDiscoveredBands(response?.AvailableBands ?? response);
      const bandsByFile = normalizeBandsByFile(response?.BandsByFile ?? response?.bandsByFile);
      const displayBandsList =
        bandsByFile.length > 0 ? attachFileBandCounts(bandsList, bandsByFile) : bandsList;

      if (!displayBandsList.length) {
        const message = "No bands found in the selected ZIP files.";
        setReportError(message);
        toast.info(message);
        return;
      }

      setDiscoveredBands(displayBandsList);
      setSelectedBands(displayBandsList.map((band) => band.Band).filter(Boolean));
      setSelectedFileBands(() => {
        const next = {};
        displayBandsList.forEach((band) => {
          const files = Array.isArray(band.Files) ? band.Files : [];
          if (files.length === 0) {
            next[getFileBandKey("All Files", band.Band)] = true;
            return;
          }

          files.forEach((fileBand) => {
            next[getFileBandKey(fileBand.FileName, band.Band)] = true;
          });
        });
        return next;
      });
      toast.success("Bands discovered successfully!");
    } catch (err) {
      const message = err?.message || "Failed to discover bands.";
      setReportError(message);
      toast.error(message);
    } finally {
      setReportLoading(false);
    }
  };

  const handleGenerateReport = async () => {
    if (!reportFiles.length) {
      toast.warn("Please upload at least one ZIP file first.");
      return;
    }
    setReportLoading(true);
    setReportError(null);
    setReportProgress(5);
    setReportStage(reportType === "excel" ? "Uploading & preparing ZIP files..." : "Generating report...");
    setReportElapsedSeconds(0);

    const jobId = `zip_rep_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const startMs = Date.now();
    const elapsedTimer = setInterval(() => {
      setReportElapsedSeconds(Math.floor((Date.now() - startMs) / 1000));
    }, 1000);

    let pollTimer = null;
    let pollInFlight = false;
    let reportActive = true;
    if (reportType === "excel") {
      pollTimer = setInterval(async () => {
        if (pollInFlight || !reportActive) return;
        pollInFlight = true;
        try {
          const statusData = await uniReport.getExcelReportProgress(jobId);
          if (!reportActive) return;
          if (statusData && typeof statusData.Progress === "number") {
            setReportProgress(statusData.Progress);
            if (statusData.Stage) setReportStage(statusData.Stage);
          } else if (statusData && typeof statusData.progress === "number") {
            setReportProgress(statusData.progress);
            if (statusData.stage) setReportStage(statusData.stage);
          }
        } catch {
          // ignore transient polling error
        } finally {
          pollInFlight = false;
        }
      }, 2000);
    }

    try {
      const formData = new FormData();
      formData.append("JobId", jobId);
      formData.append("jobId", jobId);

      const fileField = reportType === "excel" ? "LogZips" : "LogZip";
      reportFiles.forEach((file) => formData.append(fileField, file));
      formData.append("Title", reportTitle || "");
      formData.append("ProjectName", reportTitle || "");
      formData.append("FilterByImageName", String(filterByImageName));
      formData.append("ShowSampleCount", String(showSampleCount));

      if (reportType === "excel") {
        formData.append("ReportMode", reportMode);
        formData.append("EarfcnMode", earfcnMode);
        formData.append("EarfcnWise", String(earfcnMode === "earfcn_wise"));
        const fileGroups =
          reportMode === "combined" ? buildReportFileGroups(reportFiles, reportFileGroups) : [];
        const sheetNames = buildReportSheetNames(
          reportFiles,
          reportSheetNames,
          reportMode,
          fileGroups,
        );

        if (sheetNames.length) {
          formData.append("SheetNames", sheetNames.join(","));
        }

        if (reportMode === "combined") {
          formData.append("LogFileGroups", fileGroups.join(","));
        }
      }

      const bandsToSubmit =
        Object.keys(selectedFileBands).length > 0
          ? getSelectedBandsFromFileBands(discoveredBands, selectedFileBands)
          : selectedBands;

      if (discoveredBands.length > 0 && bandsToSubmit.length === 0) {
        toast.warn("Please select at least one file band.");
        reportActive = false;
        if (pollTimer) clearInterval(pollTimer);
        clearInterval(elapsedTimer);
        setReportLoading(false);
        setReportProgress(0);
        return;
      }

      if (bandsToSubmit.length) {
        formData.append("BandFilter", bandsToSubmit.join(","));
        bandsToSubmit.forEach((band) => {
          formData.append("Bands", band);
        });
      }

      const reportHandler = REPORT_TYPE_OPTIONS[reportType] || REPORT_TYPE_OPTIONS.pdf;
      const blob = await reportHandler.generate(formData);

      reportActive = false;
      if (pollTimer) clearInterval(pollTimer);
      clearInterval(elapsedTimer);
      setReportProgress(100);
      setReportStage("Completed! Downloading file...");

      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safeBands = bandsToSubmit.join("-") || "ALL";
      const safeBaseName =
        reportFiles.length === 1
          ? reportFiles[0].name.replace(/\.zip$/i, "")
          : `${reportFiles.length}_logs`;
      const downloadExtension =
        reportType === "pdf" && blob?.type?.toLowerCase().includes("zip")
          ? "zip"
          : reportHandler.extension;

      link.href = downloadUrl;
      link.setAttribute(
        "download",
        `${safeBaseName}_${safeBands}_report.${downloadExtension}`,
      );
      document.body.appendChild(link);
      link.click();

      link.parentNode.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);
      toast.success(`${reportHandler.label} report downloaded successfully!`);
    } catch (err) {
      reportActive = false;
      if (pollTimer) clearInterval(pollTimer);
      clearInterval(elapsedTimer);
      setReportProgress(0);
      setReportStage("");
      const message = err?.message || "Failed to generate the report.";
      setReportError(message);
      toast.error(message);
    } finally {
      reportActive = false;
      if (pollTimer) clearInterval(pollTimer);
      clearInterval(elapsedTimer);
      setReportLoading(false);
      setTimeout(() => {
        setReportProgress((prev) => (prev === 100 ? 0 : prev));
        setReportStage("");
      }, 4000);
    }
  };

  const handleFileBandToggle = useCallback((fileName, bandValue) => {
    const key = getFileBandKey(fileName, bandValue);
    setSelectedFileBands((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }, []);


  // ------------------ UPLOAD HISTORY FETCH ------------------
  const fetchUploadedFiles = useCallback(async ({ showLoader = true, showError = true } = {}) => {
    if (activeTab !== "session") {
      setHistoryLoading(false);
      return;
    }
    if (historyRequestRef.current) return;
    historyRequestRef.current = true;
    if (showLoader) setHistoryLoading(true);
    setHistoryError("");
    try {
      const response = await excelApi.getUploadedFiles(1);
      setUploadedFiles(normalizeHistoryItems(response?.Data ?? response));
    } catch {
      setHistoryError("Could not refresh upload history. Showing the last saved results.");
      if (showError) {
        toast.error("Failed to fetch uploaded files.");
      }
    } finally {
      historyRequestRef.current = false;
      if (showLoader) setHistoryLoading(false);
    }
  }, [activeTab]);

  useEffect(() => {
    fetchUploadedFiles({ showLoader: true, showError: true });
  }, [fetchUploadedFiles, activeTab]);

  useEffect(() => {
    const hasProcessing = uploadedFiles.some((file) => isProcessingStatus(file?.status));
    if (!hasProcessing) return;

    const intervalId = setInterval(() => {
      fetchUploadedFiles({ showLoader: false, showError: false });
    }, 8000);

    return () => clearInterval(intervalId);
  }, [uploadedFiles, fetchUploadedFiles]);

  useEffect(() => {
    if (!uploadedFiles.length) return;

    const historyById = new Map(
      uploadedFiles
        .map((file) => [String(file?.id ?? "").trim(), file])
        .filter(([id]) => id),
    );

    setFileStatuses((prev) => {
      let changed = false;
      const next = { ...prev };

      Object.entries(prev).forEach(([key, status]) => {
        const uploadHistoryId = String(status?.uploadHistoryId ?? "").trim();
        if (!uploadHistoryId) return;

        const history = historyById.get(uploadHistoryId);
        if (!history) return;

        const historyStatus = normalizeStatus(history.status);
        const nextStatus =
          historyStatus === "success"
            ? "success"
            : historyStatus === "processing"
              ? "processing"
              : historyStatus === "failed"
                ? "error"
                : status.status;

        if (nextStatus !== status.status) {
          changed = true;
          next[key] = {
            ...status,
            status: nextStatus,
            message: nextStatus === "error" ? history.errors || status.message || "Processing failed." : status.message,
            progress: 100,
          };
        }
      });

      return changed ? next : prev;
    });
  }, [uploadedFiles]);

  const handlePolygonFileChange = useCallback((event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      setPolygonText(String(reader.result || ""));
      if (!polygonName.trim()) {
        setPolygonName(file.name.replace(/\.(geojson|json|wkt|txt|mif|miff|mid|tab)$/i, ""));
      }
    };
    reader.onerror = () => toast.error("Failed to read polygon file");
    reader.readAsText(file);
  }, [polygonName]);

  const handlePolygonImport = useCallback(async () => {
    if (!polygonName.trim()) {
      toast.error("Polygon name is required");
      return;
    }

    setPolygonImporting(true);
    try {
      const wkt = normalizePolygonInput(polygonText);
      const sessionIds = parsePolygonSessionIds(polygonSessionIdsText);
      const primarySessionId = sessionIds.length > 0 ? String(sessionIds[0]).trim() : undefined;
      const scopedCompanyId = resolveCompanyId(user);
      const numericArea = polygonArea === "" ? null : Number(polygonArea);

      if (numericArea !== null && !Number.isFinite(numericArea)) {
        throw new Error("Area must be a valid number.");
      }

      const response = await mapViewApi.importPolygon({
        Name: polygonName.trim(),
        WKT: wkt,
        Wkt: wkt,
        SessionIds: sessionIds,
        session_ids: sessionIds,
        session_id: primarySessionId,
        Area: numericArea,
        company_id: scopedCompanyId || undefined,
        CompanyId: scopedCompanyId || undefined,
        CreatedByUserId: user?.id || undefined,
        created_by_user_id: user?.id || undefined,
      });
      const data = extractResponseData(response);

      if (data?.Status === 1 || data?.status === 1 || data?.success === true) {
        toast.success("Polygon imported into map regions");
        setPolygonName("");
        setPolygonText("");
        setPolygonSessionIdsText("");
        setPolygonArea("");
      } else {
        toast.error(data?.Message || data?.message || "Polygon import failed");
      }
    } catch (error) {
      toast.error(error?.message || "Polygon import failed");
    } finally {
      setPolygonImporting(false);
    }
  }, [polygonArea, polygonName, polygonSessionIdsText, polygonText, user]);

  // ------------------ UI HELPERS ------------------
  const renderFileList = (files, type) => {
    const safeFiles = toSafeArray(files);
    return safeFiles.length ? (
      <div className="mt-4 space-y-2">
        {safeFiles.map((file, i) => {
          const status = type === "session" ? fileStatuses[fileStatusKey(file)] : null;
          const statusMeta = status ? FILE_STATUS_META[status.status] : null;
          const uploadProgress = Number(status?.progress ?? 0);
          const progressPercent = Number.isFinite(uploadProgress)
            ? Math.max(0, Math.min(100, uploadProgress))
            : 0;
          const showUploadProgress =
            type === "session" &&
            status &&
            ["uploading", "processing", "success"].includes(status.status) &&
            Number.isFinite(uploadProgress);
          const uploadedBytes = status?.loadedBytes ?? (progressPercent >= 100 ? file.size : 0);
          const totalBytes = status?.totalBytes ?? file.size;
          return (
            <div key={type === "session" ? fileStatusKey(file) : getReportFileKey(file)} className="flex min-w-0 flex-col gap-1 rounded bg-gray-500 px-3 py-2">
              <div className="flex min-w-0 items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <File className="h-5 w-5 text-white" />
                  <span className="min-w-0 break-all" title={file.name}>{file.name}</span>
                  <span className="text-xs text-blue-200">{(file.size / 1024 / 1024).toFixed(2)} MB</span>
                  {statusMeta && (
                    <span className={`text-xs font-medium rounded px-2 py-0.5 ${statusMeta.className}`}>
                      {statusMeta.label}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  {status?.status === "error" && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        retryFile(file);
                      }}
                      disabled={batchUploading}
                      className="text-xs underline text-blue-200 hover:text-blue-400 disabled:opacity-50"
                    >
                      Retry
                    </button>
                  )}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      removeFile(type, i);
                    }}
                    disabled={batchUploading}
                    className="text-red-200 hover:text-red-400 disabled:opacity-50"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>
              {showUploadProgress && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-3 text-xs text-blue-100">
                    <span className="inline-flex items-center gap-1">
                      {["uploading", "processing"].includes(status.status) && (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      )}
                      {status.status === "uploading"
                        ? `Uploading ${progressPercent}%`
                        : status.status === "processing"
                          ? "Uploaded. Processing..."
                          : "Upload complete"}
                    </span>
                    <span>
                      {formatUploadBytes(uploadedBytes)} / {formatUploadBytes(totalBytes)}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-gray-700">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        status.status === "processing" ? "bg-yellow-300" : "bg-blue-300"
                      }`}
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                </div>
              )}
              {status?.status === "error" && status.message && (
                <p className="text-xs text-red-200 whitespace-pre-wrap">{status.message}</p>
              )}
            </div>
          );
        })}
      </div>
    ) : null;
  };

  const renderFileInput = (getRootProps, getInputProps, isActive, files, type, label) => (
    <div
      {...getRootProps()}
      className={`rounded-lg border-2 border-dashed p-4 text-center transition-colors sm:p-5 ${
        isActive ? "border-gray-800 bg-blue-200" : "border-white bg-gray-400"
      }`}
    >
      <input {...getInputProps()} />
      <UploadCloud className="mx-auto h-10 w-10 text-white" />
      <p className="mt-2 text-sm text-white">{label}</p>
      {renderFileList(files, type)}
    </div>
  );

  return (
    <div className="min-h-screen bg-gray-700 px-3 py-4 text-white sm:px-4 lg:px-6">
      <div className="mx-auto w-full max-w-5xl">
        <h1 className="mb-4 text-center text-2xl font-semibold">Upload Data</h1>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <TabsList className="grid h-auto grid-cols-1 gap-2 rounded bg-gray-700 p-1 text-white sm:grid-cols-3">
            <TabsTrigger value="session" className="whitespace-normal px-3 py-2 text-center">
              Upload Session Data
            </TabsTrigger>
            <TabsTrigger value="polygon" className="whitespace-normal px-3 py-2 text-center">
              Import Polygon
            </TabsTrigger>
            <TabsTrigger value="Report" className="whitespace-normal px-3 py-2 text-center">
              Indoor Report Generation
            </TabsTrigger>
          </TabsList>

          {/* ---------- SESSION TAB ---------- */}
          <TabsContent value="session" className="space-y-4 mt-4">
            {renderFileInput(
              getRootPropsSession,
              getInputPropsSession,
              isDragActiveSession,
              sessionFiles,
              "session",
              "Session Data Files (.csv or .zip, max 500 MB each) "
            )}
            <Textarea
              placeholder=" Remarks (Required)"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              className="bg-white text-black placeholder:text-gray-500"
            />
          </TabsContent>

          {/* ---------- POLYGON TAB ---------- */}
          <TabsContent value="polygon" className="space-y-4 mt-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_180px]">
              <div>
                <label className="text-sm font-semibold">Polygon Name</label>
                <Input
                  value={polygonName}
                  onChange={(e) => setPolygonName(e.target.value)}
                  placeholder="Region name"
                  className="bg-white text-black placeholder:text-gray-500"
                />
              </div>
              <div>
                <label className="text-sm font-semibold">Area</label>
                <Input
                  type="number"
                  value={polygonArea}
                  onChange={(e) => setPolygonArea(e.target.value)}
                  placeholder="Optional"
                  className="bg-white text-black placeholder:text-gray-500"
                />
              </div>
            </div>

            <div>
              <label className="text-sm font-semibold">Polygon Data</label>
              <Textarea
                value={polygonText}
                onChange={(e) => setPolygonText(e.target.value)}
                placeholder={"Paste WKT/GeoJSON/MapInfo data, or enter one coordinate per line as lat, lon\nExample:\n24.998122, 121.448283\n24.998500, 121.449100\n24.997800, 121.449700"}
                className="min-h-[220px] bg-white text-black placeholder:text-gray-500"
              />
            </div>

            <div>
              <label className="text-sm font-semibold">Session IDs</label>
              <Input
                value={polygonSessionIdsText}
                onChange={(e) => setPolygonSessionIdsText(e.target.value)}
                placeholder="Optional comma-separated session ids"
                className="bg-white text-black placeholder:text-gray-500"
              />
            </div>

            <div className="flex flex-wrap gap-3">
              <label className="inline-flex cursor-pointer items-center rounded-md bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-blue-200">
                <UploadCloud className="mr-2 h-4 w-4" />
                Import File
                <input
                  type="file"
                  accept=".geojson,.json,.wkt,.txt,.mif,.miff,.mid,.tab"
                  onChange={handlePolygonFileChange}
                  className="hidden"
                />
              </label>
              <Button
                onClick={handlePolygonImport}
                disabled={polygonImporting}
                className="bg-white text-gray-700 hover:bg-blue-200"
              >
                {polygonImporting ? (
                  <>
                    <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                    Importing...
                  </>
                ) : (
                  <>
                    <MapPinned className="mr-2 h-4 w-4" />
                    Save Region
                  </>
                )}
              </Button>
            </div>
          </TabsContent>

          {/* ---------- REPORT GENERATION TAB ---------- */}  
          <TabsContent value="Report" className="space-y-4 mt-4">
            {renderFileInput(
              getRootPropsReport,
              getInputPropsReport,
              isDragActiveReport,
              reportFiles,
              "report",
              "Upload one or more Log ZIP Files (.zip, max 500 MB each)"
            )}

            <div className="space-y-2">
              <label className="block text-sm font-semibold">Report Type</label>
              <Select
                value={reportType}
	                onValueChange={(value) => {
	                  setReportType(value);
	                  setDiscoveredBands([]);
	                  setSelectedBands([]);
	                  setSelectedFileBands({});
	                  setReportMode("separate");
	                  setReportError(null);
	                }}
                disabled={reportLoading}
              >
                <SelectTrigger className="bg-white text-black">
                  <SelectValue placeholder="Select report type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pdf">PDF</SelectItem>
                  <SelectItem value="excel">Excel</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-gray-200">
                <code>PDF</code> uses the current ZIP report flow. <code>Excel</code> uses the new
                Excel report endpoints.
              </p>
            </div>

            <div className="space-y-4 rounded-md border border-white/20 bg-white/5 p-4">
              {reportType === "excel" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="block text-sm font-semibold">Report Mode</label>
                    <Select
                      value={reportMode}
                      onValueChange={setReportMode}
                      disabled={reportLoading}
                    >
                      <SelectTrigger className="bg-white text-black">
                        <SelectValue placeholder="Select report mode" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="separate">Separate</SelectItem>
                        <SelectItem value="combined">Combined</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-gray-200">
                      Sends <code>ReportMode</code> as <code>separate</code> or <code>combined</code>.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-sm font-semibold">EARFCN Option</label>
                    <Select
                      value={earfcnMode}
                      onValueChange={setEarfcnMode}
                      disabled={reportLoading}
                    >
                      <SelectTrigger className="bg-white text-black">
                        <SelectValue placeholder="Select EARFCN option" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="earfcn_wise">EARFCN Wise</SelectItem>
                        <SelectItem value="without_earfcn_wise">Without EARFCN Wise</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-gray-200">
                      {earfcnMode === "earfcn_wise"
                        ? "Separate blocks/sheets by EARFCN; EARFCN plot uses unique values."
                        : "Do not separate by EARFCN; EARFCN plot uses ColorSettings range."}
                    </p>
                  </div>
                </div>
              )}

              {reportType === "excel" && reportFiles.length > 0 && (
	                <div className="space-y-3">
	                  <div>
	                    <label className="block text-sm font-semibold">Excel Sheet Setup</label>
	                    <p className="mt-1 text-xs text-gray-200">
	                      {reportMode === "combined"
	                        ? "In combined mode, the first file in each group provides that group's sheet name."
	                        : "Sends SheetNames as comma-separated values."}
                    </p>
                  </div>

	                  <div className="space-y-2">
	                    {reportFiles.map((file, index) => {
	                      const key = getReportFileKey(file);
	                      return (
	                        <div
	                          key={key}
	                          className={`grid gap-3 rounded border border-white/20 bg-white/5 p-3 ${
	                            reportMode === "combined"
	                              ? "md:grid-cols-[minmax(0,1fr)_220px_110px]"
	                              : "md:grid-cols-[minmax(0,1fr)_220px]"
	                          }`}
	                        >
	                          <div className="min-w-0">
	                            <label className="block text-xs font-medium text-gray-200">ZIP File</label>
	                            <p className="truncate text-sm font-semibold" title={file.name}>
	                              {file.name}
                            </p>
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-gray-200">Sheet Name</label>
                            <Input
                              value={reportSheetNames[key] || ""}
                              onChange={(event) =>
                                setReportSheetNames((prev) => ({
                                  ...prev,
                                  [key]: event.target.value,
                                }))
                              }
                              placeholder={`Floor ${index + 1}`}
                              disabled={reportLoading}
	                              className="h-9 bg-white text-black placeholder:text-gray-500"
	                            />
	                          </div>

	                          {reportMode === "combined" && (
	                            <div>
	                              <label className="block text-xs font-medium text-gray-200">Group</label>
	                              <Input
	                                value={reportFileGroups[key] ?? String(index + 1)}
	                                onChange={(event) =>
	                                  setReportFileGroups((prev) => ({
	                                    ...prev,
	                                    [key]: event.target.value,
	                                  }))
	                                }
	                                placeholder={`${index + 1}`}
	                                disabled={reportLoading}
	                                className="h-9 bg-white text-black placeholder:text-gray-500"
	                              />
	                            </div>
	                          )}
	                        </div>
	                      );
	                    })}
	                  </div>
	                </div>
	              )}

              <label className="flex cursor-pointer items-start gap-3 rounded border border-white/20 bg-white/5 px-3 py-3">
                <input
                  type="checkbox"
                  checked={filterByImageName}
	                  onChange={(event) => {
	                    setFilterByImageName(event.target.checked);
	                    setDiscoveredBands([]);
	                    setSelectedBands([]);
	                    setSelectedFileBands({});
	                  }}
                  disabled={reportLoading}
                  className="mt-1 h-4 w-4"
                />
                <span className="text-sm">
                  Filter by image name
                  <span className="mt-1 block text-xs text-gray-200">
                    Applies <code>FilterByImageName</code> during band discovery and report generation.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-3 rounded border border-white/20 bg-white/5 px-3 py-3">
                <input
                  type="checkbox"
                  checked={showSampleCount}
                  onChange={(event) => setShowSampleCount(event.target.checked)}
                  disabled={reportLoading}
                  className="mt-1 h-4 w-4"
                />
                <span className="text-sm">
                  Show sample count
                  <span className="mt-1 block text-xs text-gray-200">
                    Sends <code>ShowSampleCount</code> as true or false when generating the report.
                  </span>
                </span>
              </label>
            </div>

            {reportError && (
              <div className="p-3 bg-red-100 text-red-700 border border-red-300 rounded text-sm">
                {reportError}
              </div>
            )}

            {/* Discover Bands Action Button */}
            {reportFiles.length > 0 && discoveredBands.length === 0 && (
              <Button
                onClick={handleDiscoverBands}
                disabled={reportLoading}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-2 px-4 rounded-md transition"
              >
                {reportLoading ? (
                  <><RefreshCw className="mr-2 h-4 w-4 animate-spin" /> Discovering...</>
                ) : (
                  `Discover Bands for ${REPORT_TYPE_OPTIONS[reportType]?.label || "PDF"}`
                )}
              </Button>
            )}

            {/* Selection & Download UI (Appears after Discovery) */}
            {discoveredBands.length > 0 && (
              <div className="mt-6 border-t border-gray-500 pt-4 space-y-4">
	                <div>
	                  <label className="block text-sm font-semibold mb-1">Select Discovered File Bands</label>
	                  <div className="max-h-64 space-y-2 overflow-y-auto rounded-md bg-white p-3 text-black">
	                    {discoveredBands.map((band, idx) => {
	                      const files = Array.isArray(band.Files) && band.Files.length > 0
	                        ? band.Files
	                        : [{ FileName: "All Files", Count: band.Count, Percentage: band.Percentage }];
	                      return (
	                        <div
	                          key={`${band.Band}-${idx}`}
	                          className="rounded border border-gray-200 px-3 py-2"
	                        >
	                          <div className="text-sm font-semibold">
	                            {band.Band}
	                            {band.Count !== null ? ` total ${band.Count}` : ""}
	                            {band.Percentage !== null ? ` - ${band.Percentage}%` : ""}
	                          </div>
	                          <div className="mt-2 space-y-1">
	                            {files.map((fileBand, fileIdx) => {
	                              const fileBandKey = getFileBandKey(fileBand.FileName, band.Band);
	                              return (
	                                <label
	                                  key={`${band.Band}-${fileBand.FileName}-${fileIdx}`}
	                                  className="flex cursor-pointer items-center gap-3 rounded px-2 py-1 text-xs hover:bg-gray-50"
	                                >
	                                  <input
	                                    type="checkbox"
	                                    checked={Boolean(selectedFileBands[fileBandKey])}
	                                    onChange={() => handleFileBandToggle(fileBand.FileName, band.Band)}
	                                    className="h-4 w-4"
	                                  />
	                                  <span className="min-w-0 truncate" title={fileBand.FileName}>
	                                    {fileBand.FileName}: {fileBand.Count ?? 0}
	                                    {fileBand.Percentage !== null ? ` (${fileBand.Percentage}%)` : ""}
	                                  </span>
	                                </label>
	                              );
	                            })}
	                          </div>
	                        </div>
	                      );
	                    })}
	                  </div>
	                  <p className="mt-2 text-xs text-gray-200">
	                    Tick file-specific band rows.
	                  </p>
	                </div>

                

                {/* Progress Bar during generation */}
                {(reportLoading || reportProgress > 0) && (
                  <div className="w-full rounded-xl border border-emerald-500/40 bg-black/60 p-4 text-white shadow-2xl backdrop-blur-md transition-all duration-300">
                    <div className="flex items-center justify-between gap-3 text-sm font-semibold mb-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <RefreshCw className={`h-4 w-4 shrink-0 text-emerald-400 ${reportLoading ? "animate-spin" : ""}`} />
                        <span className="truncate text-emerald-200">
                          {reportStage || (reportProgress >= 100 ? "Report Generated!" : "Processing report on server...")}
                        </span>
                      </div>
                      <span className="text-base font-bold text-emerald-400 shrink-0 font-mono">
                        {reportProgress}%
                      </span>
                    </div>

                    {/* Progress Bar Track */}
                    <div className="h-3 w-full overflow-hidden rounded-full bg-white/10 p-0.5 border border-white/10 shadow-inner">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-green-400 to-teal-300 shadow transition-all duration-300 ease-out"
                        style={{ width: `${Math.max(5, Math.min(100, reportProgress))}%` }}
                      />
                    </div>

                    {/* Footer Info */}
                    <div className="mt-2 flex items-center justify-between text-xs text-gray-300">
                      <span>⏱ Elapsed: {formatElapsedSeconds(reportElapsedSeconds)}</span>
                      <span className="text-emerald-300 font-medium">
                        {reportProgress >= 100
                          ? "✅ Download ready!"
                          : reportProgress >= 88
                          ? "📦 Finalizing Excel file..."
                          : reportProgress >= 50
                          ? "📊 Generating sheets & legends..."
                          : reportProgress >= 30
                          ? "🧹 Cleaning network logs..."
                          : "⏳ Extracting zip data..."}
                      </span>
                    </div>
                  </div>
                )}

                <Button
                  onClick={handleGenerateReport}
                  disabled={reportLoading}
                  className="w-full bg-green-600 hover:bg-green-700 text-white font-medium py-2 px-4 rounded-md transition shadow"
                >
                  {reportLoading ? (
                    <>
                      <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                      Generating Report ({reportProgress}%)...
                    </>
                  ) : (
                    `Generate & Download ${REPORT_TYPE_OPTIONS[reportType]?.label || "PDF"} Report`
                  )}
                </Button>
              </div>
            )}
          </TabsContent>
        </Tabs>

        {/* ---------- Error Log Section ---------- */}
        {errorLog && (
          <div className="mt-6 p-4 bg-red-100 border border-red-300 text-red-700 rounded whitespace-pre-wrap max-h-60 overflow-auto">
            <strong>Error Log:</strong>
            <pre>{errorLog}</pre>
          </div>
        )}

        {/* ---------- Upload Action Buttons for Session Tab ---------- */}
        {activeTab === "session" && (
          <div className="mt-8 flex flex-col items-center gap-2">
            {batchUploading && sessionFiles.length > 1 && (
              <p className="text-sm text-blue-200">
                Uploading {
                  Object.values(fileStatuses).filter((s) =>
                    ["success", "error", "processing"].includes(s.status)
                  ).length
                } of {sessionFiles.length}…
              </p>
            )}
            <div className="flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row sm:gap-4">
              <Button
                onClick={handleUpload}
                disabled={batchUploading}
                size="lg"
                className="w-full bg-white text-gray-700 hover:bg-blue-200 sm:w-auto"
              >
                {batchUploading ? <Spinner /> : "Upload & Process"}
              </Button>
              <Button
                onClick={() => excelApi.downloadTemplate(1)}
                variant="outline"
                size="lg"
                className="w-full bg-white text-gray-700 hover:bg-blue-200 sm:w-auto"
              >
                <Download className="mr-2 h-4 w-4" />
                Download Template
              </Button>
            </div>
          </div>
        )}

        {/* ---------- Upload History ---------- */}
        {activeTab === "session" && <div className="mt-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Upload History</h2>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fetchUploadedFiles({ showLoader: true, showError: true })}
              disabled={historyLoading}
              className="bg-white text-gray-700 hover:bg-blue-200"
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${historyLoading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
          {historyError && <p className="mb-2 text-sm text-yellow-200" role="status">{historyError}</p>}
          <div className="overflow-x-auto rounded-lg border bg-gray-500">
            <Table className="min-w-[760px]">
              <TableHeader>
                <TableRow>
                  <TableHead>File Name</TableHead>
                  <TableHead>Uploaded By</TableHead>
                  <TableHead>Session ID</TableHead>
                  <TableHead>Uploaded On</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Remarks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {historyLoading && uploadedFiles.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center">
                      <Spinner />
                    </TableCell>
                  </TableRow>
                ) : uploadedFiles.length > 0 ? (
                  uploadedFiles.map((file, index) => {
                    const status = normalizeStatus(file.status);
                    const statusClass =
                      status === "success"
                        ? "text-green-200"
                        : status === "processing"
                          ? "text-yellow-200"
                          : "text-red-200";

                    return (
                      <TableRow key={file.id ?? `${file.file_name}-${file.uploaded_on ?? index}`}>
                        <TableCell className="max-w-[220px] whitespace-normal break-all" title={file.file_name}>{file.file_name}</TableCell>
                        <TableCell className="max-w-[180px] whitespace-normal break-words">{file.uploaded_by}</TableCell>
                        <TableCell className="whitespace-nowrap">{formatSessionCell(file.session_id)}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          {file.uploaded_on ? new Date(file.uploaded_on).toLocaleString() : "N/A"}
                        </TableCell>
                        <TableCell className={`${statusClass} whitespace-nowrap`}>
                          {file.status}
                        </TableCell>
                        <TableCell className="max-w-[260px] whitespace-normal break-words">{file.remarks}</TableCell>
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center h-24">
                      No history found.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </div>}
      </div>
    </div>
  );
};

export default UploadDataPage;
