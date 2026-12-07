import React, { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  X,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
  RotateCcw,
  List,
} from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import type { DownloadStatus, SegmentProgress } from "../types/download";
import {
  formatBytes,
  formatEta,
  formatSpeed,
  isActiveStatus,
} from "../utils/format";
import { setCurrentTauriWindowSize } from "../utils/tauriWindow";

type DetailTab = "status" | "limiter" | "completion";

interface DownloadDetailDialogProps {
  standalone?: boolean;
  onStandaloneClose?: () => void;
}

function classicStatusText(
  status: DownloadStatus,
  tr: ReturnType<typeof getTranslations>,
  mergePct?: number | null
): string {
  switch (status) {
    case "probing":
      return tr.detail.connecting;
    case "downloading":
      return tr.detail.receivingData;
    case "merging":
      return mergePct != null ? `Merging (${mergePct.toFixed(0)}%)...` : "Merging chunks...";
    case "verifying":
      return "Verifying checksum...";
    case "completed":
      return tr.detail.completedLabel;
    case "paused":
      return tr.detail.pausedLabel;
    case "error":
      return tr.detail.failedLabel;
    case "queued":
      return "Queued";
    case "cancelled":
      return "Cancelled";
  }
}

function connectionInfoText(
  seg: SegmentProgress,
  tr: ReturnType<typeof getTranslations>
): string {
  switch (seg.status) {
    case "completed":
      return tr.detail.completedLabel;
    case "active":
      if (seg.downloaded_bytes === 0) return tr.detail.sendGet;
      return seg.speed_bps > 0
        ? `${tr.detail.receivingData} (${formatSpeed(seg.speed_bps)})`
        : tr.detail.receivingData;
    case "paused":
      return tr.detail.pausedLabel;
    case "failed":
      return seg.retry_count > 0
        ? `${tr.detail.failedLabel} (Retry ${seg.retry_count})`
        : tr.detail.failedLabel;
    case "pending":
    default:
      return tr.detail.connecting;
  }
}

