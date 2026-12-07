import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";

export const RefreshUrlDialog: React.FC = () => {
  const {
    tasks,
    settings,
    refreshTargetId,
    setRefreshTargetId,
    refreshAddress,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const target = tasks.find((t) => t.id === refreshTargetId);
  const [newUrl, setNewUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (target) {
      setNewUrl(target.url);
    }
  }, [target]);

  if (!refreshTargetId || !target) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUrl.trim()) return;
    setSubmitting(true);
    try {
      await refreshAddress(target.id, newUrl.trim());
      setRefreshTargetId(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {tr.refresh.title}
          </h2>
          <button
            type="button"
            onClick={() => setRefreshTargetId(null)}
            className="rounded p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-4 text-xs">
          <p className="text-slate-600 dark:text-slate-300">
            {tr.refresh.description} <strong>{target.filename}</strong>
          </p>
          <input
            type="text"
            required
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            className="w-full rounded border border-slate-300 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setRefreshTargetId(null)}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {tr.common.cancel}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            {tr.refresh.submit}
          </button>
        </div>
      </form>
    </div>
  );
};
