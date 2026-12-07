import React from "react";
import { Gauge, Activity, PlugZap } from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import { formatSpeed, isActiveStatus } from "../utils/format";

export const StatusBar: React.FC = () => {
  const { tasks, snapshots, settings, browserHostStatus, setShowOptions } =
    useDownloadStore();
  const tr = getTranslations(settings?.language);

  let activeCount = 0;
  let totalSpeed = 0;
  for (const t of tasks) {
    const snap = snapshots[t.id];
    const st = snap?.status ?? t.status;
    if (isActiveStatus(st)) {
      activeCount += 1;
      totalSpeed += snap?.speed_bps ?? 0;
    }
  }

  const globalLimit =
    settings?.speed_limiter_enabled && settings?.speed_limiter_bps
      ? settings.speed_limiter_bps
      : settings?.global_speed_limit_bps;
  const limiterActive = Boolean(settings?.speed_limiter_enabled);
  const hostConnected = browserHostStatus.toLowerCase().startsWith("connected");

  return (
    <footer className="flex items-center justify-between border-t border-slate-300 bg-slate-100 px-3 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
      <div className="flex items-center gap-4">
        <span className="flex items-center gap-1.5">
          <Activity className="h-3.5 w-3.5 text-sky-600" />
          {tr.statusBar.activeDownloads}{" "}
          <strong className="text-slate-800 dark:text-slate-100">{activeCount}</strong>
        </span>
        <span>
          {tr.statusBar.totalRate}{" "}
          <strong className="text-sky-700 tabular-nums dark:text-sky-400">
            {totalSpeed > 0 ? formatSpeed(totalSpeed) : "0 B/s"}
          </strong>
        </span>
        <span className="flex items-center gap-1">
          <PlugZap
            className={`h-3.5 w-3.5 ${hostConnected ? "text-emerald-600" : "text-amber-500"}`}
          />
          {tr.statusBar.browserHost}{" "}
          <strong
            className={
              hostConnected
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-amber-700 dark:text-amber-400"
            }
          >
            {browserHostStatus}
          </strong>
        </span>
      </div>

      <button
        type="button"
        onClick={() => setShowOptions(true)}
        className="flex items-center gap-1.5 rounded px-2 py-0.5 hover:bg-slate-200 dark:hover:bg-slate-800"
      >
        <Gauge className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
        <span>
          {tr.statusBar.globalLimit}{" "}
          <strong className="text-slate-800 dark:text-slate-100">
            {globalLimit ? formatSpeed(globalLimit) : tr.statusBar.unlimited}
            {limiterActive ? " [ON]" : ""}
          </strong>
        </span>
      </button>
    </footer>
  );
};
