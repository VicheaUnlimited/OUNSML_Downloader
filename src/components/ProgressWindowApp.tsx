import React, { useEffect, useState } from "react";
import { useDownloadStore } from "../store/useDownloadStore";
import { DownloadDetailDialog } from "./DownloadDetailDialog";
import { RefreshUrlDialog } from "./RefreshUrlDialog";
import { closeCurrentTauriWindow, setCurrentTauriWindowTitle } from "../utils/tauriWindow";

export const ProgressWindowApp: React.FC = () => {
  const initializeStandaloneProgress = useDownloadStore(
    (s) => s.initializeStandaloneProgress
  );
  const detailDownloadId = useDownloadStore((s) => s.detailDownloadId);
  const task = useDownloadStore((s) => s.tasks[0]);
  const snap = useDownloadStore((s) =>
    detailDownloadId ? s.snapshots[detailDownloadId] : undefined
  );
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("id");
    if (!id) {
      void closeCurrentTauriWindow();
      return;
    }

    let cleanup: (() => void) | undefined;
    let active = true;

    void initializeStandaloneProgress(id).then((unsub) => {
      if (!active) {
        unsub();
        return;
      }
      cleanup = unsub;
      setReady(true);
    });

    return () => {
      active = false;
      cleanup?.();
    };
  }, [initializeStandaloneProgress]);

  useEffect(() => {
    if (!task) return;
    const total = snap?.total_size ?? task.total_size ?? null;
    const done = snap?.downloaded_bytes ?? task.downloaded_bytes;
    const pct =
      (snap?.status ?? task.status) === "completed"
        ? 100
        : total && total > 0
          ? Math.min(100, (done / total) * 100)
          : null;
    const prefix = pct != null ? `${pct.toFixed(0)}% ` : "";
    void setCurrentTauriWindowTitle(`${prefix}${task.filename}`);
  }, [task?.filename, task?.status, task?.downloaded_bytes, task?.total_size, snap?.downloaded_bytes, snap?.total_size, snap?.status]);

  if (!ready || !task) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-white text-xs text-slate-500 dark:bg-slate-900 dark:text-slate-400">
        Loading download status...
      </div>
    );
  }

  return (
    <>
      <DownloadDetailDialog
        standalone
        onStandaloneClose={() => {
          void closeCurrentTauriWindow();
        }}
      />
      <RefreshUrlDialog />
    </>
  );
};
