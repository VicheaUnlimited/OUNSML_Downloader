import React, { useEffect, useMemo, useState } from "react";
import {
  X,
  FolderSearch,
  Loader2,
  ShieldCheck,
  FileArchive,
  FileText,
  Music,
  Film,
  Package,
  File as FileIcon,
  AlertTriangle,
  Archive,
  Download,
  Check,
} from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import type {
  Category,
  DuplicateCheckResult,
  HlsVariant,
  ZipEntryPreview,
} from "../types/download";
import { formatBytes } from "../utils/format";

interface DownloadConfirmDialogProps {
  standalone?: boolean;
  onStandaloneClose?: () => void;
}

const CATEGORIES: Category[] = [
  "Compressed",
  "Documents",
  "Music",
  "Programs",
  "Video",
  "General",
];

const FALLBACK_VIDEO_VARIANTS: HlsVariant[] = [
  {
    url: "bestvideo+bestaudio/best",
    bandwidth: 0,
    resolution: "Best",
    codecs: "mp4+m4a",
    name: "Best Quality (4K/HD + Audio)",
    audio_url: null,
  },
  {
    url: "bestvideo[height=2160][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=2160]+bestaudio/bestvideo[height<=2160]+bestaudio/best[height<=2160]",
    bandwidth: 0,
    resolution: "2160p",
    codecs: "mp4+m4a",
    name: "2160p 4K Ultra HD (MP4 + Audio)",
    audio_url: null,
  },
  {
    url: "bestvideo[height=1440][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=1440]+bestaudio/bestvideo[height<=1440]+bestaudio/best[height<=1440]",
    bandwidth: 0,
    resolution: "1440p",
    codecs: "mp4+m4a",
    name: "1440p 2K QHD (MP4 + Audio)",
    audio_url: null,
  },
  {
    url: "bestvideo[height=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=1080]+bestaudio/bestvideo[height<=1080]+bestaudio/best[height<=1080]",
    bandwidth: 0,
    resolution: "1080p",
    codecs: "mp4+m4a",
    name: "1080p Full HD (MP4 + Audio)",
    audio_url: null,
  },
  {
    url: "bestvideo[height=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=720]+bestaudio/bestvideo[height<=720]+bestaudio/best[height<=720]",
    bandwidth: 0,
    resolution: "720p",
    codecs: "mp4+m4a",
    name: "720p HD (MP4 + Audio)",
    audio_url: null,
  },
  {
    url: "bestvideo[height=480][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=480]+bestaudio/bestvideo[height<=480]+bestaudio/best[height<=480]",
    bandwidth: 0,
    resolution: "480p",
    codecs: "mp4+m4a",
    name: "480p SD (MP4 + Audio)",
    audio_url: null,
  },
  {
    url: "bestvideo[height=360][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=360]+bestaudio/bestvideo[height<=360]+bestaudio/best[height<=360]",
    bandwidth: 0,
    resolution: "360p",
    codecs: "mp4+m4a",
    name: "360p SD (MP4 + Audio)",
    audio_url: null,
  },
  {
    url: "idm:audio:mp3",
    bandwidth: 0,
    resolution: "Audio",
    codecs: "mp3",
    name: "Audio Only (MP3)",
    audio_url: null,
  },
  {
    url: "bestaudio[ext=m4a]/bestaudio",
    bandwidth: 0,
    resolution: "Audio",
    codecs: "m4a",
    name: "Audio Only (M4A)",
    audio_url: null,
  },
];

function isClientVideoSiteUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    const path = u.pathname.toLowerCase();
    if (host === "youtu.be" || host.endsWith(".youtu.be")) return path.length > 1;
    if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtube-nocookie.com") {
      return (
        (path === "/watch" && Boolean(u.searchParams.get("v"))) ||
        path.startsWith("/shorts/") ||
        path.startsWith("/live/") ||
        path.startsWith("/embed/") ||
        path.startsWith("/v/")
      );
    }
    return (
      host.includes("vimeo.com") ||
      host.includes("dailymotion.com") ||
      host.includes("tiktok.com") ||
      host.includes("twitch.tv") ||
      host === "fb.watch" ||
      (host.includes("facebook.com") &&
        (path.includes("/watch") || path.includes("/videos/") || path.includes("/reel/")))
    );
  } catch {
    return false;
  }
}

