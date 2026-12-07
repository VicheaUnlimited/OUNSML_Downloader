import React, { useEffect, useState } from "react";
import { Power, X } from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";

export const PowerCountdownDialog: React.FC = () => {
  const {
    powerCountdown,
    dismissPowerCountdown,
    executePowerAction,
    settings,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const [secondsLeft, setSecondsLeft] = useState(30);

  useEffect(() => {
    if (!powerCountdown) return;
    setSecondsLeft(30);
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          void executePowerAction(powerCountdown.action);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [powerCountdown, executePowerAction]);

  if (!powerCountdown) return null;

  const isShutdown = powerCountdown.action === "shutdown";
  const isHibernate = powerCountdown.action === "hibernate";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
      <div className="w-full max-w-md overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div
          className={`flex items-center justify-between border-b border-slate-200 px-4 py-2.5 text-white dark:border-slate-700 ${isShutdown ? "bg-rose-600" : isHibernate ? "bg-amber-600" : "bg-indigo-600"
            }`}
        >
          <div className="flex items-center gap-2">
            <Power className="h-4 w-4" />
            <h2 className="text-sm font-semibold">{tr.power.title}</h2>
          </div>
          <button
            type="button"
            onClick={dismissPowerCountdown}
            className="rounded p-1 hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-4 text-xs">
          <p className="text-slate-700 dark:text-slate-200">
            {isShutdown
              ? tr.power.shutdownMsg
              : isHibernate
                ? tr.power.hibernateMsg
                : tr.power.sleepMsg}
          </p>
          <div className="rounded-md bg-slate-100 py-3 text-center text-2xl font-bold tabular-nums text-slate-900 dark:bg-slate-800 dark:text-slate-100">
            {secondsLeft}s
          </div>
          <p className="text-center text-[11px] text-slate-500 dark:text-slate-400">
            {tr.power.secondsLeft}
          </p>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            onClick={dismissPowerCountdown}
            className="rounded border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {tr.power.cancelCountdown}
          </button>
          <button
            type="button"
            onClick={() => void executePowerAction(powerCountdown.action)}
            className={`rounded px-3.5 py-1.5 text-xs font-semibold text-white ${isShutdown ? "bg-rose-600 hover:bg-rose-700" : "bg-indigo-600 hover:bg-indigo-700"
              }`}
          >
            {tr.power.executeNow}
          </button>
        </div>
      </div>
    </div>
  );
};