export const DownloadDetailDialog: React.FC<DownloadDetailDialogProps> = ({
  standalone = false,
  onStandaloneClose,
}) => {
  const {
    tasks,
    snapshots,
    detailsCache,
    detailDownloadId,
    settings,
    openDetail,
    fetchDetail,
    startDownloads,
    pauseDownloads,
    openFolder,
    setDownloadSpeedLimit,
    setRefreshTargetId,
    redownloadTask,
    updateCompletionOptions,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const task = tasks.find((t) => t.id === detailDownloadId);
  const snap = detailDownloadId ? snapshots[detailDownloadId] : undefined;
  const cachedDetail = detailDownloadId ? detailsCache[detailDownloadId] : undefined;

  const [activeTab, setActiveTab] = useState<DetailTab>("status");
  const [showChunkDetails, setShowChunkDetails] = useState(true);
  const [limitKbInput, setLimitKbInput] = useState<string>("");

  useEffect(() => {
    if (detailDownloadId) {
      void fetchDetail(detailDownloadId);
    }
  }, [detailDownloadId, fetchDetail]);

  useEffect(() => {
    if (task) {
      setLimitKbInput(
        task.speed_limit_bps ? Math.round(task.speed_limit_bps / 1024).toString() : ""
      );
    }
  }, [task?.id, task?.speed_limit_bps]);

  const segments = useMemo<SegmentProgress[]>(() => {
    if (snap?.segments && snap.segments.length > 0) {
      return [...snap.segments].sort((a, b) => a.start_byte - b.start_byte);
    }
    if (cachedDetail?.segments) {
      return [...cachedDetail.segments]
        .sort((a, b) => a.start_byte - b.start_byte)
        .map((s) => ({
          id: s.id,
          segment_index: s.segment_index,
          start_byte: s.start_byte,
          end_byte: s.end_byte,
          downloaded_bytes: s.downloaded_bytes,
          speed_bps: 0,
          status: s.status,
          retry_count: 0,
        }));
    }
    return [];
  }, [snap, cachedDetail]);

  if (!detailDownloadId || !task) return null;

  const currentStatus = snap?.status ?? task.status;
  const totalSize = snap?.total_size ?? task.total_size ?? null;
  const downloadedBytes = snap?.downloaded_bytes ?? task.downloaded_bytes;
  const overallPct =
    currentStatus === "completed"
      ? 100
      : totalSize && totalSize > 0
        ? Math.min(100, (downloadedBytes / totalSize) * 100)
        : 0;
  const isActive = isActiveStatus(currentStatus);

  const handleToggleDetails = () => {
    const next = !showChunkDetails;
    setShowChunkDetails(next);
    if (standalone) {
      void setCurrentTauriWindowSize(530, next ? 465 : 275);
    }
  };

  const handleClose = () => {
    if (standalone) {
      onStandaloneClose?.();
    } else {
      openDetail(null);
    }
  };

  const panel = (
    <div
      className={
        standalone
          ? "flex h-screen w-screen flex-col overflow-hidden bg-slate-100 text-slate-900 dark:bg-slate-900 dark:text-slate-100 select-none"
          : "flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-slate-300 bg-slate-100 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      }
    >
      {!standalone && (
        <div className="flex items-center justify-between border-b border-slate-300 bg-slate-200/80 px-3.5 py-2 dark:border-slate-700 dark:bg-slate-800">
          <h2 className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
            {overallPct.toFixed(0)}% {task.filename}
          </h2>
          <button
            type="button"
            onClick={handleClose}
            className="rounded p-0.5 text-slate-500 hover:bg-slate-300/70 dark:hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* IDM Progress Window Tabs */}
      <div className="flex border-b border-slate-300 bg-slate-100 px-2.5 pt-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-800">
        {(
          [
            { id: "status", label: tr.detail.tabStatus },
            { id: "limiter", label: tr.detail.tabSpeedLimiter },
            { id: "completion", label: tr.detail.tabCompletion },
          ] as { id: DetailTab; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`-mb-px border px-3 py-1 font-medium transition ${
              activeTab === tab.id
                ? "rounded-t border-slate-300 border-b-white bg-white text-slate-900 dark:border-slate-700 dark:border-b-slate-900 dark:bg-slate-900 dark:text-slate-100"
                : "border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3 text-xs">
        {activeTab === "status" && (
          <>
            {/* Classic IDM White Info Box */}
            <div className="border border-slate-300 bg-white px-3 py-2 text-[11px] dark:border-slate-700 dark:bg-slate-950/60">
              <div
                className="mb-1.5 truncate text-slate-800 dark:text-slate-200"
                title={task.url}
              >
                {task.url}
              </div>
              <div className="grid grid-cols-[125px_1fr] gap-y-0.5 leading-snug">
                <span className="text-slate-600 dark:text-slate-400">
                  {tr.detail.status}
                </span>
                <span
                  className={`font-medium ${
                    currentStatus === "error"
                      ? "text-rose-600 dark:text-rose-400"
                      : currentStatus === "completed"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : currentStatus === "paused"
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-blue-700 dark:text-sky-400"
                  }`}
                >
                  {classicStatusText(currentStatus, tr, snap?.merge_progress_pct)}
                </span>

                <span className="text-slate-600 dark:text-slate-400">
                  {tr.detail.fileSizeLabel}
                </span>
                <span className="text-slate-800 tabular-nums dark:text-slate-100">
                  {totalSize != null ? formatBytes(totalSize) : tr.confirm.unknownSize}
                </span>

                <span className="text-slate-600 dark:text-slate-400">
                  {tr.detail.downloadedLabel}
                </span>
                <span className="text-slate-800 tabular-nums dark:text-slate-100">
                  {formatBytes(downloadedBytes)} ({overallPct.toFixed(2)} %)
                </span>

                <span className="text-slate-600 dark:text-slate-400">
                  {tr.detail.transferRate}
                </span>
                <span className="text-slate-800 tabular-nums dark:text-slate-100">
                  {formatSpeed(snap?.speed_bps)}
                </span>

                <span className="text-slate-600 dark:text-slate-400">
                  {tr.detail.timeLeft}
                </span>
                <span className="text-slate-800 tabular-nums dark:text-slate-100">
                  {formatEta(snap?.eta_seconds)}
                </span>

                <span className="text-slate-600 dark:text-slate-400">
                  {tr.detail.resumeCapability}
                </span>
                <span
                  className={
                    task.supports_ranges
                      ? "text-slate-800 dark:text-slate-100"
                      : "text-amber-600 dark:text-amber-400"
                  }
                >
                  {task.supports_ranges ? tr.common.yes : tr.common.no}
                </span>
              </div>
            </div>

            {(snap?.error_message || task.error_message) && (
              <div className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
                {snap?.error_message ?? task.error_message}
              </div>
            )}

            {/* Classic IDM Green Progress Bar */}
            <div className="h-4 w-full overflow-hidden border border-slate-400 bg-slate-200 shadow-inner dark:border-slate-600 dark:bg-slate-800">
              <div
                className="h-full bg-gradient-to-b from-emerald-400 via-emerald-500 to-green-600 transition-all duration-150"
                style={{ width: `${overallPct}%` }}
              />
            </div>

            {/* Classic Action Row: [<< Hide details] .... [Pause / Resume] [Cancel] */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleDetails}
                  className="min-w-[110px] rounded border border-slate-400 bg-gradient-to-b from-white to-slate-200 px-3 py-1 text-[11px] font-medium text-slate-800 shadow-2xs hover:from-slate-50 hover:to-slate-200 dark:border-slate-600 dark:from-slate-700 dark:to-slate-800 dark:text-slate-100"
                >
                  {showChunkDetails ? `<< ${tr.detail.hideDetails}` : `${tr.detail.showDetails} >>`}
                </button>
                <button
                  type="button"
                  title={tr.detail.openFolder}
                  onClick={() => void openFolder(task.id)}
                  className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
                {currentStatus !== "completed" && (
                  <button
                    type="button"
                    title={tr.detail.refreshAddress}
                    onClick={() => setRefreshTargetId(task.id)}
                    className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  title={tr.detail.redownloadBtn}
                  onClick={() => void redownloadTask(task.id)}
                  className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
                {standalone && (
                  <button
                    type="button"
                    title={tr.detail.mainList}
                    onClick={() => void invoke("show_main_window")}
                    className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {currentStatus !== "completed" &&
                  (isActive ? (
                    <button
                      type="button"
                      onClick={() => void pauseDownloads([task.id])}
                      className="min-w-[82px] rounded border border-slate-400 bg-gradient-to-b from-white to-slate-200 px-3 py-1 text-[11px] font-medium text-slate-800 shadow-2xs hover:from-slate-50 dark:border-slate-600 dark:from-slate-700 dark:to-slate-800 dark:text-slate-100"
                    >
                      {tr.detail.pause}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void startDownloads([task.id])}
                      className="min-w-[82px] rounded border border-sky-600 bg-sky-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-sky-700"
                    >
                      {tr.detail.resume}
                    </button>
                  ))}
                <button
                  type="button"
                  onClick={handleClose}
                  className="min-w-[82px] rounded border border-slate-400 bg-gradient-to-b from-white to-slate-200 px-3 py-1 text-[11px] font-medium text-slate-800 shadow-2xs hover:from-slate-50 dark:border-slate-600 dark:from-slate-700 dark:to-slate-800 dark:text-slate-100"
                >
                  {tr.common.cancel}
                </button>
              </div>
            </div>

            {showChunkDetails && (
              <div className="space-y-1.5 pt-1">
                <div className="text-center text-[11px] font-medium text-slate-700 dark:text-slate-200">
                  {tr.detail.connSectionTitle}
                </div>

                {/* Classic Segmented Byte Bar with red connection dividers & blue vertical gradient fill */}
                <div className="flex h-4 w-full overflow-hidden border border-slate-400 bg-gradient-to-b from-slate-200 via-white to-slate-100 dark:border-slate-600 dark:from-slate-800 dark:via-slate-900 dark:to-slate-800">
                  {totalSize && totalSize > 0 && segments.length > 0 ? (
                    segments.map((seg) => {
                      const segTotal =
                        seg.end_byte != null
                          ? seg.end_byte - seg.start_byte + 1
                          : totalSize;
                      const widthPct = (segTotal / totalSize) * 100;
                      const fillPct =
                        seg.status === "completed"
                          ? 100
                          : segTotal > 0
                            ? Math.min(100, (seg.downloaded_bytes / segTotal) * 100)
                            : 0;
                      return (
                        <div
                          key={seg.id}
                          style={{ width: `${widthPct}%` }}
                          title={`#${seg.segment_index + 1}: ${formatBytes(seg.start_byte)} - ${formatBytes(seg.end_byte)} (${fillPct.toFixed(1)}%)`}
                          className="relative h-full border-r border-red-500 last:border-r-0"
                        >
                          <div
                            className="h-full bg-gradient-to-b from-blue-800 via-sky-500 to-blue-800 transition-all duration-150"
                            style={{ width: `${fillPct}%` }}
                          />
                        </div>
                      );
                    })
                  ) : (
                    <div
                      className="h-full bg-gradient-to-b from-blue-800 via-sky-500 to-blue-800 transition-all duration-150"
                      style={{ width: `${overallPct}%` }}
                    />
                  )}
                </div>

                {/* Classic IDM N. | Downloaded | Info Connections Table */}
                <div className="max-h-36 overflow-y-auto border border-slate-400 bg-white dark:border-slate-600 dark:bg-slate-950">
                  {segments.length === 0 && !isActive ? (
                    <div className="py-4 text-center text-[11px] text-slate-400">
                      {tr.detail.waitingProbe}
                    </div>
                  ) : (
                    <table className="w-full border-collapse text-left text-[11px]">
                      <thead className="sticky top-0 border-b border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        <tr>
                          <th className="w-10 border-r border-slate-300 px-2 py-0.5 font-normal dark:border-slate-700">
                            {tr.detail.colNum}
                          </th>
                          <th className="w-28 border-r border-slate-300 px-2 py-0.5 font-normal dark:border-slate-700">
                            {tr.detail.colDownloaded}
                          </th>
                          <th className="px-2 py-0.5 font-normal">{tr.detail.colInfo}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {segments.length === 0 ? (
                          <tr className="hover:bg-sky-50 dark:hover:bg-slate-800/60">
                            <td className="px-2 py-0.5 tabular-nums text-slate-700 dark:text-slate-300">
                              1
                            </td>
                            <td className="px-2 py-0.5 tabular-nums text-slate-800 dark:text-slate-100">
                              {formatBytes(downloadedBytes)}
                            </td>
                            <td className="truncate px-2 py-0.5 text-slate-800 dark:text-slate-200">
                              {classicStatusText(currentStatus, tr, snap?.merge_progress_pct)}
                            </td>
                          </tr>
                        ) : (
                          segments.map((seg) => (
                            <tr
                              key={seg.id}
                              className="hover:bg-sky-50 dark:hover:bg-slate-800/60"
                            >
                              <td className="px-2 py-0.5 tabular-nums text-slate-700 dark:text-slate-300">
                                {seg.segment_index + 1}
                              </td>
                              <td className="px-2 py-0.5 tabular-nums text-slate-800 dark:text-slate-100">
                                {formatBytes(seg.downloaded_bytes)}
                              </td>
                              <td className="truncate px-2 py-0.5 text-slate-800 dark:text-slate-200">
                                {connectionInfoText(seg, tr)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {activeTab === "limiter" && (
          <div className="space-y-3 rounded border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
            <div className="font-medium text-slate-800 dark:text-slate-100">
              {tr.detail.perDownloadLimit}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                min={0}
                placeholder={tr.common.unlimited}
                value={limitKbInput}
                onChange={(e) => setLimitKbInput(e.target.value)}
                className="h-8 w-36 rounded border border-slate-300 bg-white px-2.5 text-xs focus:border-sky-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800"
              />
              <button
                type="button"
                onClick={() => {
                  const parsed = Number(limitKbInput);
                  const bps =
                    !limitKbInput.trim() || Number.isNaN(parsed) || parsed <= 0
                      ? null
                      : Math.round(parsed * 1024);
                  void setDownloadSpeedLimit(task.id, bps);
                }}
                className="rounded bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700"
              >
                {tr.common.apply}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLimitKbInput("");
                  void setDownloadSpeedLimit(task.id, null);
                }}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
              >
                {tr.common.unlimited}
              </button>
            </div>
          </div>
        )}

        {activeTab === "completion" && (
          <div className="space-y-3">
            <div className="space-y-2 rounded border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
              <div className="font-medium text-slate-700 dark:text-slate-200">
                {tr.detail.onCompletionTitle}
              </div>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={Boolean(task.on_complete_open_file)}
                  onChange={(e) =>
                    void updateCompletionOptions(
                      task.id,
                      e.target.checked,
                      Boolean(task.on_complete_open_folder),
                      task.description ?? null,
                      task.mirrors ?? null
                    )
                  }
                />
                {tr.detail.openFileComplete}
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={Boolean(task.on_complete_open_folder)}
                  onChange={(e) =>
                    void updateCompletionOptions(
                      task.id,
                      Boolean(task.on_complete_open_file),
                      e.target.checked,
                      task.description ?? null,
                      task.mirrors ?? null
                    )
                  }
                />
                {tr.detail.openFolderComplete}
              </label>
            </div>

            <div className="rounded border border-slate-200 p-3 dark:border-slate-700">
              <div className="mb-1 flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <span>
                  {tr.detail.integrity} ({(task.expected_checksum_algo ?? "sha256").toUpperCase()})
                </span>
              </div>
              <div className="truncate font-mono text-[11px] text-slate-600 dark:text-slate-400">
                {snap?.actual_checksum_hex ??
                  task.actual_checksum_hex ??
                  (task.expected_checksum_hex
                    ? `Expected: ${task.expected_checksum_hex}`
                    : tr.detail.computedOnComplete)}
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                <span>
                  {tr.detail.avStatusLabel}:{" "}
                  <strong>{task.av_status ?? tr.detail.notScanned}</strong>
                </span>
                {(task.mirrors?.length ?? 0) > 0 && (
                  <span>
                    {tr.detail.mirrorsInfo}: {task.mirrors?.length}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {activeTab !== "status" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void openFolder(task.id)}
              className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              {tr.detail.openFolder}
            </button>
            {standalone && (
              <button
                type="button"
                onClick={() => void invoke("show_main_window")}
                className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
              >
                <List className="h-3.5 w-3.5" />
                {tr.detail.mainList}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="min-w-[82px] rounded border border-slate-400 bg-gradient-to-b from-white to-slate-200 px-3 py-1 text-[11px] font-medium text-slate-800 dark:border-slate-600 dark:from-slate-700 dark:to-slate-800 dark:text-slate-100"
          >
            {tr.common.close}
          </button>
        </div>
      )}
    </div>
  );

  if (standalone) {
    return panel;
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-4">
      {panel}
    </div>
  );
};
