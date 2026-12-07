import React, { useEffect, useRef, useState } from "react";
import {
  Plus,
  Play,
  Square,
  OctagonX,
  Trash2,
  CheckCheck,
  CalendarClock,
  Settings,
  Search,
  Layers,
  Globe,
  RefreshCw,
  ArrowDownToLine,
  RotateCcw,
  Gauge,
} from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import { isActiveStatus } from "../utils/format";

export const Toolbar: React.FC = () => {
  const {
    tasks,
    snapshots,
    selectedIds,
    searchQuery,
    focusSearchNonce,
    settings,
    setSearchQuery,
    setShowAddUrl,
    setShowBatchDialog,
    setShowGrabberDialog,
    setShowScheduler,
    setShowOptions,
    setShowUpdateDialog,
    toggleDropTarget,
    toggleSpeedLimiter,
    startDownloads,
    pauseDownloads,
    stopAll,
    deleteDownloads,
    deleteCompletedDownloads,
    redownloadTask,
  } = useDownloadStore();

  const t = getTranslations(settings?.language);
  const compactToolbar = settings?.toolbar_style === "compact";
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteDiskFiles, setDeleteDiskFiles] = useState(false);

  useEffect(() => {
    if (focusSearchNonce > 0) {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }
  }, [focusSearchNonce]);

  const selectedTasks = tasks.filter((tk) => selectedIds.includes(tk.id));
  const firstSelected = selectedTasks[0];
  const canResume = selectedTasks.some((tk) => {
    const status = snapshots[tk.id]?.status ?? tk.status;
    return status === "paused" || status === "queued" || status === "error";
  });
  const canStop = selectedTasks.some((tk) =>
    isActiveStatus(snapshots[tk.id]?.status ?? tk.status)
  );
  const hasAnyActive = tasks.some((tk) =>
    isActiveStatus(snapshots[tk.id]?.status ?? tk.status)
  );
  const hasCompleted = tasks.some((tk) => tk.status === "completed");
  const canDelete = selectedIds.length > 0;
  const limiterEnabled = Boolean(settings?.speed_limiter_enabled);

  const isClassic = (settings?.theme ?? "classic") === "classic";

  return (
    <header
      className={`relative flex items-center justify-between gap-2 border-b px-3 py-1.5 shadow-xs ${
        isClassic
          ? "border-sky-200/80 bg-gradient-to-b from-sky-50 via-slate-50 to-slate-200/90 dark:border-slate-700 dark:bg-slate-800"
          : "border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-800"
      }`}
    >
      <div className="flex flex-wrap items-center gap-0.5">
        <ToolbarButton
          compact={compactToolbar}
          icon={<Plus className="h-4 w-4 text-emerald-600" />}
          label={t.toolbar.addUrl}
          title="Add new download (Ctrl+N)"
          onClick={() => setShowAddUrl(true)}
        />
        <ToolbarButton
          compact={compactToolbar}
          icon={<Layers className="h-4 w-4 text-teal-600" />}
          label={t.toolbar.batch}
          title="Add batch wildcard downloads (Ctrl+B)"
          onClick={() => setShowBatchDialog(true)}
        />
        <ToolbarButton
          compact={compactToolbar}
          icon={<Globe className="h-4 w-4 text-blue-600" />}
          label={t.toolbar.grabber}
          title="Scan webpage with Site Grabber (Ctrl+G)"
          onClick={() => setShowGrabberDialog(true)}
        />
        <div className="mx-1 h-7 w-px bg-slate-300 dark:bg-slate-600" />
        <ToolbarButton
          compact={compactToolbar}
          icon={<Play className="h-4 w-4 text-sky-600" />}
          label={t.toolbar.resume}
          disabled={!canResume}
          onClick={() =>
            void startDownloads(
              selectedTasks
                .filter((tk) => {
                  const s = snapshots[tk.id]?.status ?? tk.status;
                  return s !== "completed" && !isActiveStatus(s);
                })
                .map((tk) => tk.id)
            )
          }
        />
        <ToolbarButton
          compact={compactToolbar}
          icon={<Square className="h-4 w-4 text-amber-600" />}
          label={t.toolbar.stop}
          disabled={!canStop}
          onClick={() =>
            void pauseDownloads(
              selectedTasks
                .filter((tk) => isActiveStatus(snapshots[tk.id]?.status ?? tk.status))
                .map((tk) => tk.id)
            )
          }
        />
        <ToolbarButton
          compact={compactToolbar}
          icon={<OctagonX className="h-4 w-4 text-rose-600" />}
          label={t.toolbar.stopAll}
          disabled={!hasAnyActive}
          onClick={() => void stopAll()}
        />
        <ToolbarButton
          compact={compactToolbar}
          icon={<RotateCcw className="h-4 w-4 text-cyan-600" />}
          label={t.toolbar.redownload}
          disabled={!firstSelected}
          onClick={() => firstSelected && void redownloadTask(firstSelected.id)}
        />
        <ToolbarButton
          compact={compactToolbar}
          icon={<Trash2 className="h-4 w-4 text-slate-700 dark:text-slate-300" />}
          label={t.toolbar.delete}
          disabled={!canDelete}
          onClick={() => {
            setDeleteDiskFiles(false);
            setConfirmDeleteOpen(true);
          }}
        />
        <ToolbarButton
          compact={compactToolbar}
          icon={<CheckCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />}
          label={t.toolbar.deleteCompleted}
          title={t.menu.deleteCompleted}
          disabled={!hasCompleted}
          onClick={() => void deleteCompletedDownloads()}
        />
        <div className="mx-1 h-7 w-px bg-slate-300 dark:bg-slate-600" />
        <ToolbarButton
          compact={compactToolbar}
          icon={
            <Gauge
              className={`h-4 w-4 ${limiterEnabled ? "text-amber-600" : "text-slate-600 dark:text-slate-300"}`}
            />
          }
          label={limiterEnabled ? t.toolbar.speedLimiterOn : t.toolbar.speedLimiterOff}
          title={`${t.menu.speedLimit} (${Math.round((settings?.speed_limiter_bps ?? 512 * 1024) / 1024)} KB/s)`}
          onClick={() => void toggleSpeedLimiter(!limiterEnabled)}
        />
        <ToolbarButton
          compact={compactToolbar}
          icon={<CalendarClock className="h-4 w-4 text-indigo-600" />}
          label={t.toolbar.scheduler}
          onClick={() => setShowScheduler(true)}
        />
        <ToolbarButton
          compact={compactToolbar}
          icon={<Settings className="h-4 w-4 text-slate-700 dark:text-slate-300" />}
          label={t.toolbar.options}
          title="Options (Ctrl+P)"
          onClick={() => setShowOptions(true)}
        />
        <ToolbarButton
          compact={compactToolbar}
          icon={<ArrowDownToLine className="h-4 w-4 text-sky-600" />}
          label={t.toolbar.dropTarget}
          onClick={() => void toggleDropTarget(!(settings?.show_drop_target ?? false))}
        />
        <ToolbarButton
          compact={compactToolbar}
          icon={<RefreshCw className="h-4 w-4 text-emerald-600" />}
          label={t.toolbar.update}
          onClick={() => setShowUpdateDialog(true)}
        />
      </div>

      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
        <input
          ref={searchInputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t.toolbar.filterPlaceholder}
          title="Filter downloads (Ctrl+F)"
          className="h-7 w-48 rounded border border-slate-300 bg-white pl-8 pr-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
        />
      </div>

      {confirmDeleteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45">
          <div className="w-96 rounded-md border border-slate-300 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.toolbar.deleteTitle} ({selectedIds.length})
            </h3>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {t.toolbar.deleteHint}
            </p>
            <label className="mt-3 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={deleteDiskFiles}
                onChange={(e) => setDeleteDiskFiles(e.target.checked)}
                className="rounded border-slate-300"
              />
              {t.toolbar.deleteDiskFiles}
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                onClick={() => {
                  const ids = [...selectedIds];
                  setConfirmDeleteOpen(false);
                  void deleteDownloads(ids, deleteDiskFiles);
                }}
                className="rounded bg-rose-600 px-3 py-1 text-xs font-medium text-white hover:bg-rose-700"
              >
                {t.toolbar.delete}
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};

const ToolbarButton: React.FC<{
  icon: React.ReactNode;
  label: string;
  compact?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}> = ({
  icon,
  label,
  compact,
  disabled,
  title,
  onClick,
}) => (
  <button
    type="button"
    disabled={disabled}
    title={title ?? label}
    onClick={onClick}
    className={`flex items-center justify-center rounded font-medium text-slate-800 transition hover:bg-white/80 hover:shadow-xs active:bg-slate-200 disabled:pointer-events-none disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-700 ${
      compact
        ? "flex-row gap-1 px-2 py-1 text-[11px]"
        : "min-w-[54px] flex-col gap-0.5 px-1.5 py-1 text-[11px]"
    }`}
  >
    {icon}
    <span className={compact ? "truncate max-w-[90px]" : "max-w-[74px] truncate"}>{label}</span>
  </button>
);
