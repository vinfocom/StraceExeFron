// Maps a raw extra_json MAC-detail field name (e.g. "lte_mac_dl_delivered_mbps",
// "nr_dl_bler_init", "pusch_tx") to one of the configurable threshold buckets,
// so numeric MAC/PHY performance fields get range-based coloring instead of
// categorical/hash coloring. Fields with no match here (dl_mod, nr_serving,
// nr_dl_pci, nr_dl_arfcn, ...) stay categorical.
export const resolveMacDetailMetricKey = (fieldName) => {
  const path = String(fieldName || "").trim().toLowerCase();
  const leaf = path.split(".").pop()?.replace(/\[\d+\]$/, "") || "";
  const name = leaf.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!name) return null;

  // L3 signal fields use the standard signal KPI ranges. NR fields use the
  // 5G bucket; all other signal fields use the configured default ranges.
  if (name.includes("rsrp")) return "rsrp";
  if (name.includes("rsrq")) return "rsrq";
  if (name.includes("sinr")) return "sinr";

  if (name.endsWith("mbps")) {
    const isDelivered = name.includes("delivered");
    if (/(^|_)ul(_|$)/.test(name)) return isDelivered ? "mac_ul_delivered" : "mac_ul";
    if (/(^|_)dl(_|$)/.test(name)) return isDelivered ? "mac_dl_delivered" : "mac_dl";
    return null;
  }

  if (name === "dl_tpt" || name === "dl_thpt" || name === "dl_rpt") return "dl_thpt";
  if (name === "ul_tpt" || name === "ul_thpt" || name === "ul_rpt") return "ul_thpt";

  // Initial BLER (pre-retransmission) must be checked before the generic
  // "bler" match since its name is a superset ("..._bler_init").
  if (name.includes("bler_init")) return "mac_bler_init";
  if (name.includes("bler")) return "mac_bler";
  // CQI and MCS are both discrete radio-quality indices; use the configured
  // MAC MCS ranges for CQI so its map legend and coloring are range-based too.
  if (name.includes("cqi")) return "mac_mcs";
  if (/(^|_)mcs(_|$)/.test(name)) return "mac_mcs";
  if (name.includes("retx")) return "mac_retx";
  if (/(^|_)rb(_|$)/.test(name)) return "mac_rb";
  if (name.includes("grants")) return "mac_grants";
  if (name.endsWith("pct") && (name.includes("qpsk") || name.includes("qam"))) {
    return "mac_modulation_pct";
  }
  if (name === "pusch_tx" || /(^|_)(tx_power|transmit_power)(_|$)/.test(name)) return "mac_tx_power";

  return null;
};

export const getMacDetailThresholds = (thresholds, fieldName) => {
  const metricKey = resolveMacDetailMetricKey(fieldName);
  if (!metricKey) return [];

  const name = String(fieldName || "").trim().toLowerCase();
  const isNrField = /(^|[._\s])nr(?:[_\s.]|$)/.test(name) || name.includes("_nr");
  const technologyBucket = isNrField ? "5g" : "default";
  const bucketedRanges = thresholds?.__bucketed?.[metricKey];
  const configuredRanges = bucketedRanges?.[technologyBucket];

  if (Array.isArray(configuredRanges) && configuredRanges.length) {
    return configuredRanges;
  }

  return Array.isArray(thresholds?.[metricKey]) ? thresholds[metricKey] : [];
};

const stringToColor = (str) => {
  if (!str) return "#a8a6a2";
  
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
    hash = hash & hash;
  }
  
  const hue = Math.abs(hash % 360);
  const saturation = 65 + (Math.abs(hash) % 20);
  const lightness = 45 + (Math.abs(hash) % 15);
  
  return `hsl(${hue}, ${saturation}%, ${lightness}%)`;
};

const stringToHexColor = (str) => {
  if (!str) return "#a8a6a2";
  
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  
  let color = '#';
  for (let i = 0; i < 3; i++) {
    const value = (hash >> (i * 8)) & 0xFF;
    color += ('00' + value.toString(16)).substr(-2);
  }
  
  return color;
};

const DYNAMIC_COLOR_PALETTE = [
  "#FF5733", "#33FF57", "#3357FF", "#FF33A1", "#A133FF",
  "#33FFF5", "#FFD133", "#FF8C33", "#8CFF33", "#338CFF",
  "#FF3333", "#33FF8C", "#5733FF", "#FF33D1", "#33FFD1",
  "#D1FF33", "#FF6633", "#66FF33", "#3366FF", "#FF3366",
  "#C70039", "#900C3F", "#581845", "#1A5276", "#148F77",
  "#D4AC0D", "#AF601A", "#6C3483", "#1E8449", "#2874A6",
  "#CB4335", "#7D3C98", "#2E86C1", "#17A589", "#D68910",
  "#BA4A00", "#8E44AD", "#3498DB", "#16A085", "#F39C12",
];

