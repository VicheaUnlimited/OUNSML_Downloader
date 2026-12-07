import React, { useEffect, useMemo, useState } from "react";
import { Loader2, X } from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import { expandBatchWildcardUrl } from "../utils/batch";
import type { BatchCheckItem } from "../types/download";
import { formatBytes } from "../utils/format";

export const BatchDownloadDialog: React.FC = () => {
  const {
    showBatchDialog,
    setShowBatchDialog,
    batchInitialUrls,
    setBatchInitialUrls,
    queues,
    settings,
    addBatchDownloads,
    startQueueNow,
    batchCheckUrls,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const [pattern, setPattern] = useState(
    "https://example.com/archive/part_[01..05].zip"
  );
  const [manualUrls, setManualUrls] = useState<string[] | null>(null);
  const [selectedSet, setSelectedSet] = useState<Set<string>>(new Set());
  const [probeMap, setProbeMap] = useState<Record<string, BatchCheckItem>>({});
  const [checkingSizes, setCheckingSizes] = useState(false);
  const [authUser, setAuthUser] = useState("");
  const [authPass, setAuthPass] = useState("");
  const [queueId, setQueueId] = useState("default");
  const [connections, setConnections] = useState(
    settings?.default_connections ?? 16
  );
  const [submitting, setSubmitting] = useState(false);

  const activeUrls = useMemo(
    () => (manualUrls && manualUrls.length > 0 ? manualUrls : expandBatchWildcardUrl(pattern)),
    [manualUrls, pattern]
  );

  useEffect(() => {
    if (!showBatchDialog) return;
    if (batchInitialUrls && batchInitialUrls.length > 0) {
      setManualUrls(batchInitialUrls);
      setSelectedSet(new Set(batchInitialUrls));
      setProbeMap({});
      setBatchInitialUrls(null);
    } else if (manualUrls === null) {
      setSelectedSet(new Set(expandBatchWildcardUrl(pattern)));
    }
  }, [showBatchDialog, batchInitialUrls, setBatchInitialUrls, manualUrls, pattern]);

  useEffect(() => {
    if (!manualUrls) {
      setSelectedSet(new Set(expandBatchWildcardUrl(pattern)));
      setProbeMap({});
    }
  }, [pattern, manualUrls]);

  if (!showBatchDialog) return null;

  const chosenUrls = activeUrls.filter((u) => selectedSet.has(u));

  const handleCheckSizes = async () => {
    if (activeUrls.length === 0) return;
    setCheckingSizes(true);
    try {
      const results = await batchCheckUrls(activeUrls);
      const map: Record<string, BatchCheckItem> = {};
      for (const item of results) {
        map[item.url] = item;
      }
      setProbeMap(map);
    } finally {
      setCheckingSizes(false);
    }
  };

  const toggleUrl = (u: string) => {
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (next.has(u)) next.delete(u);
      else next.add(u);
      return next;
    });
  };

  const handleSubmit = async (startQueueImmediately: boolean) => {
    if (chosenUrls.length === 0) return;
    setSubmitting(true);
    try {
      let headers: Record<string, string> | null = null;
      if (authUser.trim()) {
        headers = {
          Authorization: `Basic ${btoa(`${authUser}:${authPass}`)}`,
        };
      }
      await addBatchDownloads(
        chosenUrls.map((url) => ({
          url,
          filename: probeMap[url]?.filename || null,
          dest_dir: null,
          category: null,
          headers,
          incognito: false,
          max_connections: connections,
          speed_limit_bps: null,
          expected_checksum_algo: null,
          expected_checksum_hex: null,
          queue_id: queueId,
          start_immediately: false,
        }))
      );
      if (startQueueImmediately) {
        await startQueueNow(queueId);
      }
      setManualUrls(null);
      setShowBatchDialog(false);
    } finally {
      setSubmitting(false);
    }
  };

  const closeDialog = () => {
    setManualUrls(null);
    setShowBatchDialog(false);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-4">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {tr.batch.title}
          </h2>
          <button
            type="button"
            onClick={closeDialog}
            className="rounded p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto p-4 text-xs">
          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.batch.patternLabel}
            </label>
            <input
              type="text"
              value={pattern}
              onChange={(e) => {
                setManualUrls(null);
                setPattern(e.target.value);
              }}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-xs focus:border-sky-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800"
            />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.batch.targetQueue}
              </label>
              <select
                value={queueId}
                onChange={(e) => setQueueId(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
              >
                {queues.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.batch.connections}
              </label>
              <input
                type="number"
                min={1}
                max={32}
                value={connections}
                onChange={(e) =>
                  setConnections(Math.max(1, Math.min(32, Number(e.target.value) || 16)))
                }
                className="w-full rounded border border-slate-300 px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.batch.authUser}
              </label>
              <input
                type="text"
                value={authUser}
                onChange={(e) => setAuthUser(e.target.value)}
                className="w-full rounded border border-slate-300 px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.batch.authPass}
              </label>
              <input
                type="password"
                value={authPass}
                onChange={(e) => setAuthPass(e.target.value)}
                className="w-full rounded border border-slate-300 px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {tr.batch.preview} ({chosenUrls.length} / {activeUrls.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedSet(new Set(activeUrls))}
                  className="text-sky-700 hover:underline dark:text-sky-400"
                >
                  {tr.batch.selectAll}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedSet(new Set())}
                  className="text-slate-600 hover:underline dark:text-slate-400"
                >
                  {tr.batch.selectNone}
                </button>
                <button
                  type="button"
                  disabled={checkingSizes || activeUrls.length === 0}
                  onClick={() => void handleCheckSizes()}
                  className="inline-flex items-center gap-1 rounded border border-sky-500 px-2 py-0.5 text-[11px] font-medium text-sky-700 hover:bg-sky-50 disabled:opacity-50 dark:text-sky-300"
                >
                  {checkingSizes && <Loader2 className="h-3 w-3 animate-spin" />}
                  {checkingSizes ? tr.batch.checkingSizes : tr.batch.checkSizes}
                </button>
              </div>
            </div>
            <div className="max-h-56 overflow-y-auto rounded border border-slate-200 bg-slate-50 text-[11px] dark:border-slate-700 dark:bg-slate-800">
              {activeUrls.length === 0 ? (
                <div className="py-6 text-center text-slate-400">
                  {tr.batch.emptyPreview}
                </div>
              ) : (
                <table className="w-full text-left">
                  <tbody>
                    {activeUrls.map((u) => {
                      const probe = probeMap[u];
                      return (
                        <tr
                          key={u}
                          onClick={() => toggleUrl(u)}
                          className="cursor-pointer border-t border-slate-200/70 hover:bg-sky-50 dark:border-slate-700/70 dark:hover:bg-slate-700/60"
                        >
                          <td className="w-7 px-2 py-1">
                            <input
                              type="checkbox"
                              checked={selectedSet.has(u)}
                              onChange={() => {}}
                            />
                          </td>
                          <td className="max-w-[340px] truncate px-2 py-1 font-mono text-slate-700 dark:text-slate-200">
                            {u}
                          </td>
                          <td className="w-24 px-2 py-1 text-right tabular-nums text-slate-600 dark:text-slate-300">
                            {probe
                              ? probe.reachable
                                ? formatBytes(probe.total_size ?? null)
                                : "Error"
                              : ""}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            onClick={closeDialog}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {tr.common.cancel}
          </button>
          <button
            type="button"
            disabled={submitting || chosenUrls.length === 0}
            onClick={() => void handleSubmit(false)}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {tr.batch.addAllQueue}
          </button>
          <button
            type="button"
            disabled={submitting || chosenUrls.length === 0}
            onClick={() => void handleSubmit(true)}
            className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            {tr.batch.addStartQueue}
          </button>
        </div>
      </div>
    </div>
  );
};
