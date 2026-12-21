import React from "react";
import { LoadingSpinner } from "../common/LoadingSpinner";

const SUMMARY_FIELDS = [
  ["source", "Source"],
  ["stalls", "Stalls"],
  ["mos_est", "MOS Estimate"],
  ["stall_ms", "Stall Time (ms)"],
  ["completed", "Completed"],
  ["played_ms", "Played Time (ms)"],
  ["duration_s", "Duration (s)"],
  ["stall_count", "Stall Count"],
  ["stall_ratio", "Stall Ratio"],
  ["requests", "Requests"],
  ["requests_with_itag", "Requests with itag"],
  ["loaded_fraction", "Loaded Fraction"],
  ["longest_stall_ms", "Longest Stall (ms)"],
  ["quality_reported", "Quality Reported"],
  ["time_to_first_frame_ms", "Time to First Frame (ms)"],
];

function formatValue(value) {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

// A single stall may arrive as [Unix timestamp in ms, duration in ms].
const isStallPair = (value) =>
  Array.isArray(value) && value.length === 2 &&
  Number.isSafeInteger(value[0]) && value[0] >= 1e12 && value[0] <= 8.64e15 &&
  Number.isFinite(value[1]);

function StallValues({ value }) {
  if (!Array.isArray(value)) return formatValue(value);
  if (value.length === 0) return "None";

  const stalls = isStallPair(value) ? [value] : value;
  return (
    <ul className="space-y-2">
      {stalls.map((stall, index) => {
        if (!isStallPair(stall)) return <li key={index}>{formatValue(stall)}</li>;
        const [timestamp, duration] = stall;
        const time = new Date(timestamp).toISOString();
        return (
          <li key={index}>
            <span>{duration} ms</span>
            <time dateTime={time} className="block text-xs text-slate-400">
              {time.replace("T", " ").replace("Z", " UTC")}
            </time>
          </li>
        );
      })}
    </ul>
  );
}

export default function VideoTestSummaryTab({ sessionIds, results = [], loading, error, onRetry }) {
  if (loading) return <LoadingSpinner message="Loading video test summaries..." />;

  if (error) {
    return (
      <div role="alert" className="rounded-lg border border-slate-700 bg-slate-900/60 p-4 text-sm text-slate-300">
        <p>Could not load video test summaries.</p>
        <button
          type="button"
          className="mt-3 rounded-md bg-slate-700 px-3 py-1.5 font-medium text-white hover:bg-slate-600"
          onClick={() => onRetry()}
        >
          Retry
        </button>
      </div>
    );
  }

  const resultsBySession = new Map(results.map((result) => [result.session_id, result]));
  const available = sessionIds.map((id) => resultsBySession.get(id)).filter(Boolean);
  const tested = available.filter((result) => result.has_video_test && result.video_summary);
  const unavailableCount = sessionIds.length - available.length;

  return (
    <div className="space-y-3 text-sm">
      {tested.length === 0 && available.length > 0 && (
        <p className="rounded-lg border border-slate-700 bg-slate-900/60 p-4 text-slate-400">
          No video tests were recorded for {sessionIds.length === 1 ? "this session" : "the available sessions"}.
        </p>
      )}
      {tested.length > 0 && sessionIds.length > 1 && (
        <p className="text-slate-400">
          {tested.length} of {sessionIds.length} selected sessions with video tests
        </p>
      )}
      {unavailableCount > 0 && (
        <p className="rounded-lg border border-slate-700 bg-slate-900/60 p-4 text-slate-400">
          Video test data is unavailable for {sessionIds.length === 1
            ? "this session"
            : `${unavailableCount} of ${sessionIds.length} selected sessions`}.
        </p>
      )}
      {tested.map(({ session_id: sessionId, video_summary: summary }) => (
        <section key={sessionId} className="overflow-hidden rounded-lg border border-slate-700 bg-slate-900/60">
          <h3 className="border-b border-slate-700 bg-slate-800/80 px-4 py-2.5 font-semibold text-slate-100">
            Session {sessionId}
          </h3>
          <dl className="divide-y divide-slate-800 px-4 py-1">
            {SUMMARY_FIELDS.map(([key, label]) => (
              <div key={key} className="grid grid-cols-2 gap-3 py-2">
                <dt className="min-w-0 break-words text-slate-400">{label}</dt>
                <dd className="min-w-0 whitespace-pre-wrap break-words text-slate-100">
                  {key === "stalls" ? <StallValues value={summary.stalls} /> : formatValue(summary[key])}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
