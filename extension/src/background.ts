import { shouldInterceptDownload } from "./filter";
import {
  consumeCachedHeaders,
  pruneHeaderCache,
  recordRequestHeaders,
} from "./header-cache";
import { parseHlsMasterVariants } from "./hls-parser";
import { sendDownloadToDesktop } from "./native-bridge";
import {
  DEFAULT_EXTENSION_SETTINGS,
  type DetectedMediaItem,
  type ExtensionSettings,
  type NativeCookie,
  type NativeDownloadRequest,
  type NativeDownloadResponse,
  type NativeSyncConfig,
  type VideoMenuOption,
} from "./types";
import {
  buildFallbackVideoOptions,
  mapProbeVariantsToOptions,
  stripMediaExtension,
} from "./video-options";

const SETTINGS_KEY = "idm_extension_settings";
const PRUNE_ALARM = "idm_prune_header_cache";
const MEDIA_STORAGE_PREFIX = "idm_media_tab_";

const mediaByTab = new Map<number, DetectedMediaItem[]>();
const responseMetaCache = new Map<
  string,
  { filename?: string; mime?: string; size?: number; ts: number }
>();
const handledDownloadIds = new Set<number>();
const parsedHlsUrls = new Set<string>();
let cachedSettings: ExtensionSettings = { ...DEFAULT_EXTENSION_SETTINGS };
let lastSyncedTimestamp = 0;
let altBypassUntil = 0;
let forceDownloadUntil = 0;

function parseDispositionFilename(headerVal?: string): string | undefined {
  if (!headerVal) return undefined;
  const starMatch = headerVal.match(/filename\*\s*=\s*(?:UTF-8''|[^']*''?)?["']?([^"';\r\n]+)["']?/i);
  if (starMatch?.[1]) {
    try {
      return decodeURIComponent(starMatch[1].trim());
    } catch {
      return starMatch[1].trim();
    }
  }
  const plainMatch = headerVal.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i);
  const raw = (plainMatch?.[1] || plainMatch?.[2])?.trim();
  return raw || undefined;
}

void chrome.storage?.local.get(SETTINGS_KEY).then((res) => {
  cachedSettings = {
    ...DEFAULT_EXTENSION_SETTINGS,
    ...(res?.[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined),
  };
}).catch(() => {});

chrome.storage?.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes[SETTINGS_KEY]) {
    cachedSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      ...(changes[SETTINGS_KEY].newValue as Partial<ExtensionSettings> | undefined),
    };
  }
});

async function loadSettings(): Promise<ExtensionSettings> {
  try {
    const res = await chrome.storage.local.get(SETTINGS_KEY);
    return {
      ...DEFAULT_EXTENSION_SETTINGS,
      ...(res?.[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined),
    };
  } catch {
    return DEFAULT_EXTENSION_SETTINGS;
  }
}

async function collectCookies(
  url: string,
  incognito: boolean
): Promise<NativeCookie[]> {
  try {
    const stores = await chrome.cookies.getAllCookieStores();
    const matchingStore = stores.find((s) =>
      incognito
        ? s.id.includes("private") || s.id === "1"
        : s.id === "0" || !s.id.includes("private")
    );
    const rawCookies = await chrome.cookies.getAll({
      url,
      ...(matchingStore ? { storeId: matchingStore.id } : {}),
    });
    return rawCookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path,
      secure: c.secure,
    }));
  } catch {
    try {
      const fallback = await chrome.cookies.getAll({ url });
      return fallback.map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        secure: c.secure,
      }));
    } catch {
      return [];
    }
  }
}

