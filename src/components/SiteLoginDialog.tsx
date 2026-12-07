import React, { useEffect, useState } from "react";
import { KeyRound, X } from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";

export const SiteLoginDialog: React.FC = () => {
  const {
    authPrompt,
    dismissAuthPrompt,
    submitSiteLoginAndResume,
    settings,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [saveForSite, setSaveForSite] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authPrompt) {
      setUsername("");
      setPassword("");
      setSaveForSite(true);
      setError(null);
    }
  }, [authPrompt]);

  if (!authPrompt) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await submitSiteLoginAndResume(
        authPrompt.downloadId,
        username.trim(),
        password,
        saveForSite
      );
    } catch (err) {
      setError(String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-amber-600 px-4 py-2.5 text-white dark:border-slate-700">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4" />
            <h2 className="text-sm font-semibold">{tr.siteLogin.title}</h2>
          </div>
          <button
            type="button"
            onClick={dismissAuthPrompt}
            className="rounded p-1 hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-4 text-xs">
          <p className="text-slate-600 dark:text-slate-300">
            {tr.siteLogin.subtitle}{" "}
            <strong className="text-slate-900 dark:text-slate-100">
              {authPrompt.host}
            </strong>
          </p>
          <div className="truncate rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            {authPrompt.url}
          </div>

          {error && (
            <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.siteLogin.username}
            </label>
            <input
              type="text"
              autoFocus
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.siteLogin.password}
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
            />
          </div>

          <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={saveForSite}
              onChange={(e) => setSaveForSite(e.target.checked)}
            />
            {tr.siteLogin.saveForSite}
          </label>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            onClick={dismissAuthPrompt}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {tr.common.cancel}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            {tr.siteLogin.submitResume}
          </button>
        </div>
      </form>
    </div>
  );
};
