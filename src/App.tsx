import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { MenuBar } from "./components/MenuBar";
import { Toolbar } from "./components/Toolbar";
import { Sidebar } from "./components/Sidebar";
import { DownloadTable } from "./components/DownloadTable";
import { StatusBar } from "./components/StatusBar";
import { DownloadDetailDialog } from "./components/DownloadDetailDialog";
import { AddUrlDialog } from "./components/AddUrlDialog";
import { SchedulerDialog } from "./components/SchedulerDialog";
import { OptionsDialog } from "./components/OptionsDialog";
import { PropertiesDialog } from "./components/PropertiesDialog";
import { RefreshUrlDialog } from "./components/RefreshUrlDialog";
import { DownloadConfirmDialog } from "./components/DownloadConfirmDialog";
import { DownloadCompleteDialog } from "./components/DownloadCompleteDialog";
import { BatchDownloadDialog } from "./components/BatchDownloadDialog";
import { GrabberDialog } from "./components/GrabberDialog";
import { UpdateDialog } from "./components/UpdateDialog";
import { SiteLoginDialog } from "./components/SiteLoginDialog";
import { PowerCountdownDialog } from "./components/PowerCountdownDialog";
import { useDownloadStore } from "./store/useDownloadStore";
import { getTranslations } from "./i18n/translations";
import { APP_VERSION } from "./utils/version";
import { extractClipboardDownloadUrl } from "./utils/batch";

