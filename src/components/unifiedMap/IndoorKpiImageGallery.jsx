import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2, RefreshCw, X } from "lucide-react";
import { indoorPlanningApi } from "@/api/apiEndpoints";

const KPI_IMAGES = [
  { key: "RSRP", label: "RSRP" },
  { key: "RSRQ", label: "RSRQ" },
  { key: "SINR", label: "SINR" },
  { key: "DL_THPT", label: "Downlink Throughput" },
  { key: "UL_THPT", label: "Uplink Throughput" },
  { key: "EARFCN", label: "EARFCN" },
  { key: "VOLTE_CALL", label: "VoLTE Call" },
  { key: "PCI", label: "PCI" },
];

export default function IndoorKpiImageGallery({ sessionIds = [], countryCode = "" }) {
  const normalizedSessionIds = useMemo(
    () => [...new Set((sessionIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))],
    [sessionIds],
  );
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [images, setImages] = useState({});
  const [loadingKpis, setLoadingKpis] = useState(() => new Set());
  const [expandedCard, setExpandedCard] = useState(null);
  const [fullscreenKpi, setFullscreenKpi] = useState(null);
  const requestControllers = useRef(new Map());
  const objectUrls = useRef(new Map());

  useEffect(() => {
    if (!normalizedSessionIds.length) {
      setSelectedSessionId("");
      return;
    }
    if (!normalizedSessionIds.includes(Number(selectedSessionId))) {
      setSelectedSessionId(String(normalizedSessionIds[0]));
    }
  }, [normalizedSessionIds, selectedSessionId]);

  const loadKpiImage = useCallback(async (kpiKey) => {
    if (!selectedSessionId) return;

    requestControllers.current.get(kpiKey)?.abort();
    const controller = new AbortController();
    requestControllers.current.set(kpiKey, controller);
    setLoadingKpis((current) => new Set(current).add(kpiKey));

    try {
      const response = await indoorPlanningApi.getSessionKpiImage(
        selectedSessionId,
        kpiKey,
        countryCode,
        { signal: controller.signal },
      );
      // The shared Axios response interceptor unwraps successful responses,
      // so blob requests may resolve directly to the Blob instead of { data }.
      const blob = response instanceof Blob ? response : response?.data;
      if (!(blob instanceof Blob)) throw new Error("Image response was not a Blob.");
      if (controller.signal.aborted) return;

      const nextUrl = URL.createObjectURL(blob);
      const previousUrl = objectUrls.current.get(kpiKey);
      if (previousUrl) URL.revokeObjectURL(previousUrl);
      objectUrls.current.set(kpiKey, nextUrl);
      setImages((current) => ({ ...current, [kpiKey]: { url: nextUrl, error: "" } }));
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error?.response?.status;
      setImages((current) => ({
        ...current,
        [kpiKey]: {
          ...current[kpiKey],
          error: status === 404 ? "Image unavailable" : "Could not load image",
        },
      }));
    } finally {
      if (requestControllers.current.get(kpiKey) === controller) {
        requestControllers.current.delete(kpiKey);
        setLoadingKpis((current) => {
          const next = new Set(current);
          next.delete(kpiKey);
          return next;
        });
      }
    }
  }, [selectedSessionId, countryCode]);

  useEffect(() => {
    setImages({});
    setExpandedCard(null);
    setFullscreenKpi(null);
    setLoadingKpis(new Set());
    objectUrls.current.forEach((url) => URL.revokeObjectURL(url));
    objectUrls.current.clear();
    KPI_IMAGES.forEach(({ key }) => loadKpiImage(key));

    return () => {
      requestControllers.current.forEach((controller) => controller.abort());
      requestControllers.current.clear();
      objectUrls.current.forEach((url) => URL.revokeObjectURL(url));
      objectUrls.current.clear();
    };
  }, [loadKpiImage]);

  return (
    <section className="absolute inset-0 z-[100] overflow-y-auto bg-slate-950 p-4 text-white sm:p-6" aria-label="Indoor KPI map images">
      <div className="mx-auto max-w-[1800px]">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Indoor KPI Images</h2>
            <p className="mt-1 text-sm text-slate-400">Select a session to view its signal and throughput maps.</p>
          </div>
          {normalizedSessionIds.length > 0 && (
            <label className="flex items-center gap-2 text-sm text-slate-300">
              Session
              <select
                value={selectedSessionId}
                onChange={(event) => setSelectedSessionId(event.target.value)}
                className="h-9 rounded-md border border-slate-600 bg-slate-800 px-3 text-white"
                aria-label="Select session for indoor KPI images"
              >
                {normalizedSessionIds.map((id) => <option key={id} value={id}>{id}</option>)}
              </select>
            </label>
          )}
        </div>

        {!normalizedSessionIds.length ? (
          <div className="rounded-lg border border-slate-700 bg-slate-900 p-8 text-center text-slate-300">
            Select a project or session with drive logs to view indoor images.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {KPI_IMAGES.map((kpi) => {
              const image = images[kpi.key];
              const isExpanded = expandedCard === kpi.key;
              const isLoading = loadingKpis.has(kpi.key);
              return (
                <article key={kpi.key} className={`overflow-hidden rounded-lg border border-slate-700 bg-slate-900 shadow-lg ${isExpanded ? "md:col-span-2 2xl:col-span-3" : ""}`}>
                  <div className="flex items-center justify-between gap-3 border-b border-slate-700 px-4 py-2.5">
                    <h3 className="text-sm font-semibold">{kpi.label}</h3>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => loadKpiImage(kpi.key)} disabled={isLoading} title={`Refresh ${kpi.label} image`} aria-label={`Refresh ${kpi.label} image`} className="rounded p-2 text-slate-300 hover:bg-slate-700 hover:text-white disabled:opacity-50">
                        <RefreshCw size={16} className={isLoading ? "animate-spin" : ""} />
                      </button>
                      <button type="button" onClick={() => setExpandedCard(isExpanded ? null : kpi.key)} title={isExpanded ? "Restore card size" : "Increase card size"} aria-label={isExpanded ? `Restore ${kpi.label} card size` : `Increase ${kpi.label} card size`} className="rounded p-2 text-slate-300 hover:bg-slate-700 hover:text-white">
                        {isExpanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                      </button>
                      <button type="button" onClick={() => image?.url && setFullscreenKpi(kpi.key)} disabled={!image?.url} title={`View ${kpi.label} fullscreen`} aria-label={`View ${kpi.label} fullscreen`} className="rounded p-2 text-slate-300 hover:bg-slate-700 hover:text-white disabled:opacity-40">
                        <Maximize2 size={16} />
                      </button>
                    </div>
                  </div>
                  <div className={`flex ${isExpanded ? "aspect-[16/9]" : "aspect-[4/3]"} items-center justify-center bg-slate-800 p-2`}>
                    {image?.url ? (
                      <img src={image.url} alt={`${kpi.label} map for session ${selectedSessionId}`} className="h-full w-full object-contain" />
                    ) : (
                      <p className="text-sm text-slate-400">{isLoading ? "Loading image…" : image?.error || "Image unavailable"}</p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {fullscreenKpi && images[fullscreenKpi]?.url && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/95 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label={`${fullscreenKpi} fullscreen image`}>
          <div className="flex h-full w-full max-w-[1800px] flex-col">
            <div className="mb-3 flex items-center justify-between text-white">
              <h2 className="text-base font-semibold">{KPI_IMAGES.find((item) => item.key === fullscreenKpi)?.label} · Session {selectedSessionId}</h2>
              <button type="button" onClick={() => setFullscreenKpi(null)} title="Close fullscreen" aria-label="Close fullscreen image" className="rounded-md p-2 hover:bg-white/15">
                <X size={22} />
              </button>
            </div>
            <img src={images[fullscreenKpi].url} alt={`${fullscreenKpi} map for session ${selectedSessionId}`} className="min-h-0 flex-1 object-contain" />
          </div>
        </div>
      )}
    </section>
  );
}
