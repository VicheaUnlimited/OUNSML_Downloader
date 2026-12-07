export interface ExtensionSettings {
  enabled: boolean;
  minFileSizeBytes: number;
  interceptExtensions: string[];
  excludedDomains: string[];
  interceptUnknownSize: boolean;
  captureMediaSniffer: boolean;
  minMediaSizeBytes: number;
  interceptMagnets?: boolean;
  videoPanelMini?: boolean;
  hiddenVideoSites?: string[];
  preventDownloadKey?: string;
  forceDownloadKey?: string;
}

export interface DetectedMediaItem {
  url: string;
  mimeType: string;
  size?: number;
  filename: string;
  detectedAt: number;
  tabId: number;
  isPageVideo?: boolean;
  qualityLabel?: string;
  bandwidth?: number;
  videoFormat?: string;
  category?: string;
}

export interface HlsVariantInfo {
  url: string;
  bandwidth: number;
  resolution?: string | null;
  codecs?: string | null;
  name: string;
  audio_url?: string | null;
}

export interface VideoMenuOption {
  videoFormat: string;
  kind: "video" | "audio";
  badge: string;
  label: string;
  filename: string;
  mimeType: string;
  category: "Video" | "Music";
  sizeBytes?: number;
}

export interface NativeSyncConfig {
  enabled: boolean;
  interceptExtensions: string[];
  excludedDomains: string[];
  videoPanelMini: boolean;
  preventDownloadKey?: string;
  forceDownloadKey?: string;
  updatedAt: number;
}

export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = {
  enabled: true,
  minFileSizeBytes: 1024 * 1024, // 1 MB threshold when fileSize is known
  interceptExtensions: [
    "zip",
    "rar",
    "7z",
    "tar",
    "gz",
    "iso",
    "exe",
    "msi",
    "dmg",
    "deb",
    "rpm",
    "apk",
    "mp4",
    "mkv",
    "avi",
    "mov",
    "mp3",
    "flac",
    "pdf",
    "torrent",
  ],
  excludedDomains: [],
  interceptUnknownSize: true,
  captureMediaSniffer: true,
  minMediaSizeBytes: 150 * 1024,
  interceptMagnets: true,
  videoPanelMini: false,
  hiddenVideoSites: [],
  preventDownloadKey: "Alt",
  forceDownloadKey: "Ctrl+Alt",
};

export interface NativeCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
}

export interface NativeDownloadRequest {
  version: number;
  requestId: string;
  url: string;
  finalUrl?: string;
  referrer?: string;
  filename?: string;
  mime?: string;
  fileSize?: number;
  cookies: NativeCookie[];
  headers: Record<string, string>;
  incognito: boolean;
  startImmediately: boolean;
  action?: "download" | "grabber" | "download_batch" | "sync_settings" | "exclude_domain" | "probe_video";
  batchUrls?: string[];
  excludedDomainAdd?: string;
  videoFormat?: string;
  category?: string;
}

export interface NativeDownloadResponse {
  version: number;
  requestId: string;
  accepted: boolean;
  downloadId?: string;
  statusMessage: string;
  syncConfig?: NativeSyncConfig;
  probeVariants?: HlsVariantInfo[];
  probeTitle?: string;
  videoToolsReady?: boolean;
}