async function applyDesktopSyncConfig(sync?: NativeSyncConfig): Promise<void> {
  if (!sync) return;
  if (sync.updatedAt && sync.updatedAt === lastSyncedTimestamp) {
    return;
  }
  lastSyncedTimestamp = sync.updatedAt || Date.now();
  const current = await loadSettings();
  const merged: ExtensionSettings = {
    ...current,
    interceptExtensions:
      Array.isArray(sync.interceptExtensions) && sync.interceptExtensions.length > 0
        ? sync.interceptExtensions
        : current.interceptExtensions,
    excludedDomains: Array.isArray(sync.excludedDomains)
      ? sync.excludedDomains
      : current.excludedDomains,
    videoPanelMini:
      typeof sync.videoPanelMini === "boolean"
        ? sync.videoPanelMini
        : current.videoPanelMini,
    preventDownloadKey:
      typeof sync.preventDownloadKey === "string" && sync.preventDownloadKey.length > 0
        ? sync.preventDownloadKey
        : current.preventDownloadKey,
    forceDownloadKey:
      typeof sync.forceDownloadKey === "string" && sync.forceDownloadKey.length > 0
        ? sync.forceDownloadKey
        : current.forceDownloadKey,
  };
  cachedSettings = merged;
  try {
    await chrome.storage.local.set({ [SETTINGS_KEY]: merged });
  } catch {
    // Ignore storage quota/availability errors
  }
}

interface CachedVideoProbe {
  at: number;
  title?: string;
  toolsReady: boolean;
  options: VideoMenuOption[];
}

interface ProbeVideoReply {
  ok: boolean;
  title?: string;
  toolsReady?: boolean;
  options?: VideoMenuOption[];
  error?: string;
}

const PROBE_CACHE_TTL_MS = 2 * 60 * 1000;
const videoProbeCache = new Map<string, CachedVideoProbe>();
const videoProbeInFlight = new Map<string, Promise<ProbeVideoReply>>();

async function sendNativeRequest(
  url: string,
  options: {
    finalUrl?: string;
    referrer?: string;
    filename?: string;
    mime?: string;
    fileSize?: number;
    incognito?: boolean;
    action?: NativeDownloadRequest["action"];
    batchUrls?: string[];
    excludedDomainAdd?: string;
    videoFormat?: string;
    category?: string;
  }
): Promise<NativeDownloadResponse> {
  const isControlAction =
    options.action === "sync_settings" || options.action === "exclude_domain";
  const targetUrl = options.finalUrl || url;
  const incognito = Boolean(options.incognito);
  const [cookies, headers] =
    options.action === "grabber" || options.action === "download_batch" || isControlAction
      ? [[], {}]
      : await Promise.all([
          collectCookies(targetUrl, incognito),
          consumeCachedHeaders(url, options.finalUrl),
        ]);

  const payload: NativeDownloadRequest = {
    version: 1,
    requestId: crypto.randomUUID(),
    url,
    finalUrl: options.finalUrl,
    referrer: options.referrer,
    filename: options.filename,
    mime: options.mime,
    fileSize: options.fileSize,
    cookies,
    headers,
    incognito,
    startImmediately: true,
    action: options.action,
    batchUrls: options.batchUrls,
    excludedDomainAdd: options.excludedDomainAdd,
    videoFormat: options.videoFormat,
    category: options.category,
  };

  const resp = await sendDownloadToDesktop(payload);
  if (resp.syncConfig) {
    await applyDesktopSyncConfig(resp.syncConfig);
  }
  return resp;
}

async function handoffToDesktop(
  url: string,
  options: Parameters<typeof sendNativeRequest>[1]
): Promise<boolean> {
  const resp = await sendNativeRequest(url, options);
  return Boolean(resp.accepted);
}

