import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { useDownloadStore, isTauriEnv } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import { isActiveStatus } from "../utils/format";
import { APP_VERSION } from "../utils/version";

type MenuName = "tasks" | "downloads" | "view" | "options" | "help" | null;

export const MenuBar: React.FC = () => {
  const {
    tasks,
    snapshots,
    selectedIds,
    settings,
    setShowAddUrl,
    setShowBatchDialog,
    setShowGrabberDialog,
    setShowScheduler,
    setShowOptions,
    setShowUpdateDialog,
    setShowAboutDialog,
    updateCheckResult,
    openDetail,
    setPropertiesTargetId,
    setRefreshTargetId,
    startDownloads,
    pauseDownloads,
    stopAll,
    deleteDownloads,
    deleteCompletedDownloads,
    setGlobalSpeedLimit,
    saveSettings,
    setLanguage,
    setTheme,
    toggleDropTarget,
    toggleSpeedLimiter,
    redownloadTask,
    exportEf2,
    importEf2,
    executePostActionExit,
  } = useDownloadStore();

  const [openMenu, setOpenMenu] = useState<MenuName>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const t = getTranslations(settings?.language);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const firstSelected = tasks.find((tk) => tk.id === selectedIds[0]);
  const firstStatus = firstSelected
    ? snapshots[firstSelected.id]?.status ?? firstSelected.status
    : null;

  const handleExportUrls = () => {
    const list =
      selectedIds.length > 0
        ? tasks.filter((tk) => selectedIds.includes(tk.id))
        : tasks;
    const content = list.map((tk) => tk.url).join("\n");
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "idm_clone_urls.txt";
    a.click();
    URL.revokeObjectURL(url);
    setOpenMenu(null);
  };

  const handleExportEf2 = async () => {
    const ids = selectedIds.length > 0 ? selectedIds : undefined;
    const content = await exportEf2(ids);
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "idm_clone_export.ef2";
    a.click();
    URL.revokeObjectURL(url);
    setOpenMenu(null);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const content = await file.text();
    await importEf2(content, "default", false);
    setOpenMenu(null);
  };

  const toggleClipboardMonitor = () => {
    if (!settings) return;
    void saveSettings({
      ...settings,
      clipboard_monitor: !settings.clipboard_monitor,
    });
    setOpenMenu(null);
  };

  const handleOpenTorrentFile = async () => {
    setOpenMenu(null);
    if (!isTauriEnv()) {
      setShowAddUrl(true);
      return;
    }
    try {
      const picked = await openFileDialog({
        directory: false,
        multiple: false,
        filters: [{ name: "BitTorrent File", extensions: ["torrent"] }],
      });
      if (typeof picked === "string") {
        await invoke("submit_torrent_file", { path: picked });
      }
    } catch {
      // Ignore canceled picker
    }
  };

  return (
    <div
      ref={barRef}
      className="relative z-30 flex items-center justify-between border-b border-slate-300 bg-slate-100 px-2 py-0.5 text-[12px] text-slate-800 select-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="flex items-center gap-0.5">
        <MenuTrigger
          label={t.menu.tasks}
          open={openMenu === "tasks"}
          onClick={() => setOpenMenu(openMenu === "tasks" ? null : "tasks")}
        >
          <MenuItem
            label={t.menu.addNew}
            shortcut="Ctrl+N"
            onClick={() => {
              setOpenMenu(null);
              setShowAddUrl(true);
            }}
          />
          <MenuItem
            label={t.menu.openTorrent}
            onClick={() => void handleOpenTorrentFile()}
          />
          <MenuItem
            label={t.menu.batch}
            shortcut="Ctrl+B"
            onClick={() => {
              setOpenMenu(null);
              setShowBatchDialog(true);
            }}
          />
          <MenuItem
            label={t.menu.grabber}
            shortcut="Ctrl+G"
            onClick={() => {
              setOpenMenu(null);
              setShowGrabberDialog(true);
            }}
          />
          <MenuItem
            label={t.menu.importEf2}
            onClick={() => importInputRef.current?.click()}
          />
          <MenuItem
            label={t.menu.exportEf2}
            onClick={() => void handleExportEf2()}
          />
          <MenuItem label={t.menu.exportUrls} onClick={handleExportUrls} />
          <input
            ref={importInputRef}
            type="file"
            accept=".ef2,.txt"
            onChange={(e) => void handleImportFile(e)}
            className="hidden"
          />
          <MenuDivider />
          <MenuItem
            label={t.menu.exit}
            onClick={() => {
              setOpenMenu(null);
              void executePostActionExit();
            }}
          />
        </MenuTrigger>

        <MenuTrigger
          label={t.menu.downloads}
          open={openMenu === "downloads"}
          onClick={() =>
            setOpenMenu(openMenu === "downloads" ? null : "downloads")
          }
        >
          <MenuItem
            label={t.menu.resume}
            disabled={selectedIds.length === 0}
            onClick={() => {
              void startDownloads(selectedIds);
              setOpenMenu(null);
            }}
          />
          <MenuItem
            label={t.menu.pause}
            disabled={!firstStatus || !isActiveStatus(firstStatus)}
            onClick={() => {
              void pauseDownloads(selectedIds);
              setOpenMenu(null);
            }}
          />
          <MenuItem
            label={t.menu.stopAll}
            onClick={() => {
              void stopAll();
              setOpenMenu(null);
            }}
          />
          <MenuDivider />
          <MenuItem
            label={t.menu.details}
            disabled={!firstSelected}
            onClick={() => {
              if (firstSelected) openDetail(firstSelected.id);
              setOpenMenu(null);
            }}
          />
          <MenuItem
            label={t.context.properties}
            disabled={!firstSelected}
            onClick={() => {
              if (firstSelected) setPropertiesTargetId(firstSelected.id);
              setOpenMenu(null);
            }}
          />
          <MenuItem
            label={t.menu.refreshUrl}
            disabled={!firstSelected || firstStatus === "completed"}
            onClick={() => {
              if (firstSelected) setRefreshTargetId(firstSelected.id);
              setOpenMenu(null);
            }}
          />
          <MenuItem
            label={t.menu.redownload}
            disabled={!firstSelected}
            onClick={() => {
              if (firstSelected) void redownloadTask(firstSelected.id);
              setOpenMenu(null);
            }}
          />
          <MenuDivider />
          <MenuItem
            label={t.menu.delete}
            disabled={selectedIds.length === 0}
            onClick={() => {
              void deleteDownloads(selectedIds, false);
              setOpenMenu(null);
            }}
          />
          <MenuItem
            label={t.menu.deleteCompleted}
            disabled={!tasks.some((tk) => tk.status === "completed")}
            onClick={() => {
              void deleteCompletedDownloads();
              setOpenMenu(null);
            }}
          />
        </MenuTrigger>

        <MenuTrigger
          label={t.menu.view}
          open={openMenu === "view"}
          onClick={() => setOpenMenu(openMenu === "view" ? null : "view")}
        >
          <MenuItem
            label={`${settings?.show_drop_target ? "✓ " : "   "}${t.menu.dropTarget}`}
            onClick={() => {
              void toggleDropTarget(!(settings?.show_drop_target ?? false));
              setOpenMenu(null);
            }}
          />
          <MenuItem
            label={`${settings?.toolbar_style === "compact" ? "✓ " : "   "}${t.toolbar.compactToolbar}`}
            onClick={() => {
              if (settings) {
                void saveSettings({
                  ...settings,
                  toolbar_style: settings.toolbar_style === "compact" ? "full" : "compact",
                });
              }
              setOpenMenu(null);
            }}
          />
          <MenuDivider />
          <div className="px-3 py-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {t.menu.speedLimit}
          </div>
          <MenuItem
            label={`${settings?.speed_limiter_enabled ? "✓ " : "   "}${t.toolbar.speedLimiterOn} (${Math.round((settings?.speed_limiter_bps ?? 512 * 1024) / 1024)} KB/s)`}
            onClick={() => {
              void toggleSpeedLimiter(!(settings?.speed_limiter_enabled ?? false));
              setOpenMenu(null);
            }}
          />
          <MenuItem
            label={`${!settings?.global_speed_limit_bps && !settings?.speed_limiter_enabled ? "✓ " : "   "}${t.menu.unlimited}`}
            onClick={() => {
              void toggleSpeedLimiter(false);
              void setGlobalSpeedLimit(null);
              setOpenMenu(null);
            }}
          />
          {[500, 1024, 5120, 10240].map((kb) => {
            const bps = kb * 1024;
            const active = settings?.global_speed_limit_bps === bps;
            const label = kb >= 1024 ? `${kb / 1024} MB/s` : `${kb} KB/s`;
            return (
              <MenuItem
                key={kb}
                label={`${active ? "✓ " : "   "}${label}`}
                onClick={() => {
                  void setGlobalSpeedLimit(bps);
                  setOpenMenu(null);
                }}
              />
            );
          })}
          <MenuDivider />
          <div className="px-3 py-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {t.menu.theme}
          </div>
          {(
            [
              ["classic", t.menu.themeClassic],
              ["light", t.menu.themeLight],
              ["dark", t.menu.themeDark],
            ] as const
          ).map(([key, label]) => (
            <MenuItem
              key={key}
              label={`${(settings?.theme ?? "classic") === key ? "✓ " : "   "}${label}`}
              onClick={() => {
                void setTheme(key);
                setOpenMenu(null);
              }}
            />
          ))}
          <MenuDivider />
          <div className="px-3 py-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {t.menu.language}
          </div>
          <MenuItem
            label={`${settings?.language !== "km" ? "✓ " : "   "}English`}
            onClick={() => {
              void setLanguage("en");
              setOpenMenu(null);
            }}
          />
          <MenuItem
            label={`${settings?.language === "km" ? "✓ " : "   "}ភាសាខ្មែរ (Khmer)`}
            onClick={() => {
              void setLanguage("km");
              setOpenMenu(null);
            }}
          />
        </MenuTrigger>

        <MenuTrigger
          label={t.menu.options}
          open={openMenu === "options"}
          onClick={() => setOpenMenu(openMenu === "options" ? null : "options")}
        >
          <MenuItem
            label={`${settings?.clipboard_monitor ? "✓ " : "   "}${t.menu.clipboardMonitor}`}
            onClick={toggleClipboardMonitor}
          />
          <MenuDivider />
          <MenuItem
            label={t.menu.scheduler}
            onClick={() => {
              setOpenMenu(null);
              setShowScheduler(true);
            }}
          />
          <MenuItem
            label={t.menu.configuration}
            shortcut="Ctrl+P"
            onClick={() => {
              setOpenMenu(null);
              setShowOptions(true);
            }}
          />
        </MenuTrigger>

        <MenuTrigger
          label={t.menu.help}
          open={openMenu === "help"}
          onClick={() => setOpenMenu(openMenu === "help" ? null : "help")}
        >
          <MenuItem
            label={t.menu.checkUpdates}
            onClick={() => {
              setOpenMenu(null);
              setShowUpdateDialog(true);
            }}
          />
          <MenuDivider />
          <MenuItem
            label={t.menu.about}
            onClick={() => {
              setOpenMenu(null);
              setShowAboutDialog(true);
            }}
          />
        </MenuTrigger>
      </div>

      <button
        type="button"
        onClick={() => setShowUpdateDialog(true)}
        className={
          updateCheckResult?.update_available && updateCheckResult.latest_version
            ? "flex items-center gap-1.5 rounded bg-emerald-600 px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-700"
            : "rounded bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-800 hover:bg-sky-200 dark:bg-sky-900/60 dark:text-sky-300"
        }
      >
        {updateCheckResult?.update_available && updateCheckResult.latest_version ? (
          <>
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
            Update v{updateCheckResult.latest_version}
          </>
        ) : (
          <>v{APP_VERSION}</>
        )}
      </button>
    </div>
  );
};

const MenuTrigger: React.FC<{
  label: string;
  open: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ label, open, onClick, children }) => (
  <div className="relative">
    <button
      type="button"
      onClick={onClick}
      className={`rounded px-2.5 py-0.5 text-xs transition ${
        open ? "bg-sky-600 text-white" : "hover:bg-slate-200 dark:hover:bg-slate-800"
      }`}
    >
      {label}
    </button>
    {open && (
      <div className="absolute top-full left-0 z-50 mt-0.5 w-64 rounded border border-slate-300 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-800">
        {children}
      </div>
    )}
  </div>
);

const MenuItem: React.FC<{
  label: string;
  shortcut?: string;
  disabled?: boolean;
  onClick: () => void;
}> = ({ label, shortcut, disabled, onClick }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-slate-800 hover:bg-sky-50 disabled:pointer-events-none disabled:opacity-40 dark:text-slate-100 dark:hover:bg-slate-700"
  >
    <span>{label}</span>
    {shortcut && <span className="text-[10px] text-slate-400">{shortcut}</span>}
  </button>
);

const MenuDivider: React.FC = () => (
  <div className="my-1 border-t border-slate-200 dark:border-slate-700" />
);
