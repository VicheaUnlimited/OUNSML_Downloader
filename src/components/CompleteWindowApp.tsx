import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AppSettings, DownloadDetail } from "../types/download";
import { applyThemeToDom, useDownloadStore } from "../store/useDownloadStore";
import { DownloadCompleteDialog } from "./DownloadCompleteDialog";
import { closeCurrentTauriWindow, setCurrentTauriWindowTitle } from "../utils/tauriWindow";

export const CompleteWindowApp: React.FC = () => {
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const downloadId = new URLSearchParams(window.location.search).get("id");
    if (!downloadId) {
      void closeCurrentTauriWindow();
      return;
    }

    let cancelled = false;
    void Promise.all([
      invoke<AppSettings>("get_settings"),
      invoke<DownloadDetail>("get_download_detail", { id: downloadId }),
    ])
      .then(([settings, detail]) => {
        if (cancelled) return;
        applyThemeToDom(settings.theme);
        useDownloadStore.setState({
          settings,
          completedAlerts: [detail.task],
        });
        void setCurrentTauriWindowTitle(`Download complete — ${detail.task.filename}`);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) void closeCurrentTauriWindow();
      });

    return () => {
      cancelled = true;
    };
  }, []);

  if (!loaded) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-white text-xs text-slate-500 dark:bg-slate-900 dark:text-slate-400">
        Loading...
      </div>
    );
  }

  return (
    <DownloadCompleteDialog
      standalone
      onStandaloneClose={() => {
        void closeCurrentTauriWindow();
      }}
    />
  );
};
