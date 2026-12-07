import {
  DEFAULT_EXTENSION_SETTINGS,
  type DetectedMediaItem,
  type ExtensionSettings,
  type VideoMenuOption,
} from "./types";
import { buildFallbackVideoOptions } from "./video-options";

const SETTINGS_KEY = "idm_extension_settings";

async function init() {
  const toggle = document.getElementById("toggle-enabled") as HTMLInputElement;
  const mediaToggle = document.getElementById("toggle-media") as HTMLInputElement;
  const badge = document.getElementById("status-badge") as HTMLElement;
  const extHint = document.getElementById("ext-id-hint") as HTMLElement;
  const openOpts = document.getElementById("open-options") as HTMLButtonElement;
  const excludeSiteBtn = document.getElementById("exclude-site-btn") as HTMLButtonElement;
  const mediaCard = document.getElementById("media-card") as HTMLElement;
  const mediaList = document.getElementById("media-list") as HTMLElement;

  const res = await chrome.storage.local.get(SETTINGS_KEY);
  const settings: ExtensionSettings = {
    ...DEFAULT_EXTENSION_SETTINGS,
    ...(res?.[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined),
  };

  toggle.checked = settings.enabled;
  mediaToggle.checked = settings.captureMediaSniffer;
  badge.textContent = settings.enabled ? "Enabled" : "Paused";
  badge.style.color = settings.enabled ? "#059669" : "#d97706";
  extHint.textContent = `Extension ID: ${chrome.runtime.id}`;

  toggle.addEventListener("change", async () => {
    settings.enabled = toggle.checked;
    await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
    badge.textContent = settings.enabled ? "Enabled" : "Paused";
    badge.style.color = settings.enabled ? "#059669" : "#d97706";
  });

  mediaToggle.addEventListener("change", async () => {
    settings.captureMediaSniffer = mediaToggle.checked;
    await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  });

  openOpts.addEventListener("click", () => {
    void chrome.runtime.openOptionsPage();
  });

  // Load detected media for active tab.
  try {
    const [activeTab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (activeTab?.id != null) {
      try {
        const tabHost = activeTab.url ? new URL(activeTab.url).hostname.toLowerCase() : "";
        if (tabHost && (activeTab.url?.startsWith("http://") || activeTab.url?.startsWith("https://"))) {
          const alreadyExcluded = settings.excludedDomains.some(
            (d) => tabHost === d.toLowerCase() || tabHost.endsWith(`.${d.toLowerCase()}`)
          );
          excludeSiteBtn.style.display = "block";
          excludeSiteBtn.textContent = alreadyExcluded
            ? `Excluded: ${tabHost}`
            : `Exclude ${tabHost} from IDM`;
          excludeSiteBtn.disabled = alreadyExcluded;
          excludeSiteBtn.addEventListener("click", () => {
            if (!settings.excludedDomains.includes(tabHost)) {
              settings.excludedDomains = [...settings.excludedDomains, tabHost];
              void chrome.storage.local.set({ [SETTINGS_KEY]: settings });
            }
            chrome.runtime.sendMessage({ type: "IDM_EXCLUDE_DOMAIN", domain: tabHost });
            excludeSiteBtn.textContent = `Excluded: ${tabHost}`;
            excludeSiteBtn.disabled = true;
          });
        }
      } catch {
        // Ignore invalid tab URLs
      }
      chrome.runtime.sendMessage(
        { type: "IDM_GET_TAB_MEDIA", tabId: activeTab.id },
        (resp) => {
          const items = (resp?.items as DetectedMediaItem[] | undefined) ?? [];
          const tabUrl = activeTab.url || "";
          const isYt =
            /youtube\.com\/(watch|shorts|live|embed)/i.test(tabUrl) ||
            /youtu\.be\/[^/]+/i.test(tabUrl);
          if (isYt && !items.some((i) => i.url === tabUrl)) {
            const cleanTitle = (activeTab.title || "youtube_video")
              .replace(/\s*-\s*YouTube$/i, "")
              .replace(/[<>:"/\\|?*]/g, "_")
              .trim();
            items.unshift({
              url: tabUrl,
              mimeType: "video/mp4",
              filename: `${cleanTitle || "youtube_video"}.mp4`,
              detectedAt: Date.now(),
              tabId: activeTab.id!,
              isPageVideo: true,
            });
          }
          if (items.length === 0) return;
          mediaCard.style.display = "block";

          const pageVideo = items.find((i) => i.isPageVideo);
          const streamItems = items.filter((i) => !i.isPageVideo);

          const renderVideoOptions = (opts: VideoMenuOption[], sourceUrl: string) => {
            mediaList.replaceChildren();
            for (const opt of opts) {
              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "media-btn";
              const mb = opt.sizeBytes
                ? ` (~${(opt.sizeBytes / (1024 * 1024)).toFixed(1)} MB)`
                : "";
              const kindPrefix = opt.kind === "audio" ? "🎵" : "🎬";
              btn.textContent = `${kindPrefix} [${opt.badge}] ${opt.label}${mb}`;
              btn.title = opt.filename;
              btn.addEventListener("click", () => {
                chrome.runtime.sendMessage({
                  type: "IDM_DOWNLOAD_MEDIA",
                  url: sourceUrl,
                  filename: opt.filename,
                  mimeType: opt.mimeType,
                  size: opt.sizeBytes,
                  referrer: activeTab.url,
                  videoFormat: opt.videoFormat,
                  category: opt.category,
                });
                window.close();
              });
              mediaList.appendChild(btn);
            }
            for (const item of streamItems) {
              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "media-btn";
              const mb = item.size ? ` (${(item.size / (1024 * 1024)).toFixed(1)} MB)` : "";
              btn.textContent = `Download: ${item.filename}${mb}`;
              btn.title = item.url;
              btn.addEventListener("click", () => {
                chrome.runtime.sendMessage({
                  type: "IDM_DOWNLOAD_MEDIA",
                  url: item.url,
                  filename: item.filename,
                  mimeType: item.mimeType,
                  size: item.size,
                  referrer: activeTab.url,
                });
                window.close();
              });
              mediaList.appendChild(btn);
            }
          };

          if (pageVideo) {
            renderVideoOptions(buildFallbackVideoOptions(pageVideo.filename), pageVideo.url);
            chrome.runtime.sendMessage(
              {
                type: "IDM_PROBE_VIDEO_FORMATS",
                url: pageVideo.url,
                filename: pageVideo.filename,
                referrer: activeTab.url,
              },
              (probeResp?: { ok?: boolean; options?: VideoMenuOption[] }) => {
                if (chrome.runtime.lastError || !probeResp?.ok || !probeResp.options?.length) {
                  return;
                }
                renderVideoOptions(probeResp.options, pageVideo.url);
              }
            );
          } else {
            renderVideoOptions([], "");
          }
        }
      );
    }
  } catch {
    // Ignore
  }
}

void init();
