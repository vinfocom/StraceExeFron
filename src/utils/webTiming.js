export const WEB_TIMING_PHASES = [
  ["web_dns_ms", "DNS resolution"],
  ["web_tcp_ms", "TCP connection"],
  ["web_tls_ms", "TLS handshake"],
  ["web_ttfb_ms", "Request to first byte"],
  ["web_start_to_first_byte_ms", "Start to first byte"],
];

function readNumber(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function getProbeOutcome({ ok, httpCode, status }) {
  if (ok === "true" || ok === "1") return true;
  if (ok === "false" || ok === "0") return false;
  if (httpCode >= 100 && httpCode < 600) return httpCode < 500;
  return status ? status === "OK" : null;
}

function summarizeProbes(probes) {
  let answered = 0;
  let unknown = 0;
  const failures = new Map();
  for (const probe of probes) {
    const outcome = getProbeOutcome(probe);
    if (outcome === true) {
      answered += 1;
    } else if (outcome === null) {
      unknown += 1;
    } else {
      const reason = probe.status && probe.status !== "OK"
        ? probe.status
        : probe.httpCode >= 500 ? `HTTP ${probe.httpCode}` : "Status unavailable";
      failures.set(reason, (failures.get(reason) ?? 0) + 1);
    }
  }

  return {
    attempts: probes.length,
    answered,
    failed: probes.length - answered - unknown,
    unknown,
    availability: probes.length && !unknown ? (answered / probes.length) * 100 : null,
    failures: [...failures].sort(([a], [b]) => a.localeCompare(b)),
  };
}

function summarizePhase(probes, field) {
  const values = probes.map((probe) => probe[field]).filter((value) => value != null);
  if (!values.length) return { count: 0, avg: null, p95: null, max: null };

  values.sort((a, b) => a - b);
  return {
    count: values.length,
    avg: values.reduce((sum, value) => sum + value, 0) / values.length,
    p95: values[Math.ceil(values.length * 0.95) - 1],
    max: values.at(-1),
  };
}

export function summarizeWebTiming(locations) {
  const probesByHost = new Map();

  for (const { extra_fields: fields, session_id: sessionId } of locations) {
    const timestamp = readNumber(fields?.web_ts);
    const host = String(fields?.web_host ?? "").trim().toLowerCase();
    if (!host || !Number.isSafeInteger(timestamp) || timestamp <= 0) continue;

    if (!probesByHost.has(host)) probesByHost.set(host, new Map());
    const probes = probesByHost.get(host);
    const key = `${sessionId ?? ""}:${timestamp}`;
    if (!probes.has(key)) probes.set(key, {});
    const probe = probes.get(key);

    // A probe can be copied to several log rows. Retain any fields missing from the first copy.
    probe.ok ||= String(fields.web_ok ?? "").trim().toLowerCase();
    probe.status ||= String(fields.web_status ?? "").trim().toUpperCase();
    probe.httpCode ??= readNumber(fields.web_http_code);
    for (const [field] of WEB_TIMING_PHASES) {
      probe[field] ??= readNumber(fields[field]);
    }
  }

  const hosts = [];
  const allProbes = [];
  for (const [host, byKey] of probesByHost) {
    const probes = [...byKey.values()];
    for (const probe of probes) allProbes.push(probe);
    hosts.push({
      host,
      ...summarizeProbes(probes),
      phases: WEB_TIMING_PHASES.map(([field, label]) => ({ label, ...summarizePhase(probes, field) })),
    });
  }

  hosts.sort((a, b) => a.host.localeCompare(b.host));
  return { ...summarizeProbes(allProbes), hosts };
}