async function probeVideoFormats(
  url: string,
  options: {
    filename?: string;
    referrer?: string;
    incognito?: boolean;
  }
): Promise<ProbeVideoReply> {
  const cached = videoProbeCache.get(url);
  if (cached && Date.now() - cached.at <= PROBE_CACHE_TTL_MS) {
    return {
      ok: true,
      title: cached.title,
      toolsReady: cached.toolsReady,
      options: cached.options,
    };
  }
  const active = videoProbeInFlight.get(url);
  if (active) return active;

  const task = (async (): Promise<ProbeVideoReply> => {
    try {
      const resp = await sendNativeRequest(url, {
        action: "probe_video",
        filename: options.filename,
        referrer: options.referrer,
        incognito: options.incognito,
      });
      if (!resp.accepted) {
        return { ok: false, error: resp.statusMessage };
      }
      const baseTitle = stripMediaExtension(resp.probeTitle || options.filename || "video");
      const mapped =
        resp.probeVariants && resp.probeVariants.length > 0
          ? mapProbeVariantsToOptions(resp.probeVariants, baseTitle)
          : buildFallbackVideoOptions(baseTitle);
      const toolsReady = Boolean(resp.videoToolsReady ?? true);
      if (videoProbeCache.size >= 40) {
        const oldest = videoProbeCache.keys().next().value;
        if (oldest) videoProbeCache.delete(oldest);
      }
      videoProbeCache.set(url, {
        at: Date.now(),
        title: baseTitle,
        toolsReady,
        options: mapped,
      });
      return {
        ok: true,
        title: baseTitle,
        toolsReady,
        options: mapped,
      };
    } catch (err) {
      return { ok: false, error: String(err) };
    } finally {
      videoProbeInFlight.delete(url);
    }
  })();

  videoProbeInFlight.set(url, task);
  return task;
}

async function syncSettingsFromDesktop(): Promise<boolean> {
  try {
    return await handoffToDesktop("https://sync.local/", {
      action: "sync_settings",
    });
  } catch {
    return false;
  }
}

async function enrichHlsMasterVariants(
  masterUrl: string,
  tabId: number,
  baseFilename: string
): Promise<void> {
  if (parsedHlsUrls.has(masterUrl)) return;
  if (parsedHlsUrls.size > 150) parsedHlsUrls.clear();
  parsedHlsUrls.add(masterUrl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const resp = await fetch(masterUrl, {
      credentials: "include",
      signal: controller.signal,
    });
    if (!resp.ok) return;
    const text = await resp.text();
    const variants = parseHlsMasterVariants(text, masterUrl);
    if (variants.length === 0) return;

    const existing = await getTabMedia(tabId);
    const stem = baseFilename.replace(/\.m3u8$/i, "") || "stream";
    const additions: DetectedMediaItem[] = [];
    for (const v of variants) {
      if (existing.some((e) => e.url === v.url)) continue;
      const tag = v.height > 0 ? `${v.height}p` : v.qualityLabel.replace(/[^a-zA-Z0-9_-]/g, "");
      additions.push({
        url: v.url,
        mimeType: "application/vnd.apple.mpegurl",
        filename: `${stem}_${tag}.m3u8`,
        detectedAt: Date.now(),
        tabId,
        qualityLabel: v.qualityLabel,
        bandwidth: v.bandwidth,
      });
    }
    if (additions.length === 0) return;
    const next = [...additions, ...existing].slice(0, 30);
    mediaByTab.set(tabId, next);
    await persistTabMedia(tabId, next);
  } catch {
    // Ignore CORS / aborted master fetches
  } finally {
    clearTimeout(timer);
  }
}

function guessMediaFilename(rawUrl: string, mimeType: string): string {
  try {
    const u = new URL(rawUrl);
    const seg = u.pathname.split("/").filter(Boolean).pop();
    if (seg && seg.includes(".")) return decodeURIComponent(seg);
  } catch {
    // fallback below
  }
  const sub = mimeType.split("/")[1]?.split(";")[0]?.trim() || "mp4";
  const ext = sub === "mpeg" ? "mp3" : sub === "quicktime" ? "mov" : sub;
  return `media_${Date.now()}.${ext}`;
}

function isYoutubeSegmentRequest(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return u.hostname.toLowerCase().endsWith(".googlevideo.com") && u.pathname.includes("/videoplayback");
  } catch {
    return false;
  }
}

function isSupportedVideoSiteUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    const path = u.pathname.toLowerCase();
    if (host === "youtu.be" || host.endsWith(".youtu.be")) return path.length > 1;
    if (host === "youtube.com" || host.endsWith(".youtube.com")) {
      return (
        (path === "/watch" && Boolean(u.searchParams.get("v"))) ||
        path.startsWith("/shorts/") ||
        path.startsWith("/live/") ||
        path.startsWith("/embed/")
      );
    }
    return (
      host.includes("vimeo.com") ||
      host.includes("tiktok.com") ||
      host.includes("dailymotion.com") ||
      host === "fb.watch"
    );
  } catch {
    return false;
  }
}