function replaceExtForVariant(name: string, variant?: HlsVariant): string {
  const base = name.trim() || "download";
  if (!variant) return base;
  const targetExt =
    variant.resolution === "Audio"
      ? variant.codecs === "mp3"
        ? ".mp3"
        : ".m4a"
      : ".mp4";
  if (/\.(mp4|mkv|webm|m4a|mp3|ts)$/i.test(base)) {
    return base.replace(/\.(mp4|mkv|webm|m4a|mp3|ts)$/i, targetExt);
  }
  return `${base}${targetExt}`;
}

function isAudioFormatSpec(spec?: string | null): boolean {
  if (!spec) return false;
  const lower = spec.toLowerCase();
  return lower.startsWith("idm:audio:") || (lower.includes("bestaudio") && !lower.includes("+"));
}

function findPreferredVariant(
  variants: HlsVariant[],
  requestedFormat?: string | null
): HlsVariant | undefined {
  if (!requestedFormat) return undefined;
  const exact = variants.find((v) => v.url === requestedFormat);
  if (exact) return exact;
  if (isAudioFormatSpec(requestedFormat)) {
    const wantMp3 = requestedFormat.toLowerCase().includes("mp3");
    return (
      variants.find(
        (v) => v.resolution === "Audio" && (wantMp3 ? v.codecs === "mp3" : v.codecs !== "mp3")
      ) ?? variants.find((v) => v.resolution === "Audio")
    );
  }
  const heightMatch = requestedFormat.match(/height<=?(\d+)/);
  if (heightMatch) {
    const wantedH = Number(heightMatch[1]);
    const parsed = variants
      .filter((v) => v.resolution !== "Audio")
      .map((v) => {
        const m = v.resolution?.match(/(\d+)p/);
        return { v, h: m ? Number(m[1]) : 0 };
      })
      .sort((a, b) => b.h - a.h);
    return parsed.find((x) => x.h > 0 && x.h <= wantedH)?.v;
  }
  return undefined;
}

function computeCategoryDir(
  baseDir: string,
  useSubfolders: boolean,
  customMap: Record<string, string>,
  category: Category,
  customCatId?: string,
  customCategories?: { id: string; name: string; save_dir?: string | null }[]
): string {
  if (customCatId && customCategories) {
    const found = customCategories.find((c) => c.id === customCatId);
    if (found?.save_dir?.trim()) return found.save_dir;
    if (found && useSubfolders) {
      const sep = baseDir.includes("\\") ? "\\" : "/";
      return `${baseDir.replace(/[/\\]+$/, "")}${sep}${found.name}`;
    }
  }
  if (customMap[category]?.trim()) return customMap[category];
  if (useSubfolders && category !== "General") {
    const sep = baseDir.includes("\\") ? "\\" : "/";
    return `${baseDir.replace(/[/\\]+$/, "")}${sep}${category}`;
  }
  return baseDir;
}

function renderCategoryIcon(category: Category) {
  const cls = "h-9 w-9 text-sky-600 dark:text-sky-400";
  switch (category) {
    case "Compressed":
      return <FileArchive className={cls} />;
    case "Documents":
      return <FileText className={cls} />;
    case "Music":
      return <Music className={cls} />;
    case "Programs":
      return <Package className={cls} />;
    case "Video":
      return <Film className={cls} />;
    case "General":
    default:
      return <FileIcon className={cls} />;
  }
}

