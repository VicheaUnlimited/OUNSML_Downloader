import React, { useState } from "react";
import { X, FolderSearch } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import type { ChecksumAlgo } from "../types/download";

export const AddUrlDialog: React.FC = () => {
  const { showAddUrl, setShowAddUrl, settings, queues, addDownload } =
    useDownloadStore();

  const tr = getTranslations(settings?.language);
  const [url, setUrl] = useState("");
  const [filename, setFilename] = useState("");
  const [destDir, setDestDir] = useState("");
  const [connections, setConnections] = useState<number>(
    settings?.default_connections ?? 16
  );
  const [speedLimitKb, setSpeedLimitKb] = useState("");
  const [checksumAlgo, setChecksumAlgo] = useState<ChecksumAlgo>("sha256");
  const [checksumHex, setChecksumHex] = useState("");
  const [queueId, setQueueId] = useState("default");
  const [headersText, setHeadersText] = useState("");
  const [mirrorsText, setMirrorsText] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!showAddUrl) return null;

  const effectiveDestDir = destDir || settings?.default_download_dir || "";

  const handleBrowse = async () => {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        defaultPath: effectiveDestDir || undefined,
      });
      if (typeof selected === "string") {
        setDestDir(selected);
      }
    } catch {
      // Ignore outside Tauri runtime
    }
  };

  const handlePickTorrent = async () => {
    try {
      const picked = await openDialog({
        directory: false,
        multiple: false,
        filters: [{ name: "BitTorrent File", extensions: ["torrent"] }],
      });
      if (typeof picked === "string") {
        const norm = picked.replace(/\\/g, "/");
        const uri = norm.startsWith("/")
          ? `file://${encodeURI(norm)}`
          : `file:///${encodeURI(norm)}`;
        setUrl(uri);
        setError(null);
      }
    } catch {
      // Ignore outside Tauri runtime
    }
  };

  const handleSubmit = async (startImmediately: boolean) => {
    setError(null);
    const trimmed = url.trim();
    const lower = trimmed.toLowerCase();
    const isTorrentFile = lower.startsWith("file://") && lower.endsWith(".torrent");
    if (
      !lower.startsWith("http://") &&
      !lower.startsWith("https://") &&
      !lower.startsWith("ftp://") &&
      !lower.startsWith("magnet:") &&
      !isTorrentFile
    ) {
      setError("Please enter a valid http://, https://, ftp://, magnet:, or .torrent file.");
      return;
    }

    const parsedHeaders: Record<string, string> = {};
    for (const line of headersText.split("\n")) {
      const idx = line.indexOf(":");
      if (idx > 0) {
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k) parsedHeaders[k] = v;
      }
    }

    const speedNum = Number(speedLimitKb);
    const speedBps =
      speedLimitKb.trim() && !Number.isNaN(speedNum) && speedNum > 0
        ? Math.round(speedNum * 1024)
        : null;

    setSubmitting(true);
    try {
      const mirrors = mirrorsText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(
          (s) =>
            s.startsWith("http://") ||
            s.startsWith("https://") ||
            s.startsWith("ftp://")
        );

      await addDownload({
        url: trimmed,
        filename: filename.trim() || null,
        dest_dir: effectiveDestDir || null,
        category: null,
        headers: Object.keys(parsedHeaders).length > 0 ? parsedHeaders : null,
        incognito: false,
        max_connections: connections,
        speed_limit_bps: speedBps,
        expected_checksum_algo: checksumHex.trim() ? checksumAlgo : null,
        expected_checksum_hex: checksumHex.trim() || null,
        queue_id: queueId,
        start_immediately: startImmediately,
        mirrors,
        description: description.trim() || null,
      });
      setUrl("");
      setFilename("");
      setChecksumHex("");
      setHeadersText("");
      setMirrorsText("");
      setDescription("");
      setShowAddUrl(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-4">
      <div className="w-full max-w-lg overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {tr.addUrl.title}
          </h2>
          <button
            type="button"
            onClick={() => setShowAddUrl(false)}
            className="rounded p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-4 text-xs">
          {error && (
            <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.addUrl.urlLabel}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                autoFocus
                placeholder="https://..., ftp://..., or magnet:?xt=..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="flex-1 rounded border border-slate-300 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800"
              />
              <button
                type="button"
                onClick={() => void handlePickTorrent()}
                className="shrink-0 rounded border border-slate-300 bg-slate-100 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-200 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
              >
                .torrent
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.addUrl.saveAs}
              </label>
              <input
                type="text"
                placeholder={tr.addUrl.autoDetect}
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.common.queue}
              </label>
              <select
                value={queueId}
                onChange={(e) => setQueueId(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 focus:border-sky-500 focus:outline-none"
              >
                {queues.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.addUrl.saveTo}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={effectiveDestDir}
                onChange={(e) => setDestDir(e.target.value)}
                className="flex-1 rounded border border-slate-300 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none"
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

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.addUrl.connections}
              </label>
              <input
                type="number"
                min={1}
                max={32}
                value={connections}
                onChange={(e) =>
                  setConnections(Math.max(1, Math.min(32, Number(e.target.value) || 8)))
                }
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.addUrl.speedLimit}
              </label>
              <input
                type="number"
                min={0}
                placeholder={tr.common.unlimited}
                value={speedLimitKb}
                onChange={(e) => setSpeedLimitKb(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.addUrl.expectedChecksum}
            </label>
            <div className="flex gap-2">
              <select
                value={checksumAlgo}
                onChange={(e) => setChecksumAlgo(e.target.value as ChecksumAlgo)}
                className="w-28 rounded border border-slate-300 bg-white px-2 py-1.5"
              >
                <option value="sha256">SHA-256</option>
                <option value="md5">MD5</option>
              </select>
              <input
                type="text"
                placeholder="Hex digest"
                value={checksumHex}
                onChange={(e) => setChecksumHex(e.target.value)}
                className="flex-1 rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.addUrl.descriptionLabel}
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.addUrl.customHeaders}
              </label>
              <textarea
                rows={2}
                placeholder="Referer: https://example.com/"
                value={headersText}
                onChange={(e) => setHeadersText(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] focus:border-sky-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.addUrl.mirrorsLabel}
              </label>
              <textarea
                rows={2}
                placeholder={tr.addUrl.mirrorsPlaceholder}
                value={mirrorsText}
                onChange={(e) => setMirrorsText(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] focus:border-sky-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setShowAddUrl(false)}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {tr.common.cancel}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSubmit(false)}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {tr.addUrl.downloadLater}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSubmit(true)}
            className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            {tr.addUrl.startDownload}
          </button>
        </div>
      </div>
    </div>
  );
};