function isHlsUrl(rawUrl: string): boolean {
  const base = rawUrl.split(/[?#]/)[0].toLowerCase();
  return base.endsWith(".m3u8");
}

function isSniffableMediaMime(mime: string, rawUrl?: string): boolean {
  if (rawUrl && isHlsUrl(rawUrl)) {
    return true;
  }
  const lower = mime.toLowerCase();
  if (lower.startsWith("video/") || lower.startsWith("audio/")) {
    return true;
  }
  return (
    lower.includes("application/vnd.apple.mpegurl") ||
    lower.includes("application/x-mpegurl") ||
    lower.includes("application/dash+xml")
  );
}

async function persistTabMedia(tabId: number, items: DetectedMediaItem[]): Promise<void> {
  try {
    await chrome.storage.session?.set({ [`${MEDIA_STORAGE_PREFIX}${tabId}`]: items });
  } catch {
    // Ignore if session storage unavailable
  }
  try {
    await chrome.action.setBadgeText({
      tabId,
      text: items.length > 0 ? String(items.length) : "",
    });
    if (items.length > 0) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#0284c7" });
    }
  } catch {
    // Ignore closed tab errors
  }
  try {
    await chrome.tabs.sendMessage(tabId, { type: "IDM_MEDIA_UPDATE", items });
  } catch {
    // Content script may not be mounted on restricted pages
  }
}

async function getTabMedia(tabId: number): Promise<DetectedMediaItem[]> {
  const mem = mediaByTab.get(tabId);
  if (mem) return mem;
  try {
    const res = await chrome.storage.session?.get(`${MEDIA_STORAGE_PREFIX}${tabId}`);
    const saved = res?.[`${MEDIA_STORAGE_PREFIX}${tabId}`] as DetectedMediaItem[] | undefined;
    if (saved) {
      mediaByTab.set(tabId, saved);
      return saved;
    }
  } catch {
    // Ignore
  }
  return [];
}

// 1. Capture outgoing request headers (Referer, User-Agent, Authorization) cleanly.
try {
  chrome.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      recordRequestHeaders(details.url, details.requestHeaders);
    },
    { urls: ["<all_urls>"] },
    ["requestHeaders", "extraHeaders"]
  );
} catch {
  chrome.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      recordRequestHeaders(details.url, details.requestHeaders);
    },
    { urls: ["<all_urls>"] },
    ["requestHeaders"]
  );
}

