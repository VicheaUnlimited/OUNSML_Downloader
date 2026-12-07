import React, { useState } from "react";
import { CheckCircle2, FileCheck2, FolderOpen, X } from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import { formatBytes } from "../utils/format";

interface DownloadCompleteDialogProps {
  standalone?: boolean;
  onStandaloneClose?: () => void;
}

export const DownloadCompleteDialog: React.FC<DownloadCompleteDialogProps> = ({
  standalone = false,
  onStandaloneClose,
}) => {
  const {
    completedAlerts,
    dismissCompletedAlert,
    openFile,
    openFolder,
    settings,
    saveSettings,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const [dontShowAgain, setDontShowAgain] = useState(false);

  const current = completedAlerts[0];
  if (!current) return null;

  const handleClose = async () => {
    if (dontShowAgain && settings) {
      await saveSettings({ ...settings, show_complete_dialog: false });
    }
    setDontShowAgain(false);
    dismissCompletedAlert(current.id);
    onStandaloneClose?.();
  };

  const handleOpenFile = async () => {
    await openFile(current.id);
    await handleClose();
  };

  const handleOpenFolder = async () => {
    await openFolder(current.id);
    await handleClose();
  };

  const cardContent = (
    <div
      className={
        standalone
          ? "flex h-screen w-screen flex-col overflow-hidden bg-white dark:bg-slate-900 select-none"
          : "w-full max-w-md overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      }
    >
      <div className="flex items-center justify-between border-b border-slate-200 bg-emerald-600 px-4 py-2 text-white dark:border-slate-700">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <h2 className="text-xs font-semibold">{tr.complete.title}</h2>
        </div>
        {!standalone && (
          <button
            type="button"
            onClick={() => void handleClose()}
            className="rounded p-1 hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5 text-xs">
        <div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {tr.complete.fileName}
          </div>
          <div className="font-semibold text-slate-900 break-all dark:text-slate-100">
            {current.filename}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {tr.complete.downloadedSize}
            </div>
            <div className="font-medium text-slate-800 dark:text-slate-100">
              {formatBytes(current.total_size ?? current.downloaded_bytes)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {tr.complete.category}
            </div>
            <div className="font-medium text-slate-800 dark:text-slate-100">
              {current.category}
            </div>
          </div>
        </div>

        <div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {tr.complete.savedLocation}
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-700 break-all dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            {current.dest_dir}
          </div>
        </div>

        {current.actual_checksum_hex && (
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {tr.complete.verifiedChecksum} ({(current.expected_checksum_algo ?? "sha256").toUpperCase()})
            </div>
            <div className="truncate font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
              {current.actual_checksum_hex}
            </div>
          </div>
        )}

        {current.av_status && (
          <div className="text-[11px] text-slate-600 dark:text-slate-300">
            {tr.detail.avStatusLabel}: <strong>{current.av_status}</strong>
          </div>
        )}

        <label className="flex items-center gap-2 pt-0.5 text-slate-600 dark:text-slate-300">
          <input
            type="checkbox"
            checked={dontShowAgain}
            onChange={(e) => setDontShowAgain(e.target.checked)}
          />
          {tr.complete.dontShowAgain}
        </label>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-800">
        <button
          type="button"
          onClick={() => void handleOpenFile()}
          className="flex items-center gap-1.5 rounded bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
        >
          <FileCheck2 className="h-3.5 w-3.5" />
          {tr.complete.open}
        </button>
        <button
          type="button"
          onClick={() => void handleOpenFolder()}
          className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          {tr.complete.openFolder}
        </button>
        <button
          type="button"
          onClick={() => void handleClose()}
          className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
        >
          {tr.common.close}
        </button>
      </div>
    </div>
  );

  if (standalone) {
    return cardContent;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      {cardContent}
    </div>
  );
};
