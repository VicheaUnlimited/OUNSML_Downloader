import React, { useEffect, useState } from "react";
import { X, Play, Square, Plus, Trash2 } from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import type { PostAction, QueueConfig } from "../types/download";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function toLocalDateTimeInput(epochSec?: number | null): string {
  if (!epochSec) return "";
  const d = new Date(epochSec * 1000);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const SchedulerDialog: React.FC = () => {
  const {
    showScheduler,
    setShowScheduler,
    queues,
    settings,
    upsertQueue,
    deleteQueue,
    startQueueNow,
    stopQueueNow,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const [selectedQueueId, setSelectedQueueId] = useState("default");
  const [draft, setDraft] = useState<QueueConfig | null>(null);
  const [newQueueName, setNewQueueName] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!showScheduler) return;
    const found = queues.find((q) => q.id === selectedQueueId) ?? queues[0];
    if (found) {
      setSelectedQueueId(found.id);
      setDraft({ ...found });
    }
  }, [showScheduler, queues, selectedQueueId]);

  if (!showScheduler || !draft) return null;

  const toggleDayBit = (idx: number) => {
    const bit = 1 << idx;
    setDraft({
      ...draft,
      days_mask: (draft.days_mask ^ bit) & 127,
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await upsertQueue(draft);
      setShowScheduler(false);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateQueue = async () => {
    const cleanName = newQueueName.trim();
    if (!cleanName) return;
    const newId = `q_${Date.now()}`;
    const q: QueueConfig = {
      id: newId,
      name: cleanName,
      max_concurrent: 2,
      start_time: null,
      stop_time: null,
      days_mask: 127,
      post_action: "none",
      post_command: null,
      enabled: true,
      one_time_start_at: null,
      stop_at_end: false,
    };
    await upsertQueue(q);
    setSelectedQueueId(newId);
    setNewQueueName("");
  };

  const handleDeleteQueue = async () => {
    if (draft.id === "default") return;
    await deleteQueue(draft.id);
    setSelectedQueueId("default");
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-4">
      <div className="w-full max-w-xl overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {tr.scheduler.title}
          </h2>
          <button
            type="button"
            onClick={() => setShowScheduler(false)}
            className="rounded p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[75vh] space-y-4 overflow-y-auto p-4 text-xs">
          <div className="flex gap-2 rounded border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-800/60">
            <input
              type="text"
              placeholder={tr.scheduler.newQueuePlaceholder}
              value={newQueueName}
              onChange={(e) => setNewQueueName(e.target.value)}
              className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1 dark:border-slate-600 dark:bg-slate-800"
            />
            <button
              type="button"
              disabled={!newQueueName.trim()}
              onClick={() => void handleCreateQueue()}
              className="flex items-center gap-1 rounded bg-sky-600 px-3 py-1 font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {tr.scheduler.newQueue}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.scheduler.queue}
              </label>
              <div className="flex gap-1.5">
                <select
                  value={selectedQueueId}
                  onChange={(e) => setSelectedQueueId(e.target.value)}
                  className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                >
                  {queues.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.name}
                    </option>
                  ))}
                </select>
                {draft.id !== "default" && (
                  <button
                    type="button"
                    title={tr.scheduler.deleteQueue}
                    onClick={() => void handleDeleteQueue()}
                    className="rounded border border-rose-300 px-2 text-rose-600 hover:bg-rose-50 dark:border-rose-700 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.scheduler.maxConcurrent}
              </label>
              <input
                type="number"
                min={1}
                max={16}
                value={draft.max_concurrent}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    max_concurrent: Math.max(1, Math.min(16, Number(e.target.value) || 1)),
                  })
                }
                className="w-full rounded border border-slate-300 px-2.5 py-1.5"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
            />
            {tr.scheduler.enableAuto}
          </label>

          <div className="rounded border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800">
            <div className="mb-2 font-medium text-slate-700 dark:text-slate-200">
              {tr.scheduler.timeWindow}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-slate-600 dark:text-slate-400">
                  {tr.scheduler.startTime}
                </label>
                <input
                  type="time"
                  value={draft.start_time ?? ""}
                  onChange={(e) =>
                    setDraft({ ...draft, start_time: e.target.value || null })
                  }
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-600 dark:text-slate-400">
                  {tr.scheduler.stopTime}
                </label>
                <input
                  type="time"
                  value={draft.stop_time ?? ""}
                  onChange={(e) =>
                    setDraft({ ...draft, stop_time: e.target.value || null })
                  }
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                />
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-slate-600 dark:text-slate-400">
                  {tr.scheduler.oneTimeStart}
                </label>
                <input
                  type="datetime-local"
                  value={toLocalDateTimeInput(draft.one_time_start_at)}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) {
                      setDraft({ ...draft, one_time_start_at: null });
                    } else {
                      const ms = Date.parse(val);
                      setDraft({
                        ...draft,
                        one_time_start_at: Number.isNaN(ms) ? null : Math.floor(ms / 1000),
                      });
                    }
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-900"
                />
              </div>
              <label className="mt-4 flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={Boolean(draft.stop_at_end)}
                  onChange={(e) => setDraft({ ...draft, stop_at_end: e.target.checked })}
                />
                {tr.scheduler.stopAtEnd}
              </label>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {DAYS.map((day, idx) => {
                const active = (draft.days_mask & (1 << idx)) !== 0;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => toggleDayBit(idx)}
                    className={`rounded border px-2.5 py-1 text-[11px] font-medium ${
                      active
                        ? "border-sky-600 bg-sky-600 text-white"
                        : "border-slate-300 bg-white text-slate-600 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.scheduler.postAction}
            </label>
            <select
              value={draft.post_action}
              onChange={(e) =>
                setDraft({ ...draft, post_action: e.target.value as PostAction })
              }
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
            >
              <option value="none">{tr.scheduler.actionNone}</option>
              <option value="notify">{tr.scheduler.actionNotify}</option>
              <option value="exit">{tr.scheduler.actionExit}</option>
              <option value="command">{tr.scheduler.actionCommand}</option>
              <option value="sleep">{tr.scheduler.actionSleep}</option>
              <option value="hibernate">{tr.scheduler.actionHibernate}</option>
              <option value="shutdown">{tr.scheduler.actionShutdown}</option>
            </select>
          </div>

          {draft.post_action === "command" && (
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.scheduler.postCommandLabel}
              </label>
              <input
                type="text"
                placeholder='e.g. powershell -c "Write-Host Done"'
                value={draft.post_command ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, post_command: e.target.value || null })
                }
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-600 dark:bg-slate-800"
              />
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void startQueueNow(draft.id)}
              className="flex items-center gap-1.5 rounded border border-sky-600 bg-white px-3 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-50 dark:bg-slate-700 dark:text-sky-300"
            >
              <Play className="h-3.5 w-3.5" />
              {tr.scheduler.startQueueNow}
            </button>
            <button
              type="button"
              onClick={() => void stopQueueNow(draft.id)}
              className="flex items-center gap-1.5 rounded border border-amber-500 bg-white px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-50 dark:bg-slate-700 dark:text-amber-300"
            >
              <Square className="h-3.5 w-3.5" />
              {tr.scheduler.stopQueueNow}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowScheduler(false)}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
            >
              {tr.common.cancel}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
            >
              {tr.scheduler.saveSchedule}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