const dynamicColorCache = {
  provider: {},
  technology: {},
  band: {},
  nodebid: {},
  cell_id: {},
  earfcn: {},
  pci: {},
  tac: {},
  mac_detail: {},
};

const hashString = (str) => {
  let hash = 0;
  const normalizedStr = String(str || "").toLowerCase().trim();
  for (let i = 0; i < normalizedStr.length; i++) {
    const char = normalizedStr.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
};

export const generateColorFromHash = (str) => {
  const hash = hashString(str);
  const index = hash % DYNAMIC_COLOR_PALETTE.length;
  return DYNAMIC_COLOR_PALETTE[index];
};

const normalizeProviderNameUncached = (rawName) => {
  if (!rawName) return null;

  const invalidValues = ["000 000", "000000", " 000 000 ", "404440", "404011"];
  const s = String(rawName).trim().replace(/^["']+|["']+$/g, "");

  if (/^\/+$/.test(s)) return null;
  if (/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(s)) return null;
  if (invalidValues.includes(s)) return null;

  const looksLikeWifiSsid =
    /_/.test(s) &&
    !/^(IND[-_\s]?|IN[-_\s]?)/i.test(s) &&
    !/\b(4G|5G|LTE|NR|CELL|MOBILE)\b/i.test(s);
  if (looksLikeWifiSsid) return s;

  const cleaned = s.toUpperCase().replace(/[\s\-_]/g, "");

  if (cleaned.includes("JIO") || cleaned.includes("JIOTRUE")) {
    return "Jio";
  }

  if (cleaned.includes("AIRTEL")) {
    return "Airtel";
  }

  if (
    cleaned === "VI" ||
    cleaned.includes("VIINDIA") ||
    cleaned.includes("VODAFONE") ||
    cleaned.includes("IDEA")
  ) {
    return "VI India";
  }

  if (cleaned.includes("YAS")) {
    return "Yas";
  }

  if (cleaned.includes("BSNL")) {
    return "BSNL";
  }

  if (
    cleaned.includes("FAREASTONE") ||
    cleaned.includes("EASTONE") ||
    cleaned.includes("遠傳電信")
  ) {
    return "Far Eastone";
  }

  if ((cleaned === "466001")) return "(466001)IR";

  if (
    cleaned.includes("TWMOBILE") ||
    cleaned.includes("TAIWANMOBILE") ||
    cleaned.includes("台灣大哥大")
  ) {
    return "TW Mobile";
  }

  if (
    cleaned.includes("CHUNGHWA") ||
    cleaned.includes("中華電信")
  ) {
    return "Chunghwa Telecom";
  }

  if (
    cleaned.includes("APTG") ||
    cleaned.includes("ASIAPACIFIC") ||
    cleaned.includes("亞太電信")
  ) {
    return "APTG";
  }

  return s;
};

const normalizeTechNameUncached = (tech, band = null) => {
  const technologyToken = String(tech ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  // Preserve explicit modes before an NR band can reduce the label to generic 5G.
  if (technologyToken.includes("LTEANCHOR") && technologyToken.includes("NSA")) {
    return "4G(LTE-ANCHOR NSA)";
  }
  if (
    technologyToken.includes("NSA") ||
    technologyToken.includes("NONSTANDALONE") ||
    technologyToken.includes("ENDC")
  ) {
    return "5G NSA";
  }
  if (
    technologyToken === "SA" ||
    /(?:^|[^A-Z0-9])SA(?:$|[^A-Z0-9])/i.test(String(tech ?? "")) ||
    /^(?:5G|NR)(?:5G|NR)?SA$/.test(technologyToken) ||
    technologyToken.includes("STANDALONE")
  ) {
    return "5G SA";
  }

  if (band) {
    const bandStr = String(band).trim().toLowerCase();
    const nrBandPattern = /^n\d+/i;
    
    if (nrBandPattern.test(bandStr)) {
      return "5G";
    }
    
    const fiveGBands = ['n78', 'n77', 'n41', 'n1', 'n28', 'n3', 'n5', 'n7', 'n8', 'n20', 'n38', 'n40', 'n66', 'n71', 'n257', 'n258', 'n260', 'n261'];
    if (fiveGBands.includes(bandStr)) {
      return "5G";
    }
  }

  if (!tech) return "Unknown";

  const techStr = String(tech).trim();
  
  const InvalidValues = [
    "000", "00", "Unknown/No Service", "Unknown / No Service", 
    "UNKNOWN / NO SERVICE", "Unknown", "undefined", "null", "404440", "404011"
  ];
  
  if (InvalidValues.includes(techStr)) return "Unknown";

  const t = techStr.toUpperCase();

  const isLteAnchorNsa =
    (t.includes("LTE ANCHOR") || t.includes("LTE-ANCHOR") || t.includes("LTE_ANCHOR")) &&
    t.includes("NSA");

  if (isLteAnchorNsa) {
    return "4G(LTE-ANCHOR NSA)";
  }

  const has5GSignal =
    t === "NR" ||
    t.includes("5G") ||
    t.includes("NR NSA") ||
    t.includes("NR SA") ||
    t.includes("NR-CA") ||
    t.includes("NR-DC") ||
    t.includes("VONR") ||
    t.includes("NSA") ||
    t.includes("ENDC") ||
    t.includes("EN-DC");

  if (has5GSignal) {
    return "5G";
  }

  if (
    t.includes("LTE") ||
    t.includes("LTE-A") ||
    t.includes("LTE A") ||
    t.includes("LTE-A PRO") ||
    t.includes("LTE A PRO") ||
    t.includes("LTE CA") ||
    t.includes("VOLTE") ||
    t.includes("NB-IOT") ||
    t.includes("LTE-M") ||
    t.includes("4G") ||
    t.includes("4G+")
  ) {
    return "4G";
  }
  
  if (
    t.includes("3G") ||
    t.includes("WCDMA") ||
    t.includes("UMTS") ||
    t.includes("HSPA") ||
    t.includes("HSPA+") ||
    t.includes("DC-HSPA+")
  ) {
    return "3G";
  }
  
  if (t.includes("2G") || t.includes("EDGE") || t.includes("GSM") || t.includes("GPRS")) {
    return "2G";
  }
  
  return tech;
};

const normalizeBandNameUncached = (band) => {
  if (band === null || band === undefined) return "Unknown";

  const raw = String(band).trim();
  if (!raw) return "Unknown";

  const upperRaw = raw.toUpperCase();
  if (
    upperRaw === "UNKNOWN" ||
    upperRaw === "N/A" ||
    upperRaw === "NA" ||
    upperRaw === "NULL" ||
    upperRaw === "UNDEFINED"
  ) {
    return "Unknown";
  }

  const nrMatch = raw.match(/^N\s*[-_\s]*([+-]?\d+)$/i);
  if (nrMatch) {
    const val = Math.abs(parseInt(nrMatch[1], 10));
    return Number.isFinite(val) && val > 0 ? `n${val}` : "Unknown";
  }

  const lteMatch = raw.match(/^(?:B|BAND)\s*[-_\s]*([+-]?\d+)$/i);
  if (lteMatch) {
    const val = Math.abs(parseInt(lteMatch[1], 10));
    return Number.isFinite(val) && val > 0 ? `B${val}` : "Unknown";
  }

  const numeric = parseInt(raw, 10);
  if (Number.isFinite(numeric) && numeric !== 0) {
    return `B${Math.abs(numeric)}`;
  }

  return raw;
};

// These normalizers are used in several filter/legend passes. Cache by their
// primitive inputs so the regex/text classification is paid once per field
// value instead of once per render pass and log.
const providerNameCache = new Map();
const techNameCache = new Map();
const bandNameCache = new Map();

export const normalizeProviderName = (rawName) => {
  const key = `${typeof rawName}:${String(rawName ?? "")}`;
  if (!providerNameCache.has(key)) providerNameCache.set(key, normalizeProviderNameUncached(rawName));
  return providerNameCache.get(key);
};

export const normalizeTechName = (tech, band = null) => {
  const key = `${typeof tech}:${String(tech ?? "")}\u0000${typeof band}:${String(band ?? "")}`;
  if (!techNameCache.has(key)) techNameCache.set(key, normalizeTechNameUncached(tech, band));
  return techNameCache.get(key);
};

export const normalizeBandName = (band) => {
  const key = `${typeof band}:${String(band ?? "")}`;
  if (!bandNameCache.has(key)) bandNameCache.set(key, normalizeBandNameUncached(band));
  return bandNameCache.get(key);
};

export const COLOR_SCHEMES = {
  provider: {
    Jio: "#3B82F6",
    Airtel: "#EF4444",
    "VI India": "#22C55E",
    BSNL: "#F59E0B",
    Yas: "#7d1b49",
    "(466001)IR": "#6b705c",
    "Far Eastone": "#00B4D8", 
    "TW Mobile": "#F77F00",   
    "Chunghwa Telecom": "#E63946", 
    "APTG": "#2A9D8F",        
    Unknown: "#a8a6a2",
  },
  technology: {
    "5G": "#EC4899",
    "5G SA": "#EC4899",
    "5G NSA": "#EC4899",
    "NR (5G NSA)": "#EC4899",
    "NR (5G SA)": "#EC4899",
    "4G(LTE-ANCHOR NSA)": "#6366F1",
    "4G": "#8B5CF6",
    LTE: "#8B5CF6",
    "3G": "#10B981",
    "2G": "#6B7280",
    Unknown: "#a8a6a2",
  },
  band: {
    1: "#EF4444", B1: "#EF4444",
    2: "#F59E0B", B2: "#F59E0B",
    3: "#EF4444", B3: "#EF4444",
    4: "#F59E0B", B4: "#F59E0B",
    5: "#F59E0B", B5: "#F59E0B",
    6: "#EF4444", B6: "#EF4444",
    7: "#10B981", B7: "#10B981",
    8: "#10B981", B8: "#10B981",
    9: "#F59E0B", B9: "#F59E0B",
    12: "#3B82F6", B12: "#3B82F6",
    13: "#3B82F6", B13: "#3B82F6",
    17: "#3B82F6", B17: "#3B82F6",
    18: "#10B981", B18: "#10B981",
    19: "#EF4444", B19: "#EF4444",
    20: "#3B82F6", B20: "#3B82F6",
    25: "#8B5CF6", B25: "#8B5CF6",
    26: "#8B5CF6", B26: "#8B5CF6",
    28: "#EC4899", B28: "#EC4899",
    38: "#6366F1", B38: "#6366F1",
    39: "#6366F1", B39: "#6366F1",
    40: "#3B82F6", B40: "#3B82F6",
    41: "#8B5CF6", B41: "#8B5CF6",
    n5: "#F59E0B",
    n28: "#EC4899",
    n78: "#F472B6",
    Unknown: "#a8a6a2",
  },
  nodebid: {
    Unknown: "#a8a6a2",
  },
  cell_id: {
    Unknown: "#a8a6a2",
  },
  earfcn: {
    Unknown: "#a8a6a2",
  },
  pci: {
    Unknown: "#a8a6a2",
  },
  tac: {
    Unknown: "#a8a6a2",
  },
  mac_detail: {
    Unknown: "#a8a6a2",
  },
};

const DEFAULT_TECHNOLOGY_SCHEME = {
  ...COLOR_SCHEMES.technology,
};

const isValidHexColor = (value) =>
  /^#[0-9a-f]{6}$/i.test(String(value ?? "").trim());

const extractConfiguredTechnologyColor = (entries, fallbackColor) => {
  const list = Array.isArray(entries) ? entries : [];
  const match = list.find((entry) => isValidHexColor(entry?.color));
  return match?.color || fallbackColor;
};

export const applyTechnologyColorSettings = (settings = {}) => {
  const technologyScheme = COLOR_SCHEMES.technology;
  const twoGColor = extractConfiguredTechnologyColor(
    settings.twoG,
    DEFAULT_TECHNOLOGY_SCHEME["2G"],
  );
  const threeGColor = extractConfiguredTechnologyColor(
    settings.threeG,
    DEFAULT_TECHNOLOGY_SCHEME["3G"],
  );
  const fourGColor = extractConfiguredTechnologyColor(
    settings.fourG,
    DEFAULT_TECHNOLOGY_SCHEME["4G"],
  );
  const fiveGColor = extractConfiguredTechnologyColor(
    settings.fiveG,
    DEFAULT_TECHNOLOGY_SCHEME["5G"],
  );

  Object.keys(technologyScheme).forEach((key) => {
    delete technologyScheme[key];
  });

  Object.assign(technologyScheme, DEFAULT_TECHNOLOGY_SCHEME, {
    "2G": twoGColor,
    "3G": threeGColor,
    "4G": fourGColor,
    LTE: fourGColor,
    "4G(LTE-ANCHOR NSA)": fourGColor,
    "5G": fiveGColor,
    "5G SA": fiveGColor,
    "5G NSA": fiveGColor,
    "NR (5G NSA)": fiveGColor,
    "NR (5G SA)": fiveGColor,
  });
};

export const getLogColor = (colorBy, value, defaultColor = "#a8a6a2", fieldName) => {
  if (!colorBy || !value) {
    return defaultColor;
  }

  const cacheKey = colorBy === "mac_detail" && fieldName
    ? `mac_detail:${fieldName}`
    : colorBy;
  const scheme = COLOR_SCHEMES[colorBy];
  if (!scheme) {
    return defaultColor;
  }

  let normalizedValue = String(value).trim();

  // Value Normalizations
  if (colorBy === "provider") {
    normalizedValue = normalizeProviderName(value);
  } else if (colorBy === "technology") {
    normalizedValue = normalizeTechName(value);
  } else if (colorBy === "band") {
    if (normalizedValue === "-1" || normalizedValue === "") {
      normalizedValue = "Unknown";
    } else {
      normalizedValue = normalizeBandName(value);
    }
  } else if (colorBy === "pci") {
    const pci = Number.parseInt(normalizedValue, 10);
    normalizedValue = Number.isFinite(pci) ? String(pci) : "Unknown";
  } else if (colorBy === "earfcn") {
    normalizedValue = String(normalizedValue ?? "").trim() || "Unknown";
  }

  // Handle fully unknown values
  if (!normalizedValue || normalizedValue === "Unknown") {
    return scheme["Unknown"] || defaultColor;
  }

  // 1. Check if color has been explicitly overridden/cached by the user FIRST
  if (dynamicColorCache[cacheKey] && dynamicColorCache[cacheKey][normalizedValue]) {
    return dynamicColorCache[cacheKey][normalizedValue];
  }

  // 2. Fallback to predefined Scheme EXACT match
  if (scheme[normalizedValue]) {
    return scheme[normalizedValue];
  }

  // 3. Fallback to predefined Scheme CASE-INSENSITIVE match
  const matchKey = Object.keys(scheme).find(
    (key) => key.toLowerCase() === normalizedValue.toLowerCase()
  );

  if (matchKey) {
    return scheme[matchKey];
  }

  // 4. Generate dynamic hash color if completely unknown
  if (!dynamicColorCache[cacheKey]) dynamicColorCache[cacheKey] = {};
  if (!dynamicColorCache[cacheKey][normalizedValue]) {
    const entries = Object.keys(dynamicColorCache[cacheKey]);
    if (entries.length >= 500) delete dynamicColorCache[cacheKey][entries[0]];
    dynamicColorCache[cacheKey][normalizedValue] = generateColorFromHash(`${cacheKey}:${normalizedValue}`);
  }

  return dynamicColorCache[cacheKey][normalizedValue];
};

export const getProviderColor = (provider) => {
  const normalized = normalizeProviderName(provider);
  return getLogColor("provider", normalized, "#a8a6a2");
};

export const getTechnologyColor = (technology) => {
  const normalized = normalizeTechName(technology);
  return getLogColor("technology", normalized, "#a8a6a2");
};

export const getBandColor = (band) => {
  const normalized = normalizeBandName(band);
  return getLogColor("band", normalized, "#a8a6a2");
};

export const getDynamicColorCache = () => dynamicColorCache;

export const clearDynamicColorCache = () => {
  dynamicColorCache.provider = {};
  dynamicColorCache.technology = {};
  dynamicColorCache.band = {};
  dynamicColorCache.nodebid = {};
  dynamicColorCache.cell_id = {};
  dynamicColorCache.earfcn = {};
  dynamicColorCache.pci = {};
  dynamicColorCache.tac = {};
  dynamicColorCache.mac_detail = {};
};

export const registerColor = (colorBy, value, color, fieldName) => {
  const cacheKey = colorBy === "mac_detail" && fieldName ? `mac_detail:${fieldName}` : colorBy;
  if (!dynamicColorCache[cacheKey]) dynamicColorCache[cacheKey] = {};
  if (Object.keys(dynamicColorCache[cacheKey]).length >= 500) {
    delete dynamicColorCache[cacheKey][Object.keys(dynamicColorCache[cacheKey])[0]];
  }
  dynamicColorCache[cacheKey][value] = color;
};

export const getRegisteredColor = (colorBy, value, fieldName) => {
  const cacheKey = colorBy === "mac_detail" && fieldName ? `mac_detail:${fieldName}` : colorBy;
  const cache = dynamicColorCache[cacheKey];
  if (!cache) return null;

  let normalizedValue = String(value ?? "").trim();
  if (colorBy === "pci") {
    const pci = Number.parseInt(normalizedValue, 10);
    normalizedValue = Number.isFinite(pci) ? String(pci) : "Unknown";
  }

  return cache[normalizedValue] || null;
};

export const getAllRegisteredColors = (colorBy, fieldName) => {
  const predefined = COLOR_SCHEMES[colorBy] || {};
  const cacheKey = colorBy === "mac_detail" && fieldName ? `mac_detail:${fieldName}` : colorBy;
  const dynamic = dynamicColorCache[cacheKey] || {};
  return { ...predefined, ...dynamic };
};