export const DownloadConfirmDialog: React.FC<DownloadConfirmDialogProps> = ({
  standalone = false,
  onStandaloneClose,
}) => {
  const {
    pendingConfirmRequest,
    setPendingConfirmRequest,
    settings,
    queues,
    probeUrlPreview,
    addDownload,
    checkDuplicateOrExists,
    previewRemoteZip,
    downloadZipEntry,
    openFile,
    openDetail,
    installVideoTools,
    installingVideoTools,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const [filename, setFilename] = useState("");
  const [category, setCategory] = useState<Category>("General");
  const [customCategoryId, setCustomCategoryId] = useState("");
  const [destDir, setDestDir] = useState("");
  const [description, setDescription] = useState("");
  const [queueId, setQueueId] = useState("default");
  const [connections, setConnections] = useState(16);
  const [probing, setProbing] = useState(false);
  const [totalSize, setTotalSize] = useState<number | null>(null);
  const [supportsRanges, setSupportsRanges] = useState<boolean | null>(null);
  const [isVideoPage, setIsVideoPage] = useState(false);
  const [videoToolsReady, setVideoToolsReady] = useState(true);
  const [hlsVariants, setHlsVariants] = useState<HlsVariant[]>([]);
  const [mediaMode, setMediaMode] = useState<"video" | "audio">("video");
  const [selectedVariantUrl, setSelectedVariantUrl] = useState("");
  const userTouchedFormatRef = React.useRef(false);
  const [onCompleteOpenFile, setOnCompleteOpenFile] = useState(false);
  const [onCompleteOpenFolder, setOnCompleteOpenFolder] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promptModal, setPromptModal] = useState<{
    kind: "duplicate" | "exists";
    info: DuplicateCheckResult;
    startImmediately: boolean;
  } | null>(null);
  const [showZipModal, setShowZipModal] = useState(false);
  const [zipLoading, setZipLoading] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const [zipEntries, setZipEntries] = useState<ZipEntryPreview[]>([]);
  const [extractingIdx, setExtractingIdx] = useState<number | null>(null);
  const [extractedIdxSet, setExtractedIdxSet] = useState<Set<number>>(new Set());

  const handleDismiss = () => {
    setPendingConfirmRequest(null);
    onStandaloneClose?.();
  };

  useEffect(() => {
    if (!standalone) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        e.preventDefault();
        setPendingConfirmRequest(null);
        onStandaloneClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [standalone, submitting, setPendingConfirmRequest, onStandaloneClose]);

  const applyVariantUiUpdates = (variant: HlsVariant | undefined, updateName = true) => {
    if (!variant) return;
    userTouchedFormatRef.current = true;
    setSelectedVariantUrl(variant.url);
    if (variant.bandwidth > 10_000) {
      setTotalSize(variant.bandwidth);
    }
    const targetCat: Category = variant.resolution === "Audio" ? "Music" : "Video";
    setCategory(targetCat);
    if (settings) {
      setDestDir(
        computeCategoryDir(
          settings.default_download_dir,
          settings.use_category_subfolders,
          settings.category_dirs,
          targetCat
        )
      );
    }
    if (updateName) {
      setFilename((prev) => replaceExtForVariant(prev, variant));
    }
  };

  const applyProbeSuccess = (
    preview: Awaited<ReturnType<typeof probeUrlPreview>>,
    looksLikeVideo: boolean
  ) => {
    const vid = Boolean(preview.is_video_page) || looksLikeVideo;
    setIsVideoPage(vid);
    setVideoToolsReady(vid ? Boolean(preview.video_tools_ready) : true);
    setSupportsRanges(preview.supports_ranges);
    const variants =
      preview.hls_variants && preview.hls_variants.length > 0
        ? preview.hls_variants
        : vid
          ? FALLBACK_VIDEO_VARIANTS
          : [];
    setHlsVariants(variants);

    if (userTouchedFormatRef.current) {
      const currentChosen =
        variants.find((v) => v.url === selectedVariantUrl) ?? variants[0];
      setFilename(replaceExtForVariant(preview.filename, currentChosen));
      return;
    }

    const requestedFormat = pendingConfirmRequest?.video_format ?? null;
    const preferred = findPreferredVariant(variants, requestedFormat);
    const firstVideo = variants.find((v) => v.resolution !== "Audio") ?? variants[0];
    const chosen = preferred ?? firstVideo;
    const chosenIsAudio = chosen
      ? chosen.resolution === "Audio"
      : isAudioFormatSpec(requestedFormat);

    const effectiveName = chosen
      ? replaceExtForVariant(preview.filename, chosen)
      : preview.filename;
    const effectiveCategory: Category = chosenIsAudio
      ? "Music"
      : (pendingConfirmRequest?.category ?? preview.category);

    setFilename(effectiveName);
    setCategory(effectiveCategory);
    const matchedCustom = (settings?.custom_categories ?? []).find((cc) => {
      const ext = effectiveName.split(".").pop()?.toLowerCase() ?? "";
      return ext && cc.extensions.some((e) => e.toLowerCase() === ext);
    });
    const nextCustomId = matchedCustom?.id ?? "";
    setCustomCategoryId(nextCustomId);
    if (settings && (nextCustomId || effectiveCategory !== preview.category)) {
      setDestDir(
        computeCategoryDir(
          settings.default_download_dir,
          settings.use_category_subfolders,
          settings.category_dirs,
          effectiveCategory,
          nextCustomId || undefined,
          settings.custom_categories
        )
      );
    } else {
      setDestDir(preview.suggested_dest_dir);
    }
    setTotalSize(
      chosen && chosen.bandwidth > 10_000
        ? chosen.bandwidth
        : (preview.total_size ?? null)
    );
    if (chosen) {
      setMediaMode(chosenIsAudio ? "audio" : "video");
      setSelectedVariantUrl(chosen.url);
    }
  };

  const applyProbeFailure = (err: unknown, looksLikeVideo: boolean) => {
    setError(String(err));
    if (looksLikeVideo) {
      setIsVideoPage(true);
      setHlsVariants(FALLBACK_VIDEO_VARIANTS);
      if (!userTouchedFormatRef.current) {
        const preferred =
          findPreferredVariant(FALLBACK_VIDEO_VARIANTS, pendingConfirmRequest?.video_format) ??
          FALLBACK_VIDEO_VARIANTS[0];
        setMediaMode(preferred.resolution === "Audio" ? "audio" : "video");
        setSelectedVariantUrl(preferred.url);
      }
    }
  };

  const runProbe = async () => {
    if (!pendingConfirmRequest) return;
    setError(null);
    setProbing(true);
    const looksLikeVideo = isClientVideoSiteUrl(pendingConfirmRequest.url);
    try {
      const preview = await probeUrlPreview(
        pendingConfirmRequest.url,
        pendingConfirmRequest.headers ?? null,
        pendingConfirmRequest.filename ?? null
      );
      applyProbeSuccess(preview, looksLikeVideo);
    } catch (e) {
      applyProbeFailure(e, looksLikeVideo);
    } finally {
      setProbing(false);
    }
  };

  useEffect(() => {
    if (!pendingConfirmRequest) return;
    let active = true;
    userTouchedFormatRef.current = false;
    const looksLikeVideo = isClientVideoSiteUrl(pendingConfirmRequest.url);
    const requestedFormat = pendingConfirmRequest.video_format ?? null;
    const initialPreferred = looksLikeVideo
      ? (findPreferredVariant(FALLBACK_VIDEO_VARIANTS, requestedFormat) ?? FALLBACK_VIDEO_VARIANTS[0])
      : undefined;
    const initialAudio = initialPreferred
      ? initialPreferred.resolution === "Audio"
      : isAudioFormatSpec(requestedFormat);
    const initialCat: Category =
      pendingConfirmRequest.category ?? (initialAudio ? "Music" : looksLikeVideo ? "Video" : "General");
    setError(null);
    setFilename(pendingConfirmRequest.filename ?? "");
    setCategory(initialCat);
    setCustomCategoryId(pendingConfirmRequest.custom_category ?? "");
    setDestDir(
      pendingConfirmRequest.dest_dir ??
      (settings
        ? computeCategoryDir(
          settings.default_download_dir,
          settings.use_category_subfolders,
          settings.category_dirs,
          initialCat,
          pendingConfirmRequest.custom_category ?? undefined,
          settings.custom_categories
        )
        : "")
    );
    setPromptModal(null);
    setShowZipModal(false);
    setZipEntries([]);
    setZipError(null);
    setExtractedIdxSet(new Set());
    setDescription(pendingConfirmRequest.description ?? "");
    setQueueId(pendingConfirmRequest.queue_id ?? "default");
    setConnections(
      pendingConfirmRequest.max_connections ?? settings?.default_connections ?? 16
    );
    setTotalSize(null);
    setSupportsRanges(null);
    setIsVideoPage(looksLikeVideo);
    setVideoToolsReady(true);
    setMediaMode(initialAudio ? "audio" : "video");
    setHlsVariants(looksLikeVideo ? FALLBACK_VIDEO_VARIANTS : []);
    setSelectedVariantUrl(initialPreferred ? initialPreferred.url : "");
    setOnCompleteOpenFile(Boolean(pendingConfirmRequest.on_complete_open_file));
    setOnCompleteOpenFolder(Boolean(pendingConfirmRequest.on_complete_open_folder));
    setProbing(true);

    void probeUrlPreview(
      pendingConfirmRequest.url,
      pendingConfirmRequest.headers ?? null,
      pendingConfirmRequest.filename ?? null
    )
      .then((preview) => {
        if (!active) return;
        applyProbeSuccess(preview, looksLikeVideo);
      })
      .catch((e) => {
        if (!active) return;
        applyProbeFailure(e, looksLikeVideo);
      })
      .finally(() => {
        if (active) setProbing(false);
      });

    return () => {
      active = false;
    };
  }, [pendingConfirmRequest, probeUrlPreview, settings]);

  const { videoVariants, audioVariants } = useMemo(() => {
    const videos = hlsVariants.filter((v) => v.resolution !== "Audio");
    const audios = hlsVariants.filter((v) => v.resolution === "Audio");
    return {
      videoVariants: videos,
      audioVariants:
        audios.length > 0
          ? audios
          : FALLBACK_VIDEO_VARIANTS.filter((v) => v.resolution === "Audio"),
    };
  }, [hlsVariants]);

  if (!pendingConfirmRequest) return null;

  const handleCategoryChange = (nextCat: Category) => {
    setCategory(nextCat);
    if (settings) {
      setDestDir(
        computeCategoryDir(
          settings.default_download_dir,
          settings.use_category_subfolders,
          settings.category_dirs,
          nextCat,
          customCategoryId || undefined,
          settings.custom_categories
        )
      );
    }
  };

  const handleCustomCategoryChange = (nextCustomId: string) => {
    setCustomCategoryId(nextCustomId);
    if (settings) {
      setDestDir(
        computeCategoryDir(
          settings.default_download_dir,
          settings.use_category_subfolders,
          settings.category_dirs,
          category,
          nextCustomId || undefined,
          settings.custom_categories
        )
      );
    }
  };

  const handleBrowse = async () => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        defaultPath: destDir || undefined,
      });
      if (typeof picked === "string") setDestDir(picked);
    } catch {
      // Ignore outside Tauri
    }
  };

  const submitAddDownload = async (
    startImmediately: boolean,
    overrideFilename?: string
  ) => {
    if (!pendingConfirmRequest) return;
    const effectiveName = (overrideFilename ?? filename).trim() || null;
    await addDownload({
      ...pendingConfirmRequest,
      url: isVideoPage
        ? pendingConfirmRequest.url
        : selectedVariantUrl || pendingConfirmRequest.url,
      video_format: isVideoPage ? selectedVariantUrl || null : null,
      filename: effectiveName,
      category,
      custom_category: customCategoryId || null,
      dest_dir: destDir.trim() || null,
      description: description.trim() || null,
      queue_id: queueId,
      max_connections: connections,
      start_immediately: startImmediately,
      on_complete_open_file: onCompleteOpenFile,
      on_complete_open_folder: onCompleteOpenFolder,
    });
    handleDismiss();
  };

  const handleConfirm = async (startImmediately: boolean) => {
    setSubmitting(true);
    setError(null);
    try {
      const targetUrl = isVideoPage
        ? pendingConfirmRequest.url
        : selectedVariantUrl || pendingConfirmRequest.url;
      const dup = await checkDuplicateOrExists(
        targetUrl,
        filename.trim() || null,
        destDir.trim() || null,
        category,
        customCategoryId || null
      ).catch(() => null);

      if (
        dup?.existing_url_task &&
        settings?.prompt_duplicate_url !== false
      ) {
        setPromptModal({ kind: "duplicate", info: dup, startImmediately });
        return;
      }

      if (
        dup?.disk_file_exists &&
        settings?.file_collision_policy === "ask"
      ) {
        setPromptModal({ kind: "exists", info: dup, startImmediately });
        return;
      }

      await submitAddDownload(startImmediately);
    } catch (e) {
      setError(String(e));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenZipPreview = async () => {
    setShowZipModal(true);
    if (zipEntries.length > 0 || zipLoading) return;
    setZipLoading(true);
    setZipError(null);
    try {
      const list = await previewRemoteZip(
        pendingConfirmRequest.url,
        pendingConfirmRequest.headers ?? null
      );
      setZipEntries(list.filter((item) => !item.is_dir));
      if (list.filter((item) => !item.is_dir).length === 0) {
        setZipError(tr.confirm.zipEmptyOrUnsupported);
      }
    } catch (e) {
      setZipError(String(e));
    } finally {
      setZipLoading(false);
    }
  };

  const handleExtractZipEntry = async (entry: ZipEntryPreview) => {
    setExtractingIdx(entry.index);
    setZipError(null);
    try {
      await downloadZipEntry(
        pendingConfirmRequest.url,
        pendingConfirmRequest.headers ?? null,
        entry,
        destDir.trim() || null
      );
      setExtractedIdxSet((prev) => new Set(prev).add(entry.index));
    } catch (e) {
      setZipError(String(e));
    } finally {
      setExtractingIdx(null);
    }
  };

  const isZipArchive =
    !isVideoPage &&
    (/\.zip($|[?#])/i.test(pendingConfirmRequest.url) || /\.zip$/i.test(filename));

  const activeModeVariants = mediaMode === "audio" ? audioVariants : videoVariants;

  const card = (
    <div
      className={
        standalone
          ? "flex h-screen w-screen flex-col overflow-hidden bg-white dark:bg-slate-900 select-none"
          : "w-full max-w-xl overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      }
    >
      {!standalone && (
        <div className="flex items-center justify-between border-b border-slate-200 bg-gradient-to-r from-sky-700 to-sky-600 px-4 py-2.5 text-white dark:border-slate-700">
          <h2 className="text-sm font-semibold">{tr.confirm.title}</h2>
          <button
            type="button"
            onClick={handleDismiss}
            className="rounded p-1 hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5 text-xs">
        {error && (
          <div className="rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200">
            {error}
          </div>
        )}

        <div className="flex gap-3">
          {/* Left Column */}
          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="font-medium text-slate-600 dark:text-slate-300">
                  URL
                </label>
                <div className="flex items-center gap-2">
                  {(pendingConfirmRequest.url.toLowerCase().startsWith("magnet:") ||
                    pendingConfirmRequest.url.toLowerCase().includes(".torrent")) && (
                      <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-900/50 dark:text-sky-300">
                        BitTorrent / Magnet
                      </span>
                    )}
                  {pendingConfirmRequest.headers?.Cookie && (
                    <span className="flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {tr.confirm.cookiesAttached}
                    </span>
                  )}
                </div>
              </div>
              <input
                type="text"
                readOnly
                value={pendingConfirmRequest.url}
                className="w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              />
            </div>

            {isVideoPage && hlsVariants.length > 0 && (
              <div className="rounded-md border border-sky-200 bg-sky-50/70 p-2 dark:border-sky-800 dark:bg-sky-950/30">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="font-semibold text-sky-900 dark:text-sky-200">
                    {tr.confirm.downloadType}
                  </span>
                  <div className="flex rounded border border-sky-300 bg-white p-0.5 dark:border-sky-700 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setMediaMode("video");
                        applyVariantUiUpdates(videoVariants[0] ?? hlsVariants[0]);
                      }}
                      className={`rounded px-2.5 py-0.5 text-[11px] font-semibold transition ${mediaMode === "video"
                          ? "bg-sky-600 text-white"
                          : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700"
                        }`}
                    >
                      {tr.confirm.typeVideo}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMediaMode("audio");
                        applyVariantUiUpdates(audioVariants[0]);
                      }}
                      className={`rounded px-2.5 py-0.5 text-[11px] font-semibold transition ${mediaMode === "audio"
                          ? "bg-sky-600 text-white"
                          : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700"
                        }`}
                    >
                      {tr.confirm.typeAudio}
                    </button>
                  </div>
                </div>

                <select
                  value={selectedVariantUrl}
                  onChange={(e) => {
                    const nextUrl = e.target.value;
                    const chosen = activeModeVariants.find((v) => v.url === nextUrl);
                    if (chosen) {
                      applyVariantUiUpdates(chosen);
                    } else {
                      setSelectedVariantUrl(nextUrl);
                    }
                  }}
                  className="w-full rounded border border-sky-300 bg-white px-2.5 py-1.5 font-medium text-slate-800 dark:border-sky-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {activeModeVariants.map((v) => (
                    <option key={v.url} value={v.url}>
                      {v.name}{" "}
                      {v.resolution &&
                        v.resolution !== "Audio" &&
                        !v.name.includes(v.resolution)
                        ? `[${v.resolution}]`
                        : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-1">
                <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                  {tr.confirm.category}
                </label>
                <select
                  value={category}
                  onChange={(e) => handleCategoryChange(e.target.value as Category)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                  {tr.confirm.fileName}
                </label>
                <input
                  type="text"
                  value={filename}
                  onChange={(e) => setFilename(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800"
                />
              </div>
            </div>

            {(settings?.custom_categories?.length ?? 0) > 0 && (
              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                  {tr.properties.customCategory}
                </label>
                <select
                  value={customCategoryId}
                  onChange={(e) => handleCustomCategoryChange(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                >
                  <option value="">{tr.properties.noneOption}</option>
                  {(settings?.custom_categories ?? []).map((cc) => (
                    <option key={cc.id} value={cc.id}>
                      {cc.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.confirm.saveAsFolder}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={destDir}
                  onChange={(e) => setDestDir(e.target.value)}
                  className="min-w-0 flex-1 rounded border border-slate-300 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800"
                />
                <button
                  type="button"
                  onClick={() => void handleBrowse()}
                  className="flex shrink-0 items-center gap-1 rounded border border-slate-300 bg-slate-100 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-200 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                  {tr.common.browse}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                {tr.confirm.description}
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800"
              />
            </div>
          </div>

          {/* Right Column */}
          <div className="flex w-36 shrink-0 flex-col justify-between rounded-md border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-800/80">
            <div className="flex flex-col items-center border-b border-slate-200 pb-2 text-center dark:border-slate-700">
              <div className="mb-1.5 flex h-12 w-12 items-center justify-center rounded-lg bg-sky-100/80 dark:bg-sky-900/40">
                {renderCategoryIcon(category)}
              </div>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {category}
              </span>
              <div className="mt-1 flex items-center justify-center gap-1 text-sm font-bold text-slate-900 dark:text-slate-100">
                {probing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-600" />
                    <span className="text-xs font-medium">{tr.confirm.probing}</span>
                  </>
                ) : (
                  <span>
                    {totalSize != null ? formatBytes(totalSize) : tr.confirm.unknownSize}
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-2 pt-2 text-[11px]">
              <div>
                <div className="text-slate-500 dark:text-slate-400">
                  {tr.confirm.resumeSupport}
                </div>
                <div
                  className={`font-semibold ${supportsRanges === true
                      ? "text-emerald-600 dark:text-emerald-400"
                      : supportsRanges === false
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-slate-700 dark:text-slate-200"
                    }`}
                >
                  {supportsRanges == null
                    ? "--"
                    : supportsRanges
                      ? tr.confirm.resumeYes
                      : tr.confirm.resumeNo}
                </div>
              </div>

              <div>
                <div className="text-slate-500 dark:text-slate-400">
                  {tr.confirm.connections}
                </div>
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={connections}
                  onChange={(e) =>
                    setConnections(Math.max(1, Math.min(32, Number(e.target.value) || 16)))
                  }
                  className="mt-0.5 h-6 w-full rounded border border-slate-300 bg-white px-2 text-xs dark:border-slate-600 dark:bg-slate-800"
                />
              </div>
            </div>
          </div>
        </div>

        {isVideoPage && !videoToolsReady && (
          <div className="flex flex-col gap-2 rounded border border-amber-300 bg-amber-50 p-2.5 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200">
            <span>{tr.confirm.videoToolsMissing}</span>
            <button
              type="button"
              disabled={installingVideoTools}
              onClick={() => {
                void installVideoTools().then(() => runProbe());
              }}
              className="flex w-fit items-center gap-1.5 rounded bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {installingVideoTools && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {installingVideoTools ? tr.confirm.installingTools : tr.confirm.installVideoToolsBtn}
            </button>
          </div>
        )}

        {!isVideoPage && hlsVariants.length > 0 && (
          <div>
            <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
              {tr.confirm.hlsQuality}
            </label>
            <select
              value={selectedVariantUrl}
              onChange={(e) => setSelectedVariantUrl(e.target.value)}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
            >
              <option value="">{tr.confirm.hlsDefaultBest}</option>
              {hlsVariants.map((v) => (
                <option key={v.url} value={v.url}>
                  {v.name}{" "}
                  {v.resolution && !v.name.includes(v.resolution)
                    ? `[${v.resolution}]`
                    : ""}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5 text-[11px] text-slate-700 dark:text-slate-300">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={onCompleteOpenFile}
                onChange={(e) => setOnCompleteOpenFile(e.target.checked)}
              />
              {tr.confirm.openOnComplete}
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={onCompleteOpenFolder}
                onChange={(e) => setOnCompleteOpenFolder(e.target.checked)}
              />
              {tr.confirm.openFolderOnComplete}
            </label>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-medium text-slate-700 dark:text-slate-200">
              {tr.common.queue}:
            </span>
            <select
              value={queueId}
              onChange={(e) => setQueueId(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-800"
            >
              {queues.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-800">
        <div>
          {isZipArchive && (
            <button
              type="button"
              onClick={() => void handleOpenZipPreview()}
              className="flex items-center gap-1.5 rounded border border-amber-400 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
            >
              <Archive className="h-3.5 w-3.5" />
              {tr.confirm.previewZip}
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleConfirm(false)}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {tr.confirm.downloadLater}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleConfirm(true)}
            className="rounded bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            {tr.confirm.startDownload}
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {tr.common.cancel}
          </button>
        </div>
      </div>

      {promptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-300 bg-white p-4 text-xs shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {promptModal.kind === "duplicate"
                  ? tr.confirm.duplicateUrlTitle
                  : tr.confirm.existingFileTitle}
              </span>
            </div>
            <p className="mt-2 text-slate-700 dark:text-slate-200">
              {promptModal.kind === "duplicate"
                ? tr.confirm.duplicateUrlHint
                : tr.confirm.existingFileHint}
            </p>
            <div className="mt-2 rounded bg-slate-100 p-2 font-mono text-[11px] break-all text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              {promptModal.kind === "duplicate"
                ? `${promptModal.info.existing_url_task?.filename ?? ""} (${promptModal.info.existing_url_task?.status ?? ""})`
                : promptModal.info.target_path}
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setPromptModal(null)}
                className="rounded border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200"
              >
                {tr.common.cancel}
              </button>
              {promptModal.kind === "duplicate" ? (
                <>
                  {promptModal.info.existing_url_task && (
                    <button
                      type="button"
                      onClick={() => {
                        const existing = promptModal.info.existing_url_task!;
                        if (existing.status === "completed") {
                          void openFile(existing.id);
                        } else {
                          void openDetail(existing.id, existing.filename);
                        }
                        handleDismiss();
                      }}
                      className="rounded border border-sky-500 px-3 py-1.5 font-semibold text-sky-700 hover:bg-sky-50 dark:text-sky-300"
                    >
                      {tr.confirm.openExisting}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const { startImmediately, info } = promptModal;
                      if (
                        info.disk_file_exists &&
                        settings?.file_collision_policy === "ask"
                      ) {
                        setPromptModal({ kind: "exists", info, startImmediately });
                        return;
                      }
                      setPromptModal(null);
                      void submitAddDownload(startImmediately);
                    }}
                    className="rounded bg-sky-600 px-3.5 py-1.5 font-semibold text-white hover:bg-sky-700"
                  >
                    {tr.confirm.downloadAnyway}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const renamed = promptModal.info.auto_renamed_filename;
                      const startImmediately = promptModal.startImmediately;
                      setFilename(renamed);
                      setPromptModal(null);
                      void submitAddDownload(startImmediately, renamed);
                    }}
                    className="rounded bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-700"
                  >
                    {tr.confirm.autoRenameFile} ({promptModal.info.auto_renamed_filename})
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const startImmediately = promptModal.startImmediately;
                      setPromptModal(null);
                      if (settings) {
                        const prevPolicy = settings.file_collision_policy;
                        if (prevPolicy !== "overwrite") {
                          await useDownloadStore.getState().saveSettings({
                            ...settings,
                            file_collision_policy: "overwrite",
                          });
                        }
                        await submitAddDownload(startImmediately);
                        if (prevPolicy !== "overwrite") {
                          await useDownloadStore.getState().saveSettings({
                            ...settings,
                            file_collision_policy: prevPolicy,
                          });
                        }
                      } else {
                        await submitAddDownload(startImmediately);
                      }
                    }}
                    className="rounded bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700"
                  >
                    {tr.confirm.overwriteFile}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {showZipModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border border-slate-300 bg-white text-xs shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 bg-amber-600 px-4 py-2 text-white dark:border-slate-700">
              <div className="flex items-center gap-2 font-semibold">
                <Archive className="h-4 w-4" />
                <span>{tr.confirm.zipContentsTitle}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowZipModal(false)}
                className="rounded p-1 hover:bg-white/15"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              {zipLoading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{tr.confirm.probing}</span>
                </div>
              ) : zipError ? (
                <div className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200">
                  {zipError}
                </div>
              ) : (
                <table className="w-full text-left text-[11px]">
                  <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-700">
                    <tr>
                      <th className="py-1.5 pr-2">{tr.columns.fileName}</th>
                      <th className="w-20 py-1.5 pr-2">{tr.columns.size}</th>
                      <th className="w-28 py-1.5 text-right" />
                    </tr>
                  </thead>
                  <tbody>
                    {zipEntries.map((entry) => {
                      const busy = extractingIdx === entry.index;
                      const done = extractedIdxSet.has(entry.index);
                      return (
                        <tr
                          key={entry.index}
                          className="border-t border-slate-100 dark:border-slate-800"
                        >
                          <td className="max-w-[240px] truncate py-1.5 pr-2 font-mono">
                            {entry.filename}
                          </td>
                          <td className="py-1.5 pr-2 tabular-nums">
                            {formatBytes(entry.uncompressed_size)}
                          </td>
                          <td className="py-1.5 text-right">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleExtractZipEntry(entry)}
                              className="inline-flex items-center gap-1 rounded border border-sky-500 px-2 py-0.5 text-[11px] font-medium text-sky-700 hover:bg-sky-50 disabled:opacity-50 dark:text-sky-300"
                            >
                              {busy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : done ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Download className="h-3 w-3" />
                              )}
                              {busy ? tr.confirm.extractingEntry : tr.confirm.extractSingleFile}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
            <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setShowZipModal(false)}
                className="rounded bg-slate-200 px-3 py-1 font-medium text-slate-700 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-200"
              >
                {tr.common.close}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (standalone) {
    return card;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
      {card}
    </div>
  );
};
