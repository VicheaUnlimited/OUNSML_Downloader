import { DEFAULT_EXTENSION_SETTINGS, type ExtensionSettings } from "./types";

const SETTINGS_KEY = "idm_extension_settings";

async function init() {
  const minSizeEl = document.getElementById("min-size-kb") as HTMLInputElement;
  const extsEl = document.getElementById("extensions") as HTMLTextAreaElement;
  const domainsEl = document.getElementById("excluded-domains") as HTMLTextAreaElement;
  const hiddenSitesEl = document.getElementById("hidden-video-sites") as HTMLTextAreaElement;
  const unknownEl = document.getElementById("unknown-size") as HTMLInputElement;
  const magnetEl = document.getElementById("intercept-magnets") as HTMLInputElement;
  const miniEl = document.getElementById("video-panel-mini") as HTMLInputElement;
  const preventKeyEl = document.getElementById("prevent-key") as HTMLSelectElement;
  const forceKeyEl = document.getElementById("force-key") as HTMLSelectElement;
  const saveBtn = document.getElementById("save-btn") as HTMLButtonElement;
  const syncBtn = document.getElementById("sync-btn") as HTMLButtonElement;
  const savedMsg = document.getElementById("saved-msg") as HTMLElement;

  const hydrateFields = (s: ExtensionSettings) => {
    minSizeEl.value = String(Math.round(s.minFileSizeBytes / 1024));
    extsEl.value = s.interceptExtensions.join(", ");
    domainsEl.value = s.excludedDomains.join("\n");
    hiddenSitesEl.value = (s.hiddenVideoSites ?? []).join("\n");
    unknownEl.checked = s.interceptUnknownSize;
    magnetEl.checked = s.interceptMagnets !== false;
    miniEl.checked = Boolean(s.videoPanelMini);
    preventKeyEl.value = s.preventDownloadKey ?? "Alt";
    forceKeyEl.value = s.forceDownloadKey ?? "Ctrl+Alt";
  };

  const res = await chrome.storage.local.get(SETTINGS_KEY);
  let current: ExtensionSettings = {
    ...DEFAULT_EXTENSION_SETTINGS,
    ...(res?.[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined),
  };
  hydrateFields(current);

  const showNotice = (msg: string) => {
    savedMsg.textContent = msg;
    setTimeout(() => {
      savedMsg.textContent = "";
    }, 2200);
  };

  saveBtn.addEventListener("click", async () => {
    const updated: ExtensionSettings = {
      ...current,
      minFileSizeBytes: Math.max(0, Number(minSizeEl.value) || 0) * 1024,
      interceptExtensions: extsEl.value
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
      excludedDomains: domainsEl.value
        .split("\n")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
      hiddenVideoSites: hiddenSitesEl.value
        .split("\n")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
      interceptUnknownSize: unknownEl.checked,
      interceptMagnets: magnetEl.checked,
      videoPanelMini: miniEl.checked,
      preventDownloadKey: preventKeyEl.value || "Alt",
      forceDownloadKey: forceKeyEl.value || "Ctrl+Alt",
    };
    current = updated;
    await chrome.storage.local.set({ [SETTINGS_KEY]: updated });
    showNotice("Saved!");
  });

  syncBtn.addEventListener("click", () => {
    syncBtn.disabled = true;
    chrome.runtime.sendMessage({ type: "IDM_SYNC_SETTINGS" }, async () => {
      syncBtn.disabled = false;
      const fresh = await chrome.storage.local.get(SETTINGS_KEY);
      current = {
        ...DEFAULT_EXTENSION_SETTINGS,
        ...(fresh?.[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined),
      };
      hydrateFields(current);
      showNotice(
        chrome.runtime.lastError ? "Sync failed" : "Synced from OUNSML_Downloader Desktop!"
      );
    });
  });
}

void init();
