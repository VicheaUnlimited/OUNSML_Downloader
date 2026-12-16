import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X, RefreshCw, Download, CheckCircle2, Info, Rocket, FolderOpen } from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import { APP_VERSION } from "../utils/version";
import { formatBytes, formatSpeed } from "../utils/format";

const DEFAULT_UPDATE_MANIFEST_URL =
  "https://api.github.com/repos/VicheaUnlimited/OUNSML_Downloader/releases/latest";

export const UpdateDialog: React.FC = () => {
  const {
    showUpdateDialog,
    setShowUpdateDialog,
    autoStartUpdate,
    clearAutoStartUpdate,
    settings,
    saveSettings,
    updateCheckResult,
    checkingUpdates,
    checkForUpdates,
    addDownload,
    openFolder,
    tasks,
    snapshots,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const [manifestUrl, setManifestUrl] = useState(DEFAULT_UPDATE_MANIFEST_URL);
  const [updateTaskId, setUpdateTaskId] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const autoLaunchedTaskRef = useRef<string | null>(null);

  useEffect(() => {
    if (showUpdateDialog) {
      const effectiveUrl =
        settings?.update_manifest_url?.trim() || DEFAULT_UPDATE_MANIFEST_URL;
      setManifestUrl(effectiveUrl);
      setInstallError(null);
      const nowSec = Math.floor(Date.now() / 1000);
      const recentlyChecked =
        updateCheckResult && nowSec - updateCheckResult.checked_at < 30;
      if (!recentlyChecked) {
        void checkForUpdates(effectiveUrl);
      }
    } else {
      setInstalling(false);
      setInstallError(null);
    }
  }, [showUpdateDialog, settings?.update_manifest_url, checkForUpdates]);

  const updateTask = updateTaskId
    ? tasks.find((t) => t.id === updateTaskId) ?? null
    : null;
  const updateSnap = updateTaskId ? snapshots[updateTaskId] : undefined;

  const triggerInstallAndRestart = async (taskId: string) => {
    setInstalling(true);
    setInstallError(null);
    try {
      await invoke("install_update_installer", { id: taskId });
    } catch (e) {
      setInstalling(false);
      setInstallError(String(e));
    }
  };

  useEffect(() => {
    if (
      showUpdateDialog &&
      updateTask &&
      updateTask.status === "completed" &&
      autoLaunchedTaskRef.current !== updateTask.id
    ) {
      autoLaunchedTaskRef.current = updateTask.id;
      void triggerInstallAndRestart(updateTask.id);
    }
  }, [showUpdateDialog, updateTask]);

  useEffect(() => {
    if (
      showUpdateDialog &&
      autoStartUpdate &&
      updateCheckResult?.update_available &&
      updateCheckResult.download_url &&
      !updateTaskId
    ) {
      clearAutoStartUpdate();
      void handleDownloadUpdate();
    }
  }, [showUpdateDialog, autoStartUpdate, updateCheckResult, updateTaskId, clearAutoStartUpdate]);

  if (!showUpdateDialog) return null;

  const handleCheck = async () => {
    const targetUrl = manifestUrl.trim() || DEFAULT_UPDATE_MANIFEST_URL;
    setManifestUrl(targetUrl);
    setInstallError(null);
    if (settings && targetUrl !== settings.update_manifest_url) {
      await saveSettings({
        ...settings,
        update_manifest_url: targetUrl,
      });
    }
    await checkForUpdates(targetUrl);
  };

  const handleDownloadUpdate = async () => {
    if (!updateCheckResult?.download_url) return;
    setInstallError(null);
    setInstalling(false);
    autoLaunchedTaskRef.current = null;
    try {
      const task = await addDownload({
        url: updateCheckResult.download_url,
        filename: null,
        dest_dir: null,
        category: "Programs",
        headers: null,
        incognito: false,
        max_connections: settings?.default_connections ?? 16,
        speed_limit_bps: null,
        expected_checksum_algo: null,
        expected_checksum_hex: null,
        queue_id: "default",
        start_immediately: true,
        on_complete_open_file: false,
      });
      setUpdateTaskId(task.id);
    } catch (e) {
      setInstallError(String(e));
    }
  };

  const downloadedBytes = updateSnap?.downloaded_bytes ?? updateTask?.downloaded_bytes ?? 0;
  const totalBytes = updateSnap?.total_size ?? updateTask?.total_size ?? null;
  const speedBps = updateSnap?.speed_bps ?? 0;
  const pct =
    updateTask?.status === "completed"
      ? 100
      : totalBytes && totalBytes > 0
        ? Math.min(100, (downloadedBytes / totalBytes) * 100)
        : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-lg overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 bg-sky-700 px-4 py-2.5 text-white dark:border-slate-700">
          <div className="flex items-center gap-2">
            <RefreshCw className={`h-4 w-4 ${checkingUpdates ? "animate-spin" : ""}`} />
            <h2 className="text-sm font-semibold">{tr.update.title}</h2>
          </div>
          <button
            type="button"
            onClick={() => setShowUpdateDialog(false)}
            className="rounded p-1 hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-4 text-xs">
          <div className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800">
            <span className="text-slate-600 dark:text-slate-300">
              {tr.update.currentVersion}
            </span>
            <span className="font-bold text-sky-700 dark:text-sky-400">
              v{updateCheckResult?.current_version || APP_VERSION}
            </span>
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.update.manifestUrl}
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                placeholder={DEFAULT_UPDATE_MANIFEST_URL}
                value={manifestUrl}
                onChange={(e) => setManifestUrl(e.target.value)}
                className="flex-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs focus:border-sky-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800"
              />
              <button
                type="button"
                disabled={checkingUpdates}
                onClick={() => void handleCheck()}
                className="flex items-center gap-1.5 rounded bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdates ? "animate-spin" : ""}`} />
                {checkingUpdates ? tr.update.checking : tr.update.checkNow}
              </button>
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              {tr.update.manifestHint}
            </p>
          </div>

          {updateCheckResult && (
            <div
              className={`rounded border p-3 ${
                updateCheckResult.update_available
                  ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200"
                  : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                {updateCheckResult.update_available ? (
                  <Download className="h-4 w-4 text-emerald-600" />
                ) : updateCheckResult.latest_version ? (
                  <CheckCircle2 className="h-4 w-4 text-sky-600" />
                ) : (
                  <Info className="h-4 w-4 text-amber-500" />
                )}
                <span>
                  {updateCheckResult.update_available
                    ? `${tr.update.available}: v${updateCheckResult.latest_version}`
                    : updateCheckResult.message}
                </span>
              </div>

              {updateCheckResult.release_notes && (
                <div className="mt-2 max-h-28 overflow-y-auto border-t border-current/15 pt-2 text-[11px] whitespace-pre-wrap">
                  <strong>{tr.update.releaseNotes}:</strong>
                  <div className="mt-0.5">{updateCheckResult.release_notes}</div>
                </div>
              )}
            </div>
          )}

          {updateTask && (
            <div className="space-y-2 rounded border border-sky-200 bg-sky-50 p-3 dark:border-sky-800 dark:bg-sky-950/40">
              <div className="flex items-center justify-between font-semibold text-sky-900 dark:text-sky-200">
                <span className="truncate">{updateTask.filename}</span>
                <span>
                  {updateTask.status === "completed"
                    ? installing
                      ? "Launching installer..."
                      : "Ready to install"
                    : updateTask.status === "error"
                      ? "Download failed"
                      : `${pct.toFixed(0)}%`}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className={`h-full transition-all ${
                    updateTask.status === "error" ? "bg-rose-500" : "bg-emerald-500"
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                <span>
                  {formatBytes(downloadedBytes)}
                  {totalBytes ? ` / ${formatBytes(totalBytes)}` : ""}
                </span>
                <span>{speedBps > 0 ? formatSpeed(speedBps) : updateTask.status}</span>
              </div>
            </div>
          )}

          {installError && (
            <div className="rounded border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
              {installError}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          {updateTask?.status === "completed" ? (
            <>
              <button
                type="button"
                onClick={() => void openFolder(updateTask.id)}
                className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Open Folder
              </button>
              <button
                type="button"
                disabled={installing}
                onClick={() => void triggerInstallAndRestart(updateTask.id)}
                className="flex items-center gap-1.5 rounded bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Rocket className="h-3.5 w-3.5" />
                {installing ? "Launching Installer..." : "Install & Restart Now"}
              </button>
            </>
          ) : (
            updateCheckResult?.update_available &&
            updateCheckResult.download_url && (
              <button
                type="button"
                disabled={Boolean(
                  updateTask &&
                    (updateTask.status === "downloading" ||
                      updateTask.status === "probing" ||
                      updateTask.status === "merging")
                )}
                onClick={() => void handleDownloadUpdate()}
                className="flex items-center gap-1.5 rounded bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                {tr.update.downloadUpdate}
              </button>
            )
          )}
          <button
            type="button"
            onClick={() => setShowUpdateDialog(false)}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {tr.common.close}
          </button>
        </div>
      </div>
    </div>
  );
};
