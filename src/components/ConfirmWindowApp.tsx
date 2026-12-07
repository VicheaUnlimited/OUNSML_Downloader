import React, { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type {
  AddDownloadRequest,
  AppSettings,
  QueueConfig,
  VideoToolsStatus,
} from "../types/download";
import { applyThemeToDom, useDownloadStore } from "../store/useDownloadStore";
import { DownloadConfirmDialog } from "./DownloadConfirmDialog";
import { closeCurrentTauriWindow } from "../utils/tauriWindow";

export const ConfirmWindowApp: React.FC = () => {
  const [reqId, setReqId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const handleClose = useCallback(async () => {
    if (reqId) {
      await invoke("discard_pending_confirm", { reqId }).catch(() => {});
    }
    await closeCurrentTauriWindow();
  }, [reqId]);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("reqId");
    if (!id) {
      void closeCurrentTauriWindow();
      return;
    }
    setReqId(id);

    let cancelled = false;
    void Promise.all([
      invoke<AppSettings>("get_settings"),
      invoke<QueueConfig[]>("list_queues"),
      invoke<VideoToolsStatus>("get_video_tools_status"),
      invoke<AddDownloadRequest | null>("get_pending_confirm", { reqId: id }),
    ])
      .then(([settings, queues, videoToolsStatus, pending]) => {
        if (cancelled) return;
        if (!pending) {
          void closeCurrentTauriWindow();
          return;
        }
        applyThemeToDom(settings.theme);
        useDownloadStore.setState({
          settings,
          queues,
          videoToolsStatus,
          pendingConfirmRequest: pending,
        });
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) void closeCurrentTauriWindow();
      });

    return () => {
      cancelled = true;
    };
  }, []);

  if (!ready) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-white text-xs text-slate-500 dark:bg-slate-900 dark:text-slate-400">
        Loading download info...
      </div>
    );
  }

  return (
    <DownloadConfirmDialog
      standalone
      onStandaloneClose={() => {
        void handleClose();
      }}
    />
  );
};