// 2. Media sniffer for in-page floating "Download video/audio" bar.
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0 || details.statusCode < 200 || details.statusCode >= 300) {
      return;
    }
    if (!details.url.startsWith("http://") && !details.url.startsWith("https://")) {
      return;
    }
    if (isYoutubeSegmentRequest(details.url)) {
      return;
    }

    const headers = details.responseHeaders ?? [];
    const ctHeader = headers.find((h) => h.name.toLowerCase() === "content-type");
    const clHeader = headers.find((h) => h.name.toLowerCase() === "content-length");
    const cdHeader = headers.find((h) => h.name.toLowerCase() === "content-disposition");
    const mimeType = ctHeader?.value?.split(";")[0]?.trim() ?? "";
    const parsedSize = clHeader?.value ? Number(clHeader.value) : undefined;
    const validSize = parsedSize != null && !Number.isNaN(parsedSize) && parsedSize >= 0 ? parsedSize : undefined;
    const cdFilename = parseDispositionFilename(cdHeader?.value);

    if (cdFilename || validSize != null || mimeType) {
      if (responseMetaCache.size > 300) {
        const oldest = responseMetaCache.keys().next().value;
        if (oldest) responseMetaCache.delete(oldest);
      }
      responseMetaCache.set(details.url, {
        filename: cdFilename,
        mime: mimeType || undefined,
        size: validSize,
        ts: Date.now(),
      });
    }

    if (!isSniffableMediaMime(mimeType, details.url)) {
      return;
    }
    const effectiveMime = mimeType || (isHlsUrl(details.url) ? "application/vnd.apple.mpegurl" : "");
    if (!effectiveMime) {
      return;
    }

    const size = validSize;
    void (async () => {
      const settings = await loadSettings();
      if (!settings.enabled || !settings.captureMediaSniffer) return;
      if (size != null && !Number.isNaN(size) && size < settings.minMediaSizeBytes && !isHlsUrl(details.url)) {
        return;
      }

      const existing = await getTabMedia(details.tabId);
      if (existing.some((item) => item.url === details.url)) {
        return;
      }

      const item: DetectedMediaItem = {
        url: details.url,
        mimeType: effectiveMime,
        size: size && !Number.isNaN(size) ? size : undefined,
        filename: guessMediaFilename(details.url, effectiveMime),
        detectedAt: Date.now(),
        tabId: details.tabId,
      };
      const next = [item, ...existing].slice(0, 30);
      mediaByTab.set(details.tabId, next);
      await persistTabMedia(details.tabId, next);
      if (isHlsUrl(details.url) || effectiveMime.includes("mpegurl")) {
        void enrichHlsMasterVariants(details.url, details.tabId, item.filename);
      }
    })();
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders"]
);

