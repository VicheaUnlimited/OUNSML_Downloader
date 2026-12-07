import React, { useMemo, useState } from "react";
import {
  Folder,
  FileArchive,
  FileText,
  Music,
  Cpu,
  Film,
  Clock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ListOrdered,
  Tag,
} from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import type { CategoryFilter, SidebarFilter } from "../types/download";
import { isUnfinishedStatus } from "../utils/format";

const CATEGORIES: { label: CategoryFilter; icon: React.ReactNode }[] = [
  { label: "All Downloads", icon: <Folder className="h-4 w-4 text-sky-600" /> },
  { label: "Compressed", icon: <FileArchive className="h-4 w-4 text-amber-600" /> },
  { label: "Documents", icon: <FileText className="h-4 w-4 text-blue-600" /> },
  { label: "Music", icon: <Music className="h-4 w-4 text-purple-600" /> },
  { label: "Programs", icon: <Cpu className="h-4 w-4 text-emerald-600" /> },
  { label: "Video", icon: <Film className="h-4 w-4 text-rose-600" /> },
  { label: "Unfinished", icon: <Clock className="h-4 w-4 text-orange-500" /> },
  { label: "Finished", icon: <CheckCircle2 className="h-4 w-4 text-emerald-600" /> },
];

export const Sidebar: React.FC = () => {
  const { tasks, snapshots, queues, activeFilter, setActiveFilter, settings } =
    useDownloadStore();
  const [queuesExpanded, setQueuesExpanded] = useState(true);
  const [customExpanded, setCustomExpanded] = useState(true);
  const tr = getTranslations(settings?.language);

  const customCategories = settings?.custom_categories ?? [];

  const counts = useMemo(() => {
    const map: Record<CategoryFilter, number> = {
      "All Downloads": tasks.length,
      Compressed: 0,
      Documents: 0,
      Music: 0,
      Programs: 0,
      Video: 0,
      Unfinished: 0,
      Finished: 0,
    };
    for (const t of tasks) {
      const st = snapshots[t.id]?.status ?? t.status;
      if (t.category !== "General" && t.category in map) {
        map[t.category] += 1;
      }
      if (st === "completed") map.Finished += 1;
      else if (isUnfinishedStatus(st)) map.Unfinished += 1;
    }
    return map;
  }, [tasks, snapshots]);

  const isSelected = (candidate: SidebarFilter) => {
    if (typeof activeFilter === "string" && typeof candidate === "string") {
      return activeFilter === candidate;
    }
    if (typeof activeFilter === "object" && typeof candidate === "object") {
      if ("queueId" in activeFilter && "queueId" in candidate) {
        return activeFilter.queueId === candidate.queueId;
      }
      if ("customCategoryId" in activeFilter && "customCategoryId" in candidate) {
        return activeFilter.customCategoryId === candidate.customCategoryId;
      }
    }
    return false;
  };

  return (
    <aside className="flex w-52 shrink-0 flex-col border-r border-slate-300 bg-slate-50 select-none dark:border-slate-700 dark:bg-slate-900">
      <div className="border-b border-slate-200 px-3 py-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:border-slate-700 dark:text-slate-400">
        {tr.sidebar.categoriesHeader}
      </div>
      <nav className="flex-1 overflow-y-auto px-1.5 py-1.5">
        <ul className="space-y-0.5">
          {CATEGORIES.map((cat) => {
            const active = isSelected(cat.label);
            return (
              <li key={cat.label}>
                <button
                  type="button"
                  onClick={() => setActiveFilter(cat.label)}
                  className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs transition ${
                    active
                      ? "bg-sky-600 font-semibold text-white shadow-xs"
                      : "text-slate-700 hover:bg-slate-200/70 dark:text-slate-200 dark:hover:bg-slate-800"
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <span className={active ? "brightness-200 contrast-200" : ""}>
                      {cat.icon}
                    </span>
                    <span className="truncate">{tr.sidebar[cat.label]}</span>
                  </span>
                  <span
                    className={`rounded-full px-1.5 text-[10px] ${
                      active
                        ? "bg-sky-500 text-white"
                        : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    {counts[cat.label]}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        {customCategories.length > 0 && (
          <div className="mt-4 border-t border-slate-200 pt-2 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setCustomExpanded((v) => !v)}
              className="flex w-full items-center gap-1 px-2 py-1 text-[11px] font-semibold tracking-wider text-slate-500 uppercase hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            >
              {customExpanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>{tr.sidebar.customCategoriesHeader}</span>
            </button>
            {customExpanded && (
              <ul className="mt-1 space-y-0.5">
                {customCategories.map((cc) => {
                  const active = isSelected({ customCategoryId: cc.id });
                  const cCount = tasks.filter((t) => t.custom_category === cc.id).length;
                  return (
                    <li key={cc.id}>
                      <button
                        type="button"
                        onClick={() => setActiveFilter({ customCategoryId: cc.id })}
                        className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs transition ${
                          active
                            ? "bg-sky-600 font-semibold text-white shadow-xs"
                            : "text-slate-700 hover:bg-slate-200/70 dark:text-slate-200 dark:hover:bg-slate-800"
                        }`}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <Tag className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{cc.name}</span>
                        </span>
                        <span
                          className={`rounded-full px-1.5 text-[10px] ${
                            active
                              ? "bg-sky-500 text-white"
                              : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                          }`}
                        >
                          {cCount}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <div className="mt-4 border-t border-slate-200 pt-2 dark:border-slate-700">
          <button
            type="button"
            onClick={() => setQueuesExpanded((v) => !v)}
            className="flex w-full items-center gap-1 px-2 py-1 text-[11px] font-semibold tracking-wider text-slate-500 uppercase hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
          >
            {queuesExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            <span>{tr.sidebar.queuesHeader}</span>
          </button>
          {queuesExpanded && (
            <ul className="mt-1 space-y-0.5">
              {queues.map((q) => {
                const active = isSelected({ queueId: q.id });
                const qCount = tasks.filter((t) => t.queue_id === q.id).length;
                return (
                  <li key={q.id}>
                    <button
                      type="button"
                      onClick={() => setActiveFilter({ queueId: q.id })}
                      className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs transition ${
                        active
                          ? "bg-sky-600 font-semibold text-white"
                          : "text-slate-700 hover:bg-slate-200/70 dark:text-slate-200 dark:hover:bg-slate-800"
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <ListOrdered className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{q.name}</span>
                      </span>
                      <span
                        className={`rounded-full px-1.5 text-[10px] ${
                          active
                            ? "bg-sky-500 text-white"
                            : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {qCount}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </nav>
    </aside>
  );
};
