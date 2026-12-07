import React, { useEffect, useState } from "react";
import { FolderSearch, X } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import type { Category } from "../types/download";

const CATEGORIES: Category[] = [
  "Compressed",
  "Documents",
  "Music",
  "Programs",
  "Video",
  "General",
];

export const PropertiesDialog: React.FC = () => {
  const {
    propertiesTargetId,
    setPropertiesTargetId,
    tasks,
    settings,
    updateDownloadProperties,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const task = tasks.find((t) => t.id === propertiesTargetId) ?? null;

  const [url, setUrl] = useState("");
  const [filename, setFilename] = useState("");
  const [destDir, setDestDir] = useState("");
  const [category, setCategory] = useState<Category>("General");
  const [customCategory, setCustomCategory] = useState("");
  const [maxConnections, setMaxConnections] = useState(16);
  const [description, setDescription] = useState("");
  const [mirrorsText, setMirrorsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!task) return;
    setUrl(task.url);
    setFilename(task.filename);
    setDestDir(task.dest_dir);
    setCategory(task.category);
    setCustomCategory(task.custom_category ?? "");
    setMaxConnections(task.max_connections || 16);
    setDescription(task.description ?? "");
    setMirrorsText((task.mirrors ?? []).join("\n"));
    setError(null);
  }, [task]);

  if (!task) return null;

  const handleBrowse = async () => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        defaultPath: destDir || undefined,
      });
      if (typeof picked === "string") setDestDir(picked);
    } catch {
      // Ignore outside Tauri runtime
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim() || !filename.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const mirrors = mirrorsText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      await updateDownloadProperties({
        id: task.id,
        url: url.trim(),
        filename: filename.trim(),
        destDir: destDir.trim() || task.dest_dir,
        category,
        customCategory: customCategory.trim() || null,
        maxConnections: Math.max(1, Math.min(32, maxConnections || 16)),
        description: description.trim() || null,
        mirrors,
      });
      setPropertiesTargetId(null);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  const customCategories = settings?.custom_categories ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
      <form
        onSubmit={(e) => void handleSave(e)}
        className="w-full max-w-lg overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-gradient-to-r from-sky-700 to-sky-600 px-4 py-2.5 text-white dark:border-slate-700">
          <h2 className="text-sm font-semibold">{tr.properties.title}</h2>
          <button
            type="button"
            onClick={() => setPropertiesTargetId(null)}
            className="rounded p-1 hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[72vh] space-y-2.5 overflow-y-auto p-4 text-xs">
          {error && (
            <div className="rounded border border-rose-200 bg-rose-50 px-3 py-1.5 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.properties.url}
            </label>
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-600 dark:bg-slate-800"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.properties.fileName}
              </label>
              <input
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.properties.connections}
              </label>
              <input
                type="number"
                min={1}
                max={32}
                value={maxConnections}
                onChange={(e) => setMaxConnections(Number(e.target.value) || 16)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.properties.saveTo}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={destDir}
                onChange={(e) => setDestDir(e.target.value)}
                className="min-w-0 flex-1 rounded border border-slate-300 px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
              />
              <button
                type="button"
                onClick={() => void handleBrowse()}
                className="flex items-center gap-1 rounded border border-slate-300 bg-slate-100 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-200 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
              >
                <FolderSearch className="h-3.5 w-3.5" />
                {tr.common.browse}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.properties.category}
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as Category)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.properties.customCategory}
              </label>
              <select
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
              >
                <option value="">{tr.properties.noneOption}</option>
                {customCategories.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.properties.description}
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.properties.mirrors}
            </label>
            <textarea
              rows={3}
              value={mirrorsText}
              onChange={(e) => setMirrorsText(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-600 dark:bg-slate-800"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setPropertiesTargetId(null)}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {tr.common.cancel}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            {tr.properties.save}
          </button>
        </div>
      </form>
    </div>
  );
};