export function App() {
  const {
    initialize,
    settings,
    setShowAddUrl,
    setShowBatchDialog,
    setShowGrabberDialog,
    setShowOptions,
    setPendingConfirmRequest,
    showAboutDialog,
    setShowAboutDialog,
    setShowUpdateDialog,
    requestImmediateUpdate,
    updateCheckResult,
    checkForUpdates,
    triggerFocusSearch,
    errorBanner,
    clearError,
    queueCompleteAlert,
    dismissQueueAlert,
    executePostActionExit,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const lastClipRef = useRef<string>("");
  const promptedUpdateVerRef = useRef<string | null>(null);
  const lastAutoCheckAtRef = useRef<number>(0);
  const [dragOverWindow, setDragOverWindow] = useState(false);
  const [dismissedUpdateVer, setDismissedUpdateVer] = useState<string | null>(null);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void initialize().then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
  }, [initialize]);

  useEffect(() => {
    if (!settings) return;
    const runAutoUpdateCheck = () => {
      const now = Date.now();
      // Check once on startup, then at most once every 30 minutes when returning to the app.
      if (now - lastAutoCheckAtRef.current < 30 * 60 * 1000) return;
      lastAutoCheckAtRef.current = now;
      void checkForUpdates(settings.update_manifest_url?.trim() || null).then((res) => {
        if (
          res.update_available &&
          res.latest_version &&
          promptedUpdateVerRef.current !== res.latest_version
        ) {
          promptedUpdateVerRef.current = res.latest_version;
          setShowUpdateDialog(true);
        }
      });
    };

    const timer = window.setTimeout(runAutoUpdateCheck, 1500);
    window.addEventListener("focus", runAutoUpdateCheck);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", runAutoUpdateCheck);
    };
  }, [settings, checkForUpdates, setShowUpdateDialog]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setShowAddUrl(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setShowBatchDialog(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") {
        e.preventDefault();
        setShowGrabberDialog(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setShowOptions(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        triggerFocusSearch();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setShowAddUrl, setShowBatchDialog, setShowGrabberDialog, setShowOptions, triggerFocusSearch]);

  useEffect(() => {
    if (!settings?.clipboard_monitor) return;
    const onFocus = async () => {
      try {
        const text = await navigator.clipboard.readText();
        const url = extractClipboardDownloadUrl(text);
        if (url && url !== lastClipRef.current) {
          lastClipRef.current = url;
          const request = {
            url,
            filename: null,
            dest_dir: null,
            category: null,
            headers: null,
            incognito: false,
            max_connections: settings.default_connections,
            speed_limit_bps: null,
            expected_checksum_algo: null,
            expected_checksum_hex: null,
            queue_id: "default",
            start_immediately: true,
          };
          if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
            await invoke("open_confirm_window_for_request", { request });
          } else {
            setPendingConfirmRequest(request);
          }
        }
      } catch {
        // Ignore clipboard permission denials
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [settings?.clipboard_monitor, settings?.default_connections, setPendingConfirmRequest]);

  const handleWindowDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOverWindow(false);
    const raw =
      e.dataTransfer.getData("text/uri-list") ||
      e.dataTransfer.getData("text/plain") ||
      "";
    const firstUrl = raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(
        (s) =>
          s.startsWith("http://") ||
          s.startsWith("https://") ||
          s.startsWith("ftp://") ||
          s.toLowerCase().startsWith("magnet:") ||
          (s.toLowerCase().startsWith("file://") && s.toLowerCase().endsWith(".torrent"))
      );
    if (firstUrl) {
      setPendingConfirmRequest({
        url: firstUrl,
        filename: null,
        dest_dir: null,
        category: null,
        headers: null,
        incognito: false,
        max_connections: settings?.default_connections ?? 8,
        speed_limit_bps: null,
        expected_checksum_algo: null,
        expected_checksum_hex: null,
        queue_id: "default",
        start_immediately: true,
      });
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragOverWindow(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOverWindow(false);
      }}
      onDrop={handleWindowDrop}
      className="relative flex h-screen flex-col bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100"
    >
      <MenuBar />
      <Toolbar />

      {updateCheckResult?.update_available &&
        updateCheckResult.latest_version &&
        dismissedUpdateVer !== updateCheckResult.latest_version && (
          <div className="flex items-center justify-between border-b border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
            <span>
              {tr.update.available}:{" "}
              <strong>v{updateCheckResult.latest_version}</strong> (Current: v
              {updateCheckResult.current_version || APP_VERSION})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={requestImmediateUpdate}
                className="rounded bg-emerald-600 px-2.5 py-0.5 font-semibold text-white hover:bg-emerald-700"
              >
                {tr.update.downloadUpdate}
              </button>
              <button
                type="button"
                onClick={() =>
                  setDismissedUpdateVer(updateCheckResult.latest_version ?? null)
                }
                className="font-semibold underline hover:text-emerald-700"
              >
                {tr.common.dismiss}
              </button>
            </div>
          </div>
        )}

      {errorBanner && (
        <div className="flex items-center justify-between border-b border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={clearError}
            className="font-semibold underline hover:text-rose-900"
          >
            {tr.common.dismiss}
          </button>
        </div>
      )}

      {queueCompleteAlert && (
        <div className="flex items-center justify-between border-b border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
          <span>
            Queue <strong>{queueCompleteAlert.queueId}</strong> completed.
          </span>
          <div className="flex items-center gap-2">
            {queueCompleteAlert.postAction === "exit" && (
              <button
                type="button"
                onClick={() => void executePostActionExit()}
                className="rounded bg-emerald-700 px-2.5 py-0.5 font-medium text-white hover:bg-emerald-800"
              >
                {tr.menu.exit}
              </button>
            )}
            <button
              type="button"
              onClick={dismissQueueAlert}
              className="font-semibold underline"
            >
              {tr.common.dismiss}
            </button>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <DownloadTable />
      </div>

      <StatusBar />

      {dragOverWindow && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center border-4 border-dashed border-sky-500 bg-sky-900/20">
          <div className="rounded-lg bg-sky-700 px-6 py-3 text-sm font-bold text-white shadow-2xl">
            {tr.dropTarget.dropHint}
          </div>
        </div>
      )}

      <DownloadDetailDialog />
      <DownloadConfirmDialog />
      <DownloadCompleteDialog />
      <AddUrlDialog />
      <BatchDownloadDialog />
      <GrabberDialog />
      <SchedulerDialog />
      <OptionsDialog />
      <PropertiesDialog />
      <RefreshUrlDialog />
      <UpdateDialog />
      <SiteLoginDialog />
      <PowerCountdownDialog />

      {showAboutDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
          <div className="w-96 rounded-lg border border-slate-300 bg-white p-5 text-xs shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {tr.about.title}
            </h2>
            <p className="mt-1 text-slate-600 dark:text-slate-300">
              {tr.about.version}: <strong>v{APP_VERSION}</strong>
            </p>
            <p className="mt-2 text-slate-600 dark:text-slate-300">
              {tr.about.description}
            </p>
            <div className="mt-4 flex justify-between">
              <button
                type="button"
                onClick={() => {
                  setShowAboutDialog(false);
                  setShowUpdateDialog(true);
                }}
                className="rounded border border-sky-600 px-3 py-1.5 font-semibold text-sky-700 hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-slate-800"
              >
                {tr.menu.checkUpdates}
              </button>
              <button
                type="button"
                onClick={() => setShowAboutDialog(false)}
                className="rounded bg-sky-600 px-4 py-1.5 font-semibold text-white hover:bg-sky-700"
              >
                {tr.common.close}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
