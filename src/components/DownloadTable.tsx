import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  type SortingState,
  type VisibilityState,
  useReactTable,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  FileArchive,
  FileText,
  Music,
  Cpu,
  Film,
  File,
  ArrowUpDown,
  ChevronRight,
} from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import type { Category, DownloadTask } from "../types/download";
import {
  formatBytes,
  formatDate,
  formatEta,
  formatSpeed,
  isActiveStatus,
  matchesSidebarFilter,
  statusLabel,
} from "../utils/format";

interface EnrichedRow {
  task: DownloadTask;
  status: DownloadTask["status"];
  downloadedBytes: number;
  totalSize: number | null;
  pct: number | null;
  speedBps: number;
  etaSeconds: number | null;
  activeConnections: number;
  mergePct: number | null;
}

const columnHelper = createColumnHelper<EnrichedRow>();

function CategoryIcon({ category }: { category: Category }) {
  switch (category) {
    case "Compressed":
      return <FileArchive className="h-4 w-4 shrink-0 text-amber-600" />;
    case "Documents":
      return <FileText className="h-4 w-4 shrink-0 text-blue-600" />;
    case "Music":
      return <Music className="h-4 w-4 shrink-0 text-purple-600" />;
    case "Programs":
      return <Cpu className="h-4 w-4 shrink-0 text-emerald-600" />;
    case "Video":
      return <Film className="h-4 w-4 shrink-0 text-rose-600" />;
    default:
      return <File className="h-4 w-4 shrink-0 text-slate-500" />;
  }
}