// Clear tab media when navigating or closing tab.
chrome.tabs.onRemoved.addListener((tabId) => {
  mediaByTab.delete(tabId);
  void chrome.storage.session?.remove(`${MEDIA_STORAGE_PREFIX}${tabId}`);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    if (isSupportedVideoSiteUrl(changeInfo.url)) {
      const title = (tab.title || "youtube_video")
        .replace(/\s*-\s*YouTube$/i, "")
        .replace(/[<>:"/\\|?*]/g, "_")
        .trim();
      const pageItem: DetectedMediaItem = {
        url: changeInfo.url,
        mimeType: "video/mp4",
        filename: `${title || "youtube_video"}.mp4`,
        detectedAt: Date.now(),
        tabId,
        isPageVideo: true,
      };
      mediaByTab.set(tabId, [pageItem]);
      void persistTabMedia(tabId, [pageItem]);
    } else {
      mediaByTab.delete(tabId);
      void persistTabMedia(tabId, []);
    }
  }
});

// Handle messages from content script and popup.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "IDM_ALT_BYPASS") {
    altBypassUntil = Date.now() + 3000;
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === "IDM_FORCE_DOWNLOAD") {
    forceDownloadUntil = Date.now() + 3000;
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === "IDM_PAGE_VIDEO_READY" && sender.tab?.id != null && message.entry?.url) {
    const tabId = sender.tab.id;
    void (async () => {
      const settings = await loadSettings();
      if (!settings.enabled || !settings.captureMediaSniffer) return;
      const existing = await getTabMedia(tabId);
      const pageItem: DetectedMediaItem = {
        url: String(message.entry.url),
        mimeType: String(message.entry.mimeType || "video/mp4"),
        filename: String(message.entry.filename || "youtube_video.mp4"),
        detectedAt: Date.now(),
        tabId,
        isPageVideo: true,
      };
      const rest = existing.filter((i) => !i.isPageVideo && i.url !== pageItem.url && !isYoutubeSegmentRequest(i.url));
      const next = [pageItem, ...rest].slice(0, 25);
      mediaByTab.set(tabId, next);
      await persistTabMedia(tabId, next);
    })();
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === "IDM_GET_TAB_MEDIA") {
    const tabId = typeof message.tabId === "number" ? message.tabId : sender.tab?.id;
    if (typeof tabId !== "number" || tabId < 0) {
      sendResponse({ items: [] });
      return false;
    }
    void getTabMedia(tabId).then((items) => sendResponse({ items }));
    return true;
  }

  if (message?.type === "IDM_SYNC_SETTINGS") {
    void syncSettingsFromDesktop()
      .then((accepted) => sendResponse({ ok: accepted }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message?.type === "IDM_EXCLUDE_DOMAIN" && typeof message.domain === "string") {
    void handoffToDesktop("https://sync.local/", {
      action: "exclude_domain",
      excludedDomainAdd: message.domain,
    })
      .then((accepted) => sendResponse({ ok: accepted }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message?.type === "IDM_PROBE_VIDEO_FORMATS" && typeof message.url === "string") {
    void probeVideoFormats(message.url, {
      filename: typeof message.filename === "string" ? message.filename : undefined,
      referrer: sender.tab?.url || (typeof message.referrer === "string" ? message.referrer : undefined),
      incognito: sender.tab?.incognito,
    })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message?.type === "IDM_DOWNLOAD_MEDIA" && typeof message.url === "string") {
    void handoffToDesktop(message.url, {
      filename: typeof message.filename === "string" ? message.filename : undefined,
      mime: typeof message.mimeType === "string" ? message.mimeType : undefined,
      fileSize: typeof message.size === "number" ? message.size : undefined,
      referrer: sender.tab?.url || (typeof message.referrer === "string" ? message.referrer : undefined),
      incognito: sender.tab?.incognito,
      videoFormat: typeof message.videoFormat === "string" ? message.videoFormat : undefined,
      category: typeof message.category === "string" ? message.category : undefined,
    })
      .then((accepted) => sendResponse({ accepted }))
      .catch((err) => sendResponse({ accepted: false, error: String(err) }));
    return true;
  }

  return false;
});

// 3. Intercept browser-initiated downloads SYNCHRONOUSLY before Save As picker opens.
function tryInterceptBrowserDownloadSync(item: chrome.downloads.DownloadItem): boolean {
  if (handledDownloadIds.has(item.id)) {
    return true;
  }
  if (item.state && item.state !== "in_progress") {
    return false;
  }
  if (Date.now() <= altBypassUntil) {
    return false;
  }
  const url = item.finalUrl || item.url;
  const meta = responseMetaCache.get(url) ?? responseMetaCache.get(item.url);
  const effectiveFilename =
    item.filename && item.filename.trim().length > 0 ? item.filename : meta?.filename;
  const effectiveSize =
    typeof item.fileSize === "number" && item.fileSize >= 0 ? item.fileSize : meta?.size;

  const forced = Date.now() <= forceDownloadUntil;
  if (!forced && !shouldInterceptDownload(url, effectiveFilename, effectiveSize, cachedSettings)) {
    return false;
  }

  handledDownloadIds.add(item.id);
  setTimeout(() => handledDownloadIds.delete(item.id), 60_000);

  // Cancel IMMEDIATELY on tick 0 so Chrome/Brave aborts before launching OS Save As modal.
  chrome.downloads.cancel(item.id, () => {
    void chrome.runtime.lastError;
    chrome.downloads.erase({ id: item.id }, () => {
      void chrome.runtime.lastError;
    });
  });

  void handoffToDesktop(item.url, {
    finalUrl: item.finalUrl,
    referrer: item.referrer,
    filename: effectiveFilename,
    mime: item.mime || meta?.mime,
    fileSize: effectiveSize,
    incognito: item.incognito,
  }).catch((err) => {
    console.warn("OUNSML_Downloader Native Messaging handoff failed:", err);
  });

  return true;
}

chrome.downloads.onCreated.addListener((item) => {
  if (tryInterceptBrowserDownloadSync(item)) {
    return;
  }
  // Fallback for cold service worker wakeup when storage hasn't hydrated `cachedSettings` yet:
  const url = item.finalUrl || item.url;
  const meta = responseMetaCache.get(url) ?? responseMetaCache.get(item.url);
  void loadSettings().then((fresh) => {
    cachedSettings = fresh;
    if (!handledDownloadIds.has(item.id) && Date.now() > altBypassUntil) {
      const effectiveFilename =
        item.filename && item.filename.trim().length > 0 ? item.filename : meta?.filename;
      const effectiveSize =
        typeof item.fileSize === "number" && item.fileSize >= 0 ? item.fileSize : meta?.size;
      if (shouldInterceptDownload(url, effectiveFilename, effectiveSize, fresh)) {
        chrome.downloads.search({ id: item.id }, (found) => {
          if (chrome.runtime.lastError) return;
          const live = found?.[0];
          if (live && live.state === "in_progress") {
            tryInterceptBrowserDownloadSync(live);
          }
        });
      }
    }
  });
});

if (chrome.downloads.onDeterminingFilename) {
  chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    if (tryInterceptBrowserDownloadSync(item)) {
      return;
    }
    suggest();
  });
}

