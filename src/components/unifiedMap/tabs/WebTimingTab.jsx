import React, { useMemo } from "react";
import { summarizeWebTiming } from "@/utils/webTiming";

const timingFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const percentFormat = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 1,
});

function formatTiming(value) {
  return value == null ? "—" : timingFormat.format(value);
}

function ProbeCounts({ summary }) {
  const metrics = [
    ["Probes", summary.attempts],
    ["Answered", summary.answered],
    ["Failed", summary.failed],
    ["Availability", summary.availability == null ? "—" : percentFormat.format(summary.availability / 100)],
  ];
  if (summary.unknown) metrics.push(["Unknown outcome", summary.unknown]);

  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
      {metrics.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-slate-400">{label}</dt>
          <dd className="font-semibold tabular-nums text-slate-100">
            {typeof value === "number" ? value.toLocaleString() : value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function WebTimingTab({ locations, loading }) {
  const summary = useMemo(() => summarizeWebTiming(locations), [locations]);

  if (!summary.attempts) {
    return loading ? null : (
      <p className="rounded-lg border border-slate-700 bg-slate-900/60 p-4 text-sm text-slate-400">
        No web timing probes found in the current L3 data.
      </p>
    );
  }

  return (
    <div className="space-y-3 text-sm">
      <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-900/60 p-4">
        <ProbeCounts summary={summary} />
        <p className="text-xs text-slate-400">Unique probes observed in the current L3 data. A dash indicates an unavailable value.</p>
      </div>

      {summary.hosts.map((host) => (
        <section key={host.host} className="overflow-hidden rounded-lg border border-slate-700 bg-slate-900/60">
          <h3 className="break-all border-b border-slate-700 bg-slate-800/80 px-4 py-2.5 font-semibold text-slate-100">
            {host.host}
          </h3>
          <div className="space-y-3 p-4">
            {summary.hosts.length > 1 && <ProbeCounts summary={host} />}
            <div className="overflow-x-auto">
              <table aria-label={`Web timing for ${host.host}`} className="w-full whitespace-nowrap text-left tabular-nums">
                <thead className="text-xs text-slate-400">
                  <tr>
                    <th scope="col" className="pb-2 pr-3 font-medium">Timing phase</th>
                    <th scope="col" className="px-2 pb-2 text-right font-medium">Samples</th>
                    <th scope="col" className="px-2 pb-2 text-right font-medium">Avg (ms)</th>
                    <th scope="col" className="px-2 pb-2 text-right font-medium">P95 (ms)</th>
                    <th scope="col" className="pb-2 pl-2 text-right font-medium">Max (ms)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 text-slate-200">
                  {host.phases.map(({ label, count, avg, p95, max }) => (
                    <tr key={label}>
                      <th scope="row" className="py-2 pr-3 font-medium">{label}</th>
                      <td className="px-2 text-right">{count.toLocaleString()}</td>
                      <td className="px-2 text-right">{formatTiming(avg)}</td>
                      <td className="px-2 text-right">{formatTiming(p95)}</td>
                      <td className="pl-2 text-right">{formatTiming(max)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {host.failures.length > 0 && (
              <dl className="flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-800 pt-2 text-xs">
                {host.failures.map(([reason, count]) => (
                  <div key={reason} className="flex gap-2">
                    <dt className="break-all text-slate-400">{reason}</dt>
                    <dd className="text-slate-100">{count.toLocaleString()}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
