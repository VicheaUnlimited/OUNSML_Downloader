import React, { useCallback, useEffect, useMemo, useState } from "react";
import { X, Globe, Loader2, FolderTree, List, Save, Trash2 } from "lucide-react";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import type { GrabbedLink, GrabberProject } from "../types/download";
import { formatBytes } from "../utils/format";

function computePreservedFolderDest(baseDir: string, linkUrl: string): string {
  try {
    const u = new URL(linkUrl);
    const segments = u.pathname
      .split("/")
      .slice(0, -1)
      .map((s) => s.replace(/[<>:"/\\|?*]/g, "_").trim())
      .filter(Boolean);
    const sep = baseDir.includes("\\") ? "\\" : "/";
    const hostClean = u.hostname.replace(/[<>:"/\\|?*]/g, "_");
    const rel = [hostClean, ...segments].join(sep);
    return `${baseDir.replace(/[/\\]+$/, "")}${sep}${rel}`;
  } catch {
    return baseDir;
  }
}

function getLinkFolderGroup(linkUrl: string): string {
  try {
    const u = new URL(linkUrl);
    const dir = u.pathname.split("/").slice(0, -1).join("/") || "/";
    return `${u.hostname}${dir}`;
  } catch {
    return "/";
  }
}

const PRESETS: Record<string, string[]> = {
  "Archives & Programs": ["zip", "rar", "7z", "tar", "gz", "iso", "exe", "msi", "dmg"],
  "Video & Audio": ["mp4", "mkv", "webm", "mov", "avi", "mp3", "flac", "wav"],
  Documents: ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "epub"],
  "All Links": [],
};

export const GrabberDialog: React.FC = () => {
  const {
    showGrabberDialog,
    setShowGrabberDialog,
    grabberInitialUrl,
    setGrabberInitialUrl,
    scanSiteLinks,
    addBatchDownloads,
    startQueueNow,
    queues,
    settings,
    grabberProjects,
    upsertGrabberProject,
    deleteGrabberProject,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const [url, setUrl] = useState("https://");
  const [depth, setDepth] = useState(1);
  const [sameDomainOnly, setSameDomainOnly] = useState(true);
  const [preserveFolderStructure, setPreserveFolderStructure] = useState(false);
  const [viewMode, setViewMode] = useState<"flat" | "grouped">("flat");
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [projectName, setProjectName] = useState("");
  const [preset, setPreset] = useState("Archives & Programs");
  const [customExts, setCustomExts] = useState("");
  const [minSizeKb, setMinSizeKb] = useState("");
  const [maxSizeKb, setMaxSizeKb] = useState("");
  const [queueId, setQueueId] = useState("default");
  const [scanning, setScanning] = useState(false);
  const [links, setLinks] = useState<GrabbedLink[]>([]);
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const runScanForUrl = useCallback(
    async (targetUrl: string, overridePreset?: string) => {
      setError(null);
      setScanning(true);
      try {
        const chosenPreset = overridePreset ?? preset;
        const exts = customExts.trim()
          ? customExts
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : PRESETS[chosenPreset] ?? [];
        const found = await scanSiteLinks(targetUrl.trim(), depth, sameDomainOnly, exts);
        setLinks(found);
        setSelectedUrls(new Set(found.map((l) => l.url)));
      } catch (e) {
        setError(String(e));
      } finally {
        setScanning(false);
      }
    },
    [customExts, depth, preset, sameDomainOnly, scanSiteLinks]
  );

  useEffect(() => {
    if (showGrabberDialog && grabberInitialUrl) {
      setUrl(grabberInitialUrl);
      setPreset("All Links");
      setGrabberInitialUrl(null);
      void runScanForUrl(grabberInitialUrl, "All Links");
    }
  }, [grabberInitialUrl, runScanForUrl, setGrabberInitialUrl, showGrabberDialog]);

  const filteredLinks = useMemo(() => {
    const minBytes = minSizeKb.trim() ? Number(minSizeKb) * 1024 : null;
    const maxBytes = maxSizeKb.trim() ? Number(maxSizeKb) * 1024 : null;
    return links.filter((item) => {
      if (minBytes != null && !Number.isNaN(minBytes) && minBytes > 0) {
        if (item.size_bytes == null || item.size_bytes < minBytes) return false;
      }
      if (maxBytes != null && !Number.isNaN(maxBytes) && maxBytes > 0) {
        if (item.size_bytes != null && item.size_bytes > maxBytes) return false;
      }
      return true;
    });
  }, [links, minSizeKb, maxSizeKb]);

  const groupedLinks = useMemo(() => {
    const map = new Map<string, GrabbedLink[]>();
    for (const item of filteredLinks) {
      const grp = getLinkFolderGroup(item.url);
      const list = map.get(grp) ?? [];
      list.push(item);
      map.set(grp, list);
    }
    return Array.from(map.entries());
  }, [filteredLinks]);

  const handleLoadProject = (pid: string) => {
    setSelectedProjectId(pid);
    const proj = grabberProjects.find((p) => p.id === pid);
    if (!proj) return;
    setProjectName(proj.name);
    setUrl(proj.root_url);
    setDepth(proj.max_depth);
    setSameDomainOnly(proj.same_domain_only);
    setPreset(proj.preset || "All Links");
    setCustomExts(proj.custom_extensions);
    setPreserveFolderStructure(proj.preserve_folder_structure);
  };

  const handleSaveProject = async () => {
    const name = projectName.trim() || url.trim();
    if (!name || !url.trim()) return;
    const proj: GrabberProject = {
      id: selectedProjectId || `proj_${Date.now()}`,
      name,
      root_url: url.trim(),
      max_depth: depth,
      same_domain_only: sameDomainOnly,
      preset,
      custom_extensions: customExts,
      preserve_folder_structure: preserveFolderStructure,
      updated_at: Math.floor(Date.now() / 1000),
    };
    const saved = await upsertGrabberProject(proj);
    setSelectedProjectId(saved.id);
    setProjectName(saved.name);
  };

  const handleDeleteProject = async () => {
    if (!selectedProjectId) return;
    await deleteGrabberProject(selectedProjectId);
    setSelectedProjectId("");
    setProjectName("");
  };

  if (!showGrabberDialog) return null;

  const handleScan = async () => {
    await runScanForUrl(url);
  };

  const toggleUrl = (u: string) => {
    const next = new Set(selectedUrls);
    if (next.has(u)) next.delete(u);
    else next.add(u);
    setSelectedUrls(next);
  };

  const toggleGroup = (items: GrabbedLink[]) => {
    const allChecked = items.every((i) => selectedUrls.has(i.url));
    const next = new Set(selectedUrls);
    for (const item of items) {
      if (allChecked) next.delete(item.url);
      else next.add(item.url);
    }
    setSelectedUrls(next);
  };

  const handleDownloadSelected = async (startNow: boolean) => {
    const chosen = filteredLinks.filter((l) => selectedUrls.has(l.url));
    if (chosen.length === 0) return;
    const baseDir = settings?.default_download_dir || "";
    await addBatchDownloads(
      chosen.map((item) => ({
        url: item.url,
        filename: item.filename,
        dest_dir:
          preserveFolderStructure && baseDir
            ? computePreservedFolderDest(baseDir, item.url)
            : null,
        category: item.category,
        headers: null,
        incognito: false,
        max_connections: null,
        speed_limit_bps: null,
        expected_checksum_algo: null,
        expected_checksum_hex: null,
        queue_id: queueId,
        start_immediately: false,
      }))
    );
    if (startNow) {
      await startQueueNow(queueId);
    }
    setShowGrabberDialog(false);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-4">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-sky-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {tr.grabber.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setShowGrabberDialog(false)}
            className="rounded p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto p-4 text-xs">
          {error && (
            <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-800/70">
            <span className="font-medium text-slate-600 dark:text-slate-300">
              {tr.grabber.projectsLabel}:
            </span>
            <select
              value={selectedProjectId}
              onChange={(e) => handleLoadProject(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-800"
            >
              <option value="">-- New Project --</option>
              {grabberProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              placeholder={tr.grabber.projectNamePlaceholder}
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              className="min-w-[140px] flex-1 rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-800"
            />
            <button
              type="button"
              onClick={() => void handleSaveProject()}
              className="inline-flex items-center gap-1 rounded border border-sky-500 px-2.5 py-1 font-medium text-sky-700 hover:bg-sky-50 dark:text-sky-300"
            >
              <Save className="h-3.5 w-3.5" />
              {tr.grabber.saveProject}
            </button>
            {selectedProjectId && (
              <button
                type="button"
                onClick={() => void handleDeleteProject()}
                className="inline-flex items-center gap-1 rounded border border-rose-300 px-2 py-1 font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex gap-2">
            <input
              type="url"
              placeholder="https://example.com/downloads/"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="flex-1 rounded border border-slate-300 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleScan()}
              className="flex items-center gap-1.5 rounded bg-sky-600 px-3.5 py-1.5 font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
            >
              {scanning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {tr.grabber.scanPage}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-3 rounded border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-800">
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.grabber.presetLabel}
              </label>
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1"
              >
                {Object.keys(PRESETS).map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.grabber.customExts}
              </label>
              <input
                type="text"
                placeholder="pdf, zip, mp4"
                value={customExts}
                onChange={(e) => setCustomExts(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1"
              />
            </div>
            <div className="flex flex-col justify-between">
              <div className="flex items-center gap-2">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {tr.grabber.depth}
                </span>
                <select
                  value={depth}
                  onChange={(e) => setDepth(Number(e.target.value))}
                  className="rounded border border-slate-300 bg-white px-2 py-0.5"
                >
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                </select>
              </div>
              <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={sameDomainOnly}
                  onChange={(e) => setSameDomainOnly(e.target.checked)}
                />
                {tr.grabber.sameDomain}
              </label>
              <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={preserveFolderStructure}
                  onChange={(e) => setPreserveFolderStructure(e.target.checked)}
                />
                {tr.grabber.preserveFolders}
              </label>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.grabber.minSizeKb}
              </label>
              <input
                type="number"
                min={0}
                placeholder="0"
                value={minSizeKb}
                onChange={(e) => setMinSizeKb(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.grabber.maxSizeKb}
              </label>
              <input
                type="number"
                min={0}
                placeholder="Unlimited"
                value={maxSizeKb}
                onChange={(e) => setMaxSizeKb(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1"
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {tr.grabber.discoveredLinks} ({selectedUrls.size} / {filteredLinks.length})
              </span>
              {filteredLinks.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setViewMode("flat")}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${viewMode === "flat" ? "bg-sky-600 text-white" : "text-slate-600 dark:text-slate-300"}`}
                  >
                    <List className="h-3 w-3" />
                    {tr.grabber.viewFlat}
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("grouped")}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${viewMode === "grouped" ? "bg-sky-600 text-white" : "text-slate-600 dark:text-slate-300"}`}
                  >
                    <FolderTree className="h-3 w-3" />
                    {tr.grabber.viewGrouped}
                  </button>
                  <span className="text-slate-300">|</span>
                  <button
                    type="button"
                    onClick={() => setSelectedUrls(new Set(filteredLinks.map((l) => l.url)))}
                    className="text-sky-700 hover:underline dark:text-sky-400"
                  >
                    {tr.grabber.selectAll}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedUrls(new Set())}
                    className="text-slate-600 hover:underline dark:text-slate-400"
                  >
                    {tr.grabber.clear}
                  </button>
                </div>
              )}
            </div>

            <div className="max-h-64 overflow-y-auto rounded border border-slate-200 dark:border-slate-700">
              {filteredLinks.length === 0 ? (
                <div className="py-10 text-center text-slate-400">
                  {tr.grabber.emptyHint}
                </div>
              ) : (
                <table className="w-full text-left text-[11px]">
                  <thead className="sticky top-0 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    <tr>
                      <th className="w-8 px-2 py-1.5" />
                      <th className="px-2 py-1.5">{tr.columns.fileName}</th>
                      <th className="w-24 px-2 py-1.5">{tr.confirm.category}</th>
                      <th className="w-20 px-2 py-1.5">{tr.grabber.sizeCol}</th>
                      <th className="px-2 py-1.5">URL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewMode === "grouped"
                      ? groupedLinks.map(([folder, items]) => {
                          const allChecked = items.every((i) => selectedUrls.has(i.url));
                          return (
                            <React.Fragment key={folder}>
                              <tr
                                onClick={() => toggleGroup(items)}
                                className="cursor-pointer border-t border-slate-200 bg-slate-100/80 font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                              >
                                <td className="px-2 py-1">
                                  <input
                                    type="checkbox"
                                    checked={allChecked}
                                    onChange={() => {}}
                                  />
                                </td>
                                <td colSpan={4} className="px-2 py-1 font-mono text-[11px]">
                                  /{folder} ({items.length})
                                </td>
                              </tr>
                              {items.map((item) => (
                                <tr
                                  key={item.url}
                                  onClick={() => toggleUrl(item.url)}
                                  className="cursor-pointer border-t border-slate-100 hover:bg-sky-50 dark:border-slate-800 dark:hover:bg-slate-800"
                                >
                                  <td className="px-2 py-1 pl-5">
                                    <input
                                      type="checkbox"
                                      checked={selectedUrls.has(item.url)}
                                      onChange={() => {}}
                                    />
                                  </td>
                                  <td className="max-w-[160px] truncate px-2 py-1 font-medium text-slate-800 dark:text-slate-100">
                                    {item.filename}
                                  </td>
                                  <td className="px-2 py-1 text-slate-600 dark:text-slate-300">
                                    {item.category}
                                  </td>
                                  <td className="px-2 py-1 text-slate-600 tabular-nums dark:text-slate-300">
                                    {formatBytes(item.size_bytes ?? null)}
                                  </td>
                                  <td className="max-w-[220px] truncate px-2 py-1 font-mono text-slate-500 dark:text-slate-400">
                                    {item.url}
                                  </td>
                                </tr>
                              ))}
                            </React.Fragment>
                          );
                        })
                      : filteredLinks.map((item) => (
                          <tr
                            key={item.url}
                            onClick={() => toggleUrl(item.url)}
                            className="cursor-pointer border-t border-slate-100 hover:bg-sky-50 dark:border-slate-800 dark:hover:bg-slate-800"
                          >
                            <td className="px-2 py-1">
                              <input
                                type="checkbox"
                                checked={selectedUrls.has(item.url)}
                                onChange={() => {}}
                              />
                            </td>
                            <td className="max-w-[160px] truncate px-2 py-1 font-medium text-slate-800 dark:text-slate-100">
                              {item.filename}
                            </td>
                            <td className="px-2 py-1 text-slate-600 dark:text-slate-300">
                              {item.category}
                            </td>
                            <td className="px-2 py-1 text-slate-600 tabular-nums dark:text-slate-300">
                              {formatBytes(item.size_bytes ?? null)}
                            </td>
                            <td className="max-w-[220px] truncate px-2 py-1 font-mono text-slate-500 dark:text-slate-400">
                              {item.url}
                            </td>
                          </tr>
                        ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-200">
              {tr.common.queue}:
            </span>
            <select
              value={queueId}
              onChange={(e) => setQueueId(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1"
            >
              {queues.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowGrabberDialog(false)}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
            >
              {tr.common.cancel}
            </button>
            <button
              type="button"
              disabled={selectedUrls.size === 0}
              onClick={() => void handleDownloadSelected(false)}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
            >
              {tr.grabber.addQueue}
            </button>
            <button
              type="button"
              disabled={selectedUrls.size === 0}
              onClick={() => void handleDownloadSelected(true)}
              className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
            >
              {tr.grabber.downloadSelected}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