// 4. Context menu actions & automatic content script injection for open tabs.
async function reinjectContentScriptsIntoOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
    for (const tab of tabs) {
      if (tab.id != null) {
        chrome.scripting
          ?.executeScript({
            target: { tabId: tab.id },
            files: ["content.js"],
          })
          .catch(() => {});
      }
    }
  } catch {
    // Ignore restricted pages or unavailable scripting API
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "idm_clone_download_link",
      title: "Download with OUNSML_Downloader",
      contexts: ["link", "video", "audio"],
    });
    chrome.contextMenus.create({
      id: "idm_clone_download_selected",
      title: "Download selected links with OUNSML_Downloader",
      contexts: ["selection"],
    });
    chrome.contextMenus.create({
      id: "idm_clone_grab_all",
      title: "Download all links on page with OUNSML_Downloader",
      contexts: ["page"],
    });
  });
  chrome.alarms.create(PRUNE_ALARM, { periodInMinutes: 2 });
  void reinjectContentScriptsIntoOpenTabs();
  void syncSettingsFromDesktop();
});

chrome.runtime.onStartup?.addListener(() => {
  void reinjectContentScriptsIntoOpenTabs();
  void syncSettingsFromDesktop();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const pageUrl = info.pageUrl || tab?.url;
  if (info.menuItemId === "idm_clone_grab_all") {
    if (!pageUrl) return;
    void handoffToDesktop(pageUrl, {
      action: "grabber",
      referrer: pageUrl,
      incognito: tab?.incognito,
    }).catch((err) => {
      console.error("Failed to open Site Grabber in OUNSML_Downloader:", err);
    });
    return;
  }

  if (info.menuItemId === "idm_clone_download_selected") {
    if (typeof tab?.id === "number") {
      chrome.tabs.sendMessage(
        tab.id,
        { type: "IDM_GET_SELECTED_LINKS" },
        (resp?: { links?: string[] }) => {
          if (chrome.runtime.lastError || !resp?.links || resp.links.length === 0) return;
          const batchLinks = resp.links.slice(0, 200);
          void handoffToDesktop(batchLinks[0], {
            action: "download_batch",
            batchUrls: batchLinks,
            referrer: pageUrl,
            incognito: tab.incognito,
          }).catch((err) => {
            console.error("Failed to open Batch Download checklist in OUNSML_Downloader:", err);
          });
        }
      );
    }
    return;
  }

  if (info.menuItemId !== "idm_clone_download_link") return;
  let targetUrl = info.linkUrl || info.srcUrl;
  if (
    (!targetUrl || targetUrl.startsWith("blob:") || targetUrl.startsWith("data:")) &&
    isSupportedVideoSiteUrl(pageUrl)
  ) {
    targetUrl = pageUrl;
  }
  if (
    !targetUrl ||
    (!targetUrl.startsWith("http://") &&
      !targetUrl.startsWith("https://") &&
      !targetUrl.startsWith("ftp://") &&
      !targetUrl.toLowerCase().startsWith("magnet:"))
  ) {
    return;
  }
  void handoffToDesktop(targetUrl, {
    referrer: pageUrl,
    incognito: tab?.incognito,
  }).catch((err) => {
    console.error("Failed to send context menu download to OUNSML_Downloader:", err);
  });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === PRUNE_ALARM) {
    void pruneHeaderCache();
    void syncSettingsFromDesktop();
  }
});