export const DownloadTable: React.FC = () => {
  const {
    tasks,
    snapshots,
    queues,
    activeFilter,
    searchQuery,
    settings,
    saveSettings,
    selectedIds,
    setSelectedIds,
    openDetail,
    setPropertiesTargetId,
    startDownloads,
    pauseDownloads,
    openFile,
    openFolder,
    deleteDownloads,
    moveDownloadToQueue,
    setRefreshTargetId,
    redownloadTask,
    moveQueueItem,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    row: EnrichedRow;
  } | null>(null);
  const [moveSubmenuOpen, setMoveSubmenuOpen] = useState(false);
  const [columnMenu, setColumnMenu] = useState<{ x: number; y: number } | null>(null);
  const [deleteDialogIds, setDeleteDialogIds] = useState<string[] | null>(null);
  const [deleteDiskFiles, setDeleteDiskFiles] = useState(false);

  const tableContainerRef = useRef<HTMLDivElement>(null);

  const columnVisibility = useMemo<VisibilityState>(() => {
    const hidden = settings?.hidden_columns ?? ["queue", "saveTo"];
    const vis: VisibilityState = {};
    for (const id of hidden) {
      if (id !== "filename") vis[id] = false;
    }
    return vis;
  }, [settings?.hidden_columns]);

  const queueNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const q of queues) m.set(q.id, q.name);
    return m;
  }, [queues]);

  const toggleColumnVisibility = useCallback(
    (colId: string) => {
      if (!settings || colId === "filename") return;
      const curHidden = new Set(settings.hidden_columns ?? ["queue", "saveTo"]);
      if (curHidden.has(colId)) {
        curHidden.delete(colId);
      } else {
        curHidden.add(colId);
      }
      void saveSettings({ ...settings, hidden_columns: Array.from(curHidden) });
    },
    [settings, saveSettings]
  );

  const resetColumns = useCallback(() => {
    if (!settings) return;
    void saveSettings({
      ...settings,
      hidden_columns: ["queue", "saveTo"],
      column_widths: {},
    });
    setColumnMenu(null);
  }, [settings, saveSettings]);

  const startColumnResize = (colId: string, initialWidth: number, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    let latestWidth = initialWidth;

    const onMove = (ev: MouseEvent) => {
      latestWidth = Math.max(60, Math.min(720, Math.round(initialWidth + (ev.clientX - startX))));
      if (settings) {
        useDownloadStore.setState({
          settings: {
            ...settings,
            column_widths: {
              ...(settings.column_widths ?? {}),
              [colId]: latestWidth,
            },
          },
        });
      }
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      const latestSettings = useDownloadStore.getState().settings;
      if (latestSettings) {
        void saveSettings(latestSettings);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const rowsData = useMemo<EnrichedRow[]>(() => {
    return tasks
      .filter((t) => matchesSidebarFilter(t, activeFilter, searchQuery))
      .map((task) => {
        const snap = snapshots[task.id];
        const status = snap?.status ?? task.status;
        const downloaded = snap?.downloaded_bytes ?? task.downloaded_bytes;
        const total = snap?.total_size ?? task.total_size ?? null;
        const pct =
          status === "completed"
            ? 100
            : total && total > 0
              ? Math.min(100, (downloaded / total) * 100)
              : null;

        return {
          task,
          status,
          downloadedBytes: downloaded,
          totalSize: total,
          pct,
          speedBps: snap?.speed_bps ?? 0,
          etaSeconds: snap?.eta_seconds ?? null,
          activeConnections: snap?.active_connections ?? 0,
          mergePct: snap?.merge_progress_pct ?? null,
        };
      });
  }, [tasks, snapshots, activeFilter, searchQuery]);

  const colWidths = settings?.column_widths ?? {};

  const columns = useMemo(
    () => [
      columnHelper.accessor((r) => r.task.filename, {
        id: "filename",
        header: tr.columns.fileName,
        size: colWidths.filename ?? 270,
        cell: (info) => {
          const r = info.row.original;
          return (
            <div className="flex items-center gap-2 truncate" title={r.task.url}>
              <CategoryIcon category={r.task.category} />
              <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                {r.task.filename}
              </span>
            </div>
          );
        },
      }),
      columnHelper.accessor((r) => r.totalSize ?? -1, {
        id: "size",
        header: tr.columns.size,
        size: colWidths.size ?? 95,
        cell: (info) => (
          <span className="text-slate-700 tabular-nums dark:text-slate-200">
            {formatBytes(info.row.original.totalSize)}
          </span>
        ),
      }),
      columnHelper.accessor((r) => r.pct ?? -1, {
        id: "status",
        header: tr.columns.statusProgress,
        size: colWidths.status ?? 210,
        cell: (info) => {
          const r = info.row.original;
          const label = statusLabel(
            r.status,
            r.pct,
            r.activeConnections,
            r.mergePct
          );
          const barColor =
            r.status === "completed"
              ? "bg-emerald-500"
              : r.status === "error"
                ? "bg-rose-500"
                : r.status === "paused"
                  ? "bg-amber-400"
                  : r.status === "merging" || r.status === "verifying"
                    ? "bg-indigo-500"
                    : "bg-sky-500";
          const widthPct =
            r.status === "completed" ? 100 : Math.max(0, Math.min(100, r.pct ?? 0));

          return (
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between text-[11px]">
                <span
                  className={
                    r.status === "error"
                      ? "font-medium text-rose-600 dark:text-rose-400"
                      : r.status === "completed"
                        ? "font-medium text-emerald-700 dark:text-emerald-400"
                        : "text-slate-700 dark:text-slate-200"
                  }
                >
                  {label}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className={`h-full transition-all duration-150 ${barColor}`}
                  style={{ width: `${widthPct}%` }}
                />
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor((r) => r.etaSeconds ?? Number.MAX_SAFE_INTEGER, {
        id: "eta",
        header: tr.columns.timeLeft,
        size: colWidths.eta ?? 90,
        cell: (info) => (
          <span className="text-slate-700 tabular-nums dark:text-slate-200">
            {formatEta(info.row.original.etaSeconds)}
          </span>
        ),
      }),
      columnHelper.accessor((r) => r.speedBps, {
        id: "rate",
        header: tr.columns.transferRate,
        size: colWidths.rate ?? 105,
        cell: (info) => (
          <span className="font-medium text-sky-700 tabular-nums dark:text-sky-400">
            {formatSpeed(info.row.original.speedBps)}
          </span>
        ),
      }),
      columnHelper.accessor((r) => r.task.last_try_at, {
        id: "lastTry",
        header: tr.columns.lastTryDate,
        size: colWidths.lastTry ?? 135,
        cell: (info) => (
          <span className="text-slate-600 tabular-nums dark:text-slate-300">
            {formatDate(info.row.original.task.last_try_at)}
          </span>
        ),
      }),
      columnHelper.accessor((r) => queueNameMap.get(r.task.queue_id ?? "default") ?? "default", {
        id: "queue",
        header: tr.columns.queue,
        size: colWidths.queue ?? 115,
        cell: (info) => (
          <span className="truncate text-slate-600 dark:text-slate-300">
            {queueNameMap.get(info.row.original.task.queue_id ?? "default") ??
              info.row.original.task.queue_id ??
              "default"}
          </span>
        ),
      }),
      columnHelper.accessor((r) => r.task.description ?? "", {
        id: "description",
        header: tr.columns.description,
        size: colWidths.description ?? 160,
        cell: (info) => (
          <span
            className="truncate text-slate-600 dark:text-slate-300"
            title={info.row.original.task.description ?? ""}
          >
            {info.row.original.task.description ?? ""}
          </span>
        ),
      }),
      columnHelper.accessor((r) => r.task.dest_dir, {
        id: "saveTo",
        header: tr.columns.saveTo,
        size: colWidths.saveTo ?? 180,
        cell: (info) => (
          <span
            className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400"
            title={info.row.original.task.dest_dir}
          >
            {info.row.original.task.dest_dir}
          </span>
        ),
      }),
    ],
    [tr, colWidths, queueNameMap]
  );

  const table = useReactTable({
    data: rowsData,
    columns,
    state: { sorting, columnVisibility },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const { rows } = table.getRowModel();

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => tableContainerRef.current,
    estimateSize: () => 40,
    overscan: 10,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && rows.length > 0) {
        e.preventDefault();
        setSelectedIds(rows.map((r) => r.original.task.id));
        return;
      }
      if (selectedIds.length === 0) return;

      if (e.key === "Delete") {
        e.preventDefault();
        setDeleteDiskFiles(false);
        setDeleteDialogIds([...selectedIds]);
      } else if (e.key === "Enter" && selectedIds.length === 1) {
        e.preventDefault();
        const found = rowsData.find((r) => r.task.id === selectedIds[0]);
        if (!found) return;
        if (found.status === "completed") {
          void openFile(found.task.id);
        } else {
          void openDetail(found.task.id, found.task.filename);
        }
      } else if (e.key === " ") {
        e.preventDefault();
        const activeIds = selectedIds.filter((id) => {
          const st = rowsData.find((r) => r.task.id === id)?.status;
          return st != null && isActiveStatus(st);
        });
        if (activeIds.length > 0) {
          void pauseDownloads(activeIds);
        } else {
          void startDownloads(selectedIds);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [rows, rowsData, selectedIds, setSelectedIds, openFile, openDetail, pauseDownloads, startDownloads]);

  const handleRowClick = (e: React.MouseEvent, id: string) => {
    setContextMenu(null);
    if (e.ctrlKey || e.metaKey) {
      if (selectedIds.includes(id)) {
        setSelectedIds(selectedIds.filter((s) => s !== id));
      } else {
        setSelectedIds([...selectedIds, id]);
      }
    } else if (e.shiftKey && selectedIds.length > 0) {
      const allIds = rows.map((r) => r.original.task.id);
      const lastIdx = allIds.indexOf(selectedIds[selectedIds.length - 1]);
      const curIdx = allIds.indexOf(id);
      if (lastIdx >= 0 && curIdx >= 0) {
        const [lo, hi] = lastIdx < curIdx ? [lastIdx, curIdx] : [curIdx, lastIdx];
        setSelectedIds(allIds.slice(lo, hi + 1));
      }
    } else {
      setSelectedIds([id]);
    }
  };

  return (
    <div
      ref={tableContainerRef}
      onClick={() => {
        setContextMenu(null);
        setMoveSubmenuOpen(false);
        setColumnMenu(null);
      }}
      className="relative flex-1 overflow-auto bg-white dark:bg-slate-950"
    >
      <table className="w-full table-fixed border-collapse text-left text-xs">
        <thead
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu(null);
            setColumnMenu({ x: e.clientX, y: e.clientY });
          }}
          className="sticky top-0 z-10 border-b border-slate-300 bg-slate-100 text-[11px] font-semibold text-slate-700 shadow-2xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id}>
              {hg.headers.map((header) => (
                <th
                  key={header.id}
                  style={{ width: header.getSize() }}
                  onClick={header.column.getToggleSortingHandler()}
                  className="relative cursor-pointer border-r border-slate-200 px-3 py-2 last:border-r-0 hover:bg-slate-200/70 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <div className="flex items-center justify-between gap-1 truncate pr-1.5">
                    {flexRender(
                      header.column.columnDef.header,
                      header.getContext()
                    )}
                    <ArrowUpDown className="h-3 w-3 shrink-0 text-slate-400" />
                  </div>
                  <div
                    onMouseDown={(e) => startColumnResize(header.id, header.getSize(), e)}
                    onClick={(e) => e.stopPropagation()}
                    className="absolute top-0 right-0 h-full w-1.5 cursor-col-resize hover:bg-sky-500/60"
                  />
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={table.getVisibleLeafColumns().length || 6}
                className="py-16 text-center text-slate-400"
              >
                {tr.columns.emptyTable}
              </td>
            </tr>
          ) : (
            <>
              {rowVirtualizer.getVirtualItems().length > 0 && (
                <tr
                  style={{
                    height: rowVirtualizer.getVirtualItems()[0].start,
                  }}
                />
              )}
              {rowVirtualizer.getVirtualItems().map((vRow) => {
                const row = rows[vRow.index];
                const id = row.original.task.id;
                const isSelected = selectedIds.includes(id);

                return (
                  <tr
                    key={row.id}
                    onClick={(e) => handleRowClick(e, id)}
                    onDoubleClick={() => {
                      if (row.original.status === "completed") {
                        void openFile(id);
                      } else {
                        openDetail(id);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setColumnMenu(null);
                      setMoveSubmenuOpen(false);
                      if (!selectedIds.includes(id)) {
                        setSelectedIds([id]);
                      }
                      setContextMenu({
                        x: Math.min(e.clientX, window.innerWidth - 230),
                        y: Math.min(e.clientY, window.innerHeight - 310),
                        row: row.original,
                      });
                    }}
                    style={{ height: vRow.size }}
                    className={`cursor-pointer border-b border-slate-100 transition-colors dark:border-slate-800 ${
                      isSelected
                        ? "bg-sky-100/90 hover:bg-sky-100 dark:bg-sky-900/50 dark:hover:bg-sky-900/60"
                        : "even:bg-slate-50/50 hover:bg-slate-100/80 dark:even:bg-slate-900/40 dark:hover:bg-slate-800/70"
                    }`}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td
                        key={cell.id}
                        className="truncate px-3 py-1.5 align-middle"
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext()
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
              {rowVirtualizer.getVirtualItems().length > 0 && (
                <tr
                  style={{
                    height:
                      rowVirtualizer.getTotalSize() -
                      rowVirtualizer.getVirtualItems()[
                        rowVirtualizer.getVirtualItems().length - 1
                      ].end,
                  }}
                />
              )}
            </>
          )}
        </tbody>
      </table>

      {contextMenu && (
        <div
          style={{ top: contextMenu.y, left: contextMenu.x }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 rounded border border-slate-300 bg-white py-1 text-xs shadow-xl dark:border-slate-700 dark:bg-slate-800"
        >
          {!isActiveStatus(contextMenu.row.status) &&
            contextMenu.row.status !== "completed" && (
              <ContextMenuItem
                label={tr.context.resume}
                onClick={() => {
                  void startDownloads([contextMenu.row.task.id]);
                  setContextMenu(null);
                }}
              />
            )}
          {isActiveStatus(contextMenu.row.status) && (
            <ContextMenuItem
              label={tr.context.pause}
              onClick={() => {
                void pauseDownloads([contextMenu.row.task.id]);
                setContextMenu(null);
              }}
            />
          )}
          <ContextMenuItem
            label={tr.context.details}
            onClick={() => {
              openDetail(contextMenu.row.task.id);
              setContextMenu(null);
            }}
          />
          <ContextMenuItem
            label={tr.context.properties}
            onClick={() => {
              setPropertiesTargetId(contextMenu.row.task.id);
              setContextMenu(null);
            }}
          />
          <div
            className="relative"
            onMouseEnter={() => setMoveSubmenuOpen(true)}
            onMouseLeave={() => setMoveSubmenuOpen(false)}
          >
            <button
              type="button"
              onClick={() => setMoveSubmenuOpen((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <span>{tr.context.moveToQueue}</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            </button>
            {moveSubmenuOpen && (
              <div className="absolute top-0 left-full z-50 w-44 rounded border border-slate-300 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-800">
                {queues.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      void moveDownloadToQueue(contextMenu.row.task.id, q.id);
                      setContextMenu(null);
                      setMoveSubmenuOpen(false);
                    }}
                    className={`block w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-700 ${
                      contextMenu.row.task.queue_id === q.id
                        ? "font-semibold text-sky-700 dark:text-sky-400"
                        : "text-slate-700 dark:text-slate-200"
                    }`}
                  >
                    {q.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          {contextMenu.row.status === "completed" && (
            <ContextMenuItem
              label={tr.context.openFile}
              onClick={() => {
                void openFile(contextMenu.row.task.id);
                setContextMenu(null);
              }}
            />
          )}
          <ContextMenuItem
            label={tr.context.openFolder}
            onClick={() => {
              void openFolder(contextMenu.row.task.id);
              setContextMenu(null);
            }}
          />
          {contextMenu.row.status !== "completed" && (
            <ContextMenuItem
              label={tr.context.refreshUrl}
              onClick={() => {
                setRefreshTargetId(contextMenu.row.task.id);
                setContextMenu(null);
              }}
            />
          )}
          <ContextMenuItem
            label={tr.context.redownload}
            onClick={() => {
              void redownloadTask(contextMenu.row.task.id);
              setContextMenu(null);
            }}
          />
          <ContextMenuItem
            label={tr.context.moveUp}
            onClick={() => {
              void moveQueueItem(contextMenu.row.task.id, -1);
              setContextMenu(null);
            }}
          />
          <ContextMenuItem
            label={tr.context.moveDown}
            onClick={() => {
              void moveQueueItem(contextMenu.row.task.id, 1);
              setContextMenu(null);
            }}
          />
          <ContextMenuItem
            label={tr.context.copyUrl}
            onClick={() => {
              void navigator.clipboard.writeText(contextMenu.row.task.url);
              setContextMenu(null);
            }}
          />
          <div className="my-1 border-t border-slate-200 dark:border-slate-700" />
          <ContextMenuItem
            label={tr.context.deleteList}
            danger
            onClick={() => {
              const targetIds = selectedIds.includes(contextMenu.row.task.id)
                ? [...selectedIds]
                : [contextMenu.row.task.id];
              setDeleteDiskFiles(false);
              setDeleteDialogIds(targetIds);
              setContextMenu(null);
            }}
          />
        </div>
      )}

      {columnMenu && (
        <div
          style={{
            top: Math.min(columnMenu.y, window.innerHeight - 280),
            left: Math.min(columnMenu.x, window.innerWidth - 200),
          }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-48 rounded border border-slate-300 bg-white py-1.5 text-xs shadow-xl dark:border-slate-700 dark:bg-slate-800"
        >
          <div className="border-b border-slate-200 px-3 py-1 font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300">
            {tr.columns.showHideColumns}
          </div>
          {table.getAllLeafColumns().map((col) => (
            <label
              key={col.id}
              className="flex cursor-pointer items-center gap-2 px-3 py-1 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <input
                type="checkbox"
                checked={col.getIsVisible()}
                disabled={col.id === "filename"}
                onChange={() => toggleColumnVisibility(col.id)}
              />
              <span>{String(col.columnDef.header ?? col.id)}</span>
            </label>
          ))}
          <div className="my-1 border-t border-slate-200 dark:border-slate-700" />
          <button
            type="button"
            onClick={resetColumns}
            className="block w-full px-3 py-1 text-left text-sky-700 hover:bg-slate-100 dark:text-sky-400 dark:hover:bg-slate-700"
          >
            {tr.columns.resetColumns}
          </button>
        </div>
      )}

      {deleteDialogIds && deleteDialogIds.length > 0 && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
        >
          <div className="w-96 rounded-lg border border-slate-300 bg-white p-4 text-xs shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {tr.toolbar.deleteTitle} ({deleteDialogIds.length})
            </h3>
            <p className="mt-1 text-slate-600 dark:text-slate-300">
              {tr.toolbar.deleteHint}
            </p>
            <label className="mt-3 flex items-center gap-2 text-slate-800 dark:text-slate-200">
              <input
                type="checkbox"
                checked={deleteDiskFiles}
                onChange={(e) => setDeleteDiskFiles(e.target.checked)}
              />
              {tr.toolbar.deleteDiskFiles}
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteDialogIds(null)}
                className="rounded border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {tr.common.cancel}
              </button>
              <button
                type="button"
                onClick={() => {
                  void deleteDownloads(deleteDialogIds, deleteDiskFiles);
                  setDeleteDialogIds(null);
                }}
                className="rounded bg-rose-600 px-3.5 py-1.5 font-semibold text-white hover:bg-rose-700"
              >
                {tr.toolbar.delete}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const ContextMenuItem: React.FC<{
  label: string;
  danger?: boolean;
  onClick: () => void;
}> = ({ label, danger, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`block w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-700 ${
      danger ? "text-rose-600 dark:text-rose-400" : "text-slate-700 dark:text-slate-200"
    }`}
  >
    {label}
  </button>
);
