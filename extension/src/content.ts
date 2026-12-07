// Self-contained content script (no external imports so classic MV3 injection works cleanly).
(() => {
  interface MediaEntry {
    url: string;
    mimeType: string;
    size?: number;
    filename: string;
    isPageVideo?: boolean;
    qualityLabel?: string;
    bandwidth?: number;
    videoFormat?: string;
    category?: string;
  }

  interface VideoMenuOption {
    videoFormat: string;
    kind: "video" | "audio";
    badge: string;
    label: string;
    filename: string;
    mimeType: string;
    category: "Video" | "Music";
    sizeBytes?: number;
  }

  interface ProbeState {
    url: string;
    status: "idle" | "loading" | "ready" | "error";
    title?: string;
    toolsReady?: boolean;
    options?: VideoMenuOption[];
  }

  const winAny = window as unknown as Record<string, unknown>;
  if (typeof winAny.__idmCloneCleanup === "function") {
    try {
      (winAny.__idmCloneCleanup as () => void)();
    } catch {
      // Ignore cleanup errors from an invalidated context
    }
  }

  const ROOT_ID = "idm-clone-floating-bar-root";
  const SETTINGS_KEY = "idm_extension_settings";
  let dismissed = false;
  let overlayEnabled = true;
  let magnetInterceptEnabled = true;
  let videoPanelMini = false;
  let hiddenVideoSites: string[] = [];
  let preventDownloadKey = "Alt";
  let forceDownloadKey = "Ctrl+Alt";
  let dropdownOpen = false;
  let sentToast = false;
  let networkItemsCache: MediaEntry[] = [];
  let currentItems: MediaEntry[] = [];
  let lastHref = window.location.href;
  let lastReportedPageUrl = "";
  let rafScheduled = false;
  let probeState: ProbeState | null = null;

  function formatBytes(bytes?: number): string {
    if (!bytes || bytes <= 0) return "";
    const units = ["B", "KB", "MB", "GB"];
    const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, idx);
    return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
  }

  function isVideoSitePageUrl(rawUrl: string): boolean {
    try {
      const u = new URL(rawUrl);
      const host = u.hostname.toLowerCase();
      const path = u.pathname.toLowerCase();
      if (host === "youtu.be" || host.endsWith(".youtu.be")) {
        return path.length > 1;
      }
      if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtube-nocookie.com") {
        return (
          (path === "/watch" && Boolean(u.searchParams.get("v"))) ||
          path.startsWith("/shorts/") ||
          path.startsWith("/live/") ||
          path.startsWith("/embed/")
        );
      }
      if (host === "vimeo.com" || host === "player.vimeo.com") {
        return /\d+/.test(path);
      }
      if (host.includes("tiktok.com") && path.includes("/video/")) {
        return true;
      }
      if (
        (host.includes("facebook.com") &&
          (path.includes("/videos/") || path.includes("/watch") || path.includes("/reel/"))) ||
        host === "fb.watch"
      ) {
        return true;
      }
      if (host.includes("dailymotion.com") && path.includes("/video/")) {
        return true;
      }
      if (host.includes("twitch.tv") && (path.includes("/videos/") || path.includes("/clip/"))) {
        return true;
      }
    } catch {
      // Ignore parse errors
    }
    return false;
  }

  function stripVideoExt(name: string): string {
    return name.replace(/\.(mp4|mkv|webm|m4a|mp3|ts)$/i, "").trim() || "video";
  }

  function buildLocalFallbackOptions(baseFilename: string): VideoMenuOption[] {
    const clean = stripVideoExt(baseFilename);
    return [
      {
        videoFormat: "bestvideo[height=2160][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=2160]+bestaudio/bestvideo[height<=2160]+bestaudio/best[height<=2160]",
        kind: "video",
        badge: "2160p 4K",
        label: "2160p 4K Ultra HD (MP4 + Audio)",
        filename: `${clean}.mp4`,
        mimeType: "video/mp4",
        category: "Video",
      },
      {
        videoFormat: "bestvideo[height=1440][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=1440]+bestaudio/bestvideo[height<=1440]+bestaudio/best[height<=1440]",
        kind: "video",
        badge: "1440p 2K",
        label: "1440p 2K QHD (MP4 + Audio)",
        filename: `${clean}.mp4`,
        mimeType: "video/mp4",
        category: "Video",
      },
      {
        videoFormat: "bestvideo[height=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=1080]+bestaudio/bestvideo[height<=1080]+bestaudio/best[height<=1080]",
        kind: "video",
        badge: "1080p HD",
        label: "1080p Full HD (MP4 + Audio)",
        filename: `${clean}.mp4`,
        mimeType: "video/mp4",
        category: "Video",
      },
      {
        videoFormat: "bestvideo[height=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=720]+bestaudio/bestvideo[height<=720]+bestaudio/best[height<=720]",
        kind: "video",
        badge: "720p HD",
        label: "720p HD (MP4 + Audio)",
        filename: `${clean}.mp4`,
        mimeType: "video/mp4",
        category: "Video",
      },
      {
        videoFormat: "bestvideo[height=480][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=480]+bestaudio/bestvideo[height<=480]+bestaudio/best[height<=480]",
        kind: "video",
        badge: "480p SD",
        label: "480p SD (MP4 + Audio)",
        filename: `${clean}.mp4`,
        mimeType: "video/mp4",
        category: "Video",
      },
      {
        videoFormat: "bestvideo[height=360][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=360]+bestaudio/bestvideo[height<=360]+bestaudio/best[height<=360]",
        kind: "video",
        badge: "360p SD",
        label: "360p SD (MP4 + Audio)",
        filename: `${clean}.mp4`,
        mimeType: "video/mp4",
        category: "Video",
      },
      {
        videoFormat: "idm:audio:mp3",
        kind: "audio",
        badge: "MP3",
        label: "Audio Only (MP3)",
        filename: `${clean}.mp3`,
        mimeType: "audio/mpeg",
        category: "Music",
      },
      {
        videoFormat: "bestaudio[ext=m4a]/bestaudio",
        kind: "audio",
        badge: "M4A",
        label: "Audio Only (M4A)",
        filename: `${clean}.m4a`,
        mimeType: "audio/mp4",
        category: "Music",
      },
    ];
  }

  function requestPageVideoProbe(pageEntry: MediaEntry) {
    if (!chrome.runtime?.id) return;
    if (
      probeState &&
      probeState.url === pageEntry.url &&
      (probeState.status === "loading" || probeState.status === "ready")
    ) {
      return;
    }
    const targetUrl = pageEntry.url;
    probeState = { url: targetUrl, status: "loading" };
    render();
    try {
      chrome.runtime.sendMessage(
        {
          type: "IDM_PROBE_VIDEO_FORMATS",
          url: targetUrl,
          filename: pageEntry.filename,
          referrer: window.location.href,
        },
        (resp?: {
          ok?: boolean;
          title?: string;
          toolsReady?: boolean;
          options?: VideoMenuOption[];
        }) => {
          if (chrome.runtime.lastError || !resp) {
            if (probeState?.url === targetUrl) {
              probeState = { url: targetUrl, status: "error" };
              render();
            }
            return;
          }
          if (probeState?.url !== targetUrl) return;
          if (resp.ok && Array.isArray(resp.options) && resp.options.length > 0) {
            probeState = {
              url: targetUrl,
              status: "ready",
              title: resp.title,
              toolsReady: resp.toolsReady,
              options: resp.options,
            };
          } else {
            probeState = { url: targetUrl, status: "error" };
          }
          render();
        }
      );
    } catch {
      probeState = { url: targetUrl, status: "error" };
      render();
    }
  }

  function toggleDropdown() {
    dropdownOpen = !dropdownOpen;
    if (dropdownOpen) {
      const pageEntry = currentItems.find((i) => i.isPageVideo);
      if (pageEntry) {
        requestPageVideoProbe(pageEntry);
      }
    }
    render();
  }

  function sanitizeName(raw: string): string {
    return raw.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim().slice(0, 140);
  }

  function extractPageVideoTitle(): string {
    const selectors = [
      "ytd-watch-metadata h1 yt-formatted-string",
      "h1.ytd-watch-metadata yt-formatted-string",
      "#title h1 yt-formatted-string",
      "ytd-reel-video-renderer[is-active] h2",
      "meta[property='og:title']",
      "meta[name='title']",
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      const val = el?.getAttribute("content") || el?.textContent?.trim() || "";
      if (val && val.toLowerCase() !== "youtube") {
        return sanitizeName(val);
      }
    }
    const stripped = document.title.replace(/\s*-\s*YouTube$/i, "").trim();
    return sanitizeName(stripped || "youtube_video");
  }

  function detectVideoSiteEntry(): MediaEntry | null {
    const href = window.location.href;
    if (!isVideoSitePageUrl(href)) return null;
    const title = extractPageVideoTitle();
    return {
      url: href,
      mimeType: "video/mp4",
      filename: title.toLowerCase().endsWith(".mp4") ? title : `${title}.mp4`,
      isPageVideo: true,
    };
  }

  function isDashFragmentUrl(url: string): boolean {
    try {
      const u = new URL(url);
      if (u.hostname.endsWith(".googlevideo.com") && u.pathname.includes("/videoplayback")) {
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  }

  function scanDomMediaFallback(): MediaEntry[] {
    const found: MediaEntry[] = [];
    const seen = new Set<string>();
    const els = document.querySelectorAll("video, audio, video source, audio source");
    els.forEach((el) => {
      const src = (el as HTMLMediaElement | HTMLSourceElement).src || el.getAttribute("src") || "";
      if (!src || (!src.startsWith("http://") && !src.startsWith("https://"))) return;
      if (isDashFragmentUrl(src) || seen.has(src)) return;
      seen.add(src);
      const isAudio =
        el.tagName.toLowerCase() === "audio" ||
        el.parentElement?.tagName.toLowerCase() === "audio";
      found.push({
        url: src,
        mimeType: isAudio ? "audio/mpeg" : "video/mp4",
        filename: src.split("/").pop()?.split("?")[0] || (isAudio ? "audio.mp3" : "video.mp4"),
      });
    });
    return found;
  }

  function mergeItems(networkItems: MediaEntry[]): MediaEntry[] {
    const map = new Map<string, MediaEntry>();
    const pageEntry = detectVideoSiteEntry();
    if (pageEntry) {
      map.set(pageEntry.url, pageEntry);
    }
    for (const item of networkItems) {
      if (!isDashFragmentUrl(item.url)) {
        map.set(item.url, item);
      }
    }
    for (const domItem of scanDomMediaFallback()) {
      if (!map.has(domItem.url)) {
        map.set(domItem.url, domItem);
      }
    }
    return Array.from(map.values());
  }

  function findPrimaryVideoRect(): DOMRect | null {
    const videos = Array.from(document.querySelectorAll("video"));
    let best: { rect: DOMRect; area: number } | null = null;
    for (const v of videos) {
      const rect = v.getBoundingClientRect();
      if (rect.width < 180 || rect.height < 100) continue;
      if (rect.bottom <= 0 || rect.top >= window.innerHeight) continue;
      const area = rect.width * rect.height;
      if (!best || area > best.area) {
        best = { rect, area };
      }
    }
    return best?.rect ?? null;
  }

  function positionHost(host: HTMLElement) {
    const vRect = findPrimaryVideoRect();
    let topPx = 68;
    let rightPx = 20;

    if (vRect) {
      // Keep below sticky site headers (e.g. YouTube masthead ~56px) and inside viewport cleanly.
      const minTop =
        window.location.hostname.includes("youtube.com") && !document.fullscreenElement
          ? 68
          : 16;
      topPx = Math.max(minTop, Math.min(window.innerHeight - 44, Math.round(vRect.top + 10)));
      rightPx = Math.max(
        16,
        Math.min(window.innerWidth - 220, Math.round(window.innerWidth - vRect.right + 14))
      );
    }

    host.style.cssText = [
      "position:fixed",
      `top:${topPx}px`,
      `right:${rightPx}px`,
      "left:auto",
      "bottom:auto",
      "z-index:2147483647",
      "pointer-events:auto",
      "display:block",
      "visibility:visible",
      "opacity:1",
      "transform:none",
      "width:max-content",
      "height:auto",
      "margin:0",
      "padding:0",
      "border:none",
      "background:transparent",
    ]
      .map((s) => `${s} !important`)
      .join(";");
  }

  function schedulePositionUpdate() {
    if (rafScheduled) return;
    rafScheduled = true;
    window.requestAnimationFrame(() => {
      rafScheduled = false;
      const host = document.getElementById(ROOT_ID);
      if (host) positionHost(host);
    });
  }

  function isCurrentHostHidden(): boolean {
    const host = window.location.hostname.toLowerCase();
    return hiddenVideoSites.some((d) => {
      const clean = d.trim().toLowerCase();
      return clean.length > 0 && (host === clean || host.endsWith("." + clean));
    });
  }

  function updateStoredSetting(patch: Record<string, unknown>) {
    try {
      chrome.storage?.local.get(SETTINGS_KEY).then((res) => {
        const cur = (res?.[SETTINGS_KEY] as Record<string, unknown>) ?? {};
        return chrome.storage?.local.set({ [SETTINGS_KEY]: { ...cur, ...patch } });
      });
    } catch {
      // Ignore storage errors
    }
  }

  function render() {
    const mountParent = document.fullscreenElement || document.body || document.documentElement;
    let host = document.getElementById(ROOT_ID);
    if (!overlayEnabled || dismissed || isCurrentHostHidden() || currentItems.length === 0) {
      host?.remove();
      return;
    }

    if (!host) {
      host = document.createElement("div");
      host.id = ROOT_ID;
      mountParent.appendChild(host);
    } else if (host.parentElement !== mountParent) {
      mountParent.appendChild(host);
    }

    positionHost(host);

    const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    // Clear via DOM API instead of innerHTML so strict Trusted Types CSP (e.g. YouTube) never blocks rendering.
    shadow.replaceChildren();

    const style = document.createElement("style");
    style.textContent = `
      * { box-sizing: border-box; }
      .wrap {
        font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
        font-size: 12px;
        color: #0f172a;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
      }
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        white-space: nowrap;
        width: max-content;
        background: linear-gradient(180deg, #0284c7, #0369a1);
        color: #fff;
        border: 1px solid rgba(255,255,255,0.35);
        border-radius: 6px;
        padding: 6px 10px;
        box-shadow: 0 4px 14px rgba(0,0,0,0.42);
        cursor: pointer;
        font-weight: 600;
        line-height: 1.2;
      }
      .pill.mini {
        padding: 4px 7px;
        font-size: 11px;
        opacity: 0.9;
      }
      .pill:hover { filter: brightness(1.08); opacity: 1; }
      .icon-btn {
        background: rgba(255,255,255,0.2);
        border: none;
        color: #fff;
        border-radius: 4px;
        width: 18px;
        height: 18px;
        cursor: pointer;
        line-height: 16px;
        font-weight: 700;
        margin-left: 2px;
        padding: 0;
        flex-shrink: 0;
      }
      .menu-footer {
        display: flex;
        justify-content: space-between;
        gap: 6px;
        padding: 6px 10px;
        background: #f8fafc;
        border-top: 1px solid #e2e8f0;
      }
      .footer-btn {
        background: none;
        border: none;
        color: #475569;
        font-size: 11px;
        cursor: pointer;
        padding: 2px 4px;
        border-radius: 3px;
      }
      .footer-btn:hover { background: #e2e8f0; color: #0f172a; }
      .footer-btn.danger:hover { background: #fee2e2; color: #b91c1c; }
      .menu {
        margin-top: 6px;
        width: 348px;
        max-height: 360px;
        overflow-y: auto;
        background: #fff;
        border: 1px solid #94a3b8;
        border-radius: 7px;
        box-shadow: 0 10px 28px rgba(15,23,42,0.34);
      }
      .menu-header {
        padding: 8px 10px;
        background: linear-gradient(180deg, #f0f9ff, #e0f2fe);
        border-bottom: 1px solid #bae6fd;
      }
      .menu-title {
        font-weight: 700;
        font-size: 12px;
        color: #0369a1;
      }
      .menu-sub {
        margin-top: 2px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        font-size: 11px;
        color: #334155;
      }
      .menu-sub-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-weight: 600;
      }
      .menu-status {
        flex-shrink: 0;
        font-size: 10px;
        font-weight: 600;
        color: #0284c7;
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .menu-status.ready { color: #059669; }
      .dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: #0284c7;
        animation: idmPulse 1s ease-in-out infinite;
      }
      @keyframes idmPulse {
        0%, 100% { opacity: 0.35; }
        50% { opacity: 1; }
      }
      .section-label {
        padding: 5px 10px 4px;
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.04em;
        color: #475569;
        background: #f8fafc;
        border-bottom: 1px solid #f1f5f9;
      }
      .item {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        padding: 7px 10px;
        border-bottom: 1px solid #f1f5f9;
        cursor: pointer;
      }
      .item:last-child { border-bottom: none; }
      .item:hover { background: #e0f2fe; }
      .badge {
        padding: 2px 6px;
        border-radius: 4px;
        font-size: 10px;
        font-weight: 700;
        flex-shrink: 0;
        line-height: 1.2;
      }
      .badge-video { background: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd; }
      .badge-audio { background: #ede9fe; color: #6d28d9; border: 1px solid #ddd6fe; }
      .badge-stream { background: #fef3c7; color: #b45309; border: 1px solid #fde68a; }
      .name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; color: #0f172a; }
      .meta { color: #059669; font-size: 11px; font-weight: 600; white-space: nowrap; flex-shrink: 0; }
      .meta.muted { color: #64748b; font-weight: 500; }
    `;
    shadow.appendChild(style);

    const wrap = document.createElement("div");
    wrap.className = "wrap";

    const pill = document.createElement("div");
    pill.className = videoPanelMini && !dropdownOpen ? "pill mini" : "pill";
    const labelText = sentToast
      ? "Sent to OUNSML_Downloader"
      : videoPanelMini && !dropdownOpen
        ? (currentItems.length > 1 ? `⬇ IDM (${currentItems.length})` : "⬇ IDM")
        : currentItems.some((i) => i.isPageVideo)
          ? "⬇ Download this video"
          : `⬇ Download video/audio (${currentItems.length})`;

    const labelSpan = document.createElement("span");
    labelSpan.textContent = labelText;
    pill.appendChild(labelSpan);

    pill.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleDropdown();
    });

    const toggleBtn = document.createElement("button");
    toggleBtn.className = "icon-btn";
    toggleBtn.type = "button";
    toggleBtn.textContent = dropdownOpen ? "▴" : "▾";
    toggleBtn.title = "Formats & Panel Options";
    toggleBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleDropdown();
    });
    pill.appendChild(toggleBtn);

    const closeBtn = document.createElement("button");
    closeBtn.className = "icon-btn";
    closeBtn.type = "button";
    closeBtn.textContent = "×";
    closeBtn.title = "Hide on this page";
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      dismissed = true;
      dropdownOpen = false;
      render();
    });
    pill.appendChild(closeBtn);
    wrap.appendChild(pill);

    if (dropdownOpen) {
      const menu = document.createElement("div");
      menu.className = "menu";

      const pageEntry = currentItems.find((i) => i.isPageVideo);
      const streamItems = currentItems.filter((i) => !i.isPageVideo);

      const header = document.createElement("div");
      header.className = "menu-header";
      const hTitle = document.createElement("div");
      hTitle.className = "menu-title";
      hTitle.textContent = "Download Video / Audio";
      header.appendChild(hTitle);

      if (pageEntry) {
        const sub = document.createElement("div");
        sub.className = "menu-sub";
        const subName = document.createElement("span");
        subName.className = "menu-sub-name";
        const displayTitle =
          (probeState?.url === pageEntry.url ? probeState.title : undefined) ||
          stripVideoExt(pageEntry.filename);
        subName.textContent = displayTitle;
        subName.title = displayTitle;
        sub.appendChild(subName);

        const st = document.createElement("span");
        const isLoading = probeState?.url === pageEntry.url && probeState.status === "loading";
        const isReady = probeState?.url === pageEntry.url && probeState.status === "ready";
        st.className = isReady ? "menu-status ready" : "menu-status";
        if (isLoading) {
          const dot = document.createElement("span");
          dot.className = "dot";
          st.appendChild(dot);
          st.appendChild(document.createTextNode("Checking formats..."));
        } else if (isReady) {
          st.textContent = "Live sizes";
        } else {
          st.textContent = "MP4 / MP3";
        }
        sub.appendChild(st);
        header.appendChild(sub);
      }
      menu.appendChild(header);

      const appendSectionLabel = (text: string) => {
        const sec = document.createElement("div");
        sec.className = "section-label";
        sec.textContent = text;
        menu.appendChild(sec);
      };

      const appendOptionRow = (sourceUrl: string, opt: VideoMenuOption) => {
        const row = document.createElement("div");
        row.className = "item";

        const badge = document.createElement("span");
        badge.className = opt.kind === "audio" ? "badge badge-audio" : "badge badge-video";
        badge.textContent = opt.badge;

        const nameSpan = document.createElement("span");
        nameSpan.className = "name";
        nameSpan.textContent = opt.label;
        nameSpan.title = opt.filename;

        const sizeText = formatBytes(opt.sizeBytes);
        const metaSpan = document.createElement("span");
        metaSpan.className = sizeText ? "meta" : "meta muted";
        metaSpan.textContent = sizeText || (opt.kind === "audio" ? opt.category : "MP4");

        row.appendChild(badge);
        row.appendChild(nameSpan);
        row.appendChild(metaSpan);
        row.addEventListener("click", (e) => {
          e.stopPropagation();
          triggerDownload({
            url: sourceUrl,
            filename: opt.filename,
            mimeType: opt.mimeType,
            size: opt.sizeBytes,
            videoFormat: opt.videoFormat,
            category: opt.category,
          });
          dropdownOpen = false;
          render();
        });
        menu.appendChild(row);
      };

      if (pageEntry) {
        const activeOptions =
          probeState?.url === pageEntry.url && probeState.options?.length
            ? probeState.options
            : buildLocalFallbackOptions(pageEntry.filename);
        const videoOpts = activeOptions.filter((o) => o.kind === "video");
        const audioOpts = activeOptions.filter((o) => o.kind === "audio");

        if (videoOpts.length > 0) {
          appendSectionLabel("VIDEO QUALITY (MP4)");
          for (const opt of videoOpts) {
            appendOptionRow(pageEntry.url, opt);
          }
        }
        if (audioOpts.length > 0) {
          appendSectionLabel("AUDIO ONLY (MUSIC)");
          for (const opt of audioOpts) {
            appendOptionRow(pageEntry.url, opt);
          }
        }
      }

      if (streamItems.length > 0) {
        appendSectionLabel(pageEntry ? "DETECTED STREAMS" : "AVAILABLE VIDEO / AUDIO");
        for (const item of streamItems) {
          const row = document.createElement("div");
          row.className = "item";
          const isAudioStream = item.mimeType.toLowerCase().startsWith("audio/");

          const badge = document.createElement("span");
          badge.className = isAudioStream
            ? "badge badge-audio"
            : item.qualityLabel
              ? "badge badge-video"
              : "badge badge-stream";
          badge.textContent = item.qualityLabel
            ? item.qualityLabel.replace(/\s*\([^)]*\)/, "")
            : (item.mimeType.split("/")[1]?.toUpperCase() || (isAudioStream ? "AUDIO" : "VIDEO"));

          const nameSpan = document.createElement("span");
          nameSpan.className = "name";
          nameSpan.textContent = item.filename;
          nameSpan.title = item.url;

          const sizeText = formatBytes(item.size);
          const metaSpan = document.createElement("span");
          metaSpan.className = sizeText ? "meta" : "meta muted";
          metaSpan.textContent =
            sizeText || item.mimeType.split("/")[1]?.toUpperCase() || "MEDIA";

          row.appendChild(badge);
          row.appendChild(nameSpan);
          row.appendChild(metaSpan);
          row.addEventListener("click", (e) => {
            e.stopPropagation();
            triggerDownload({
              ...item,
              category: isAudioStream ? "Music" : "Video",
            });
            dropdownOpen = false;
            render();
          });
          menu.appendChild(row);
        }
      }

      const footer = document.createElement("div");
      footer.className = "menu-footer";

      const modeBtn = document.createElement("button");
      modeBtn.className = "footer-btn";
      modeBtn.type = "button";
      modeBtn.textContent = videoPanelMini ? "Use full bar" : "Use compact bar";
      modeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        videoPanelMini = !videoPanelMini;
        updateStoredSetting({ videoPanelMini });
        render();
      });

      const hideSiteBtn = document.createElement("button");
      hideSiteBtn.className = "footer-btn danger";
      hideSiteBtn.type = "button";
      hideSiteBtn.textContent = "Hide on this site";
      hideSiteBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const hostName = window.location.hostname.toLowerCase();
        if (hostName && !hiddenVideoSites.includes(hostName)) {
          hiddenVideoSites = [...hiddenVideoSites, hostName];
          updateStoredSetting({ hiddenVideoSites });
        }
        dismissed = true;
        dropdownOpen = false;
        render();
      });

      footer.appendChild(modeBtn);
      footer.appendChild(hideSiteBtn);
      menu.appendChild(footer);

      wrap.appendChild(menu);
    }

    shadow.appendChild(wrap);
  }

  function triggerDownload(item: MediaEntry) {
    try {
      sentToast = true;
      render();
      window.setTimeout(() => {
        sentToast = false;
        render();
      }, 1500);
      chrome.runtime.sendMessage({
        type: "IDM_DOWNLOAD_MEDIA",
        url: item.url,
        filename: item.filename,
        mimeType: item.mimeType,
        size: item.size,
        referrer: window.location.href,
        videoFormat: item.videoFormat,
        category: item.category,
      });
    } catch {
      // Ignore extension context invalidation
    }
  }

  function notifyBackgroundPageVideo(pageEntry: MediaEntry | null) {
    if (!pageEntry || !chrome.runtime?.id) return;
    const key = `${pageEntry.url}|${pageEntry.filename}`;
    if (key === lastReportedPageUrl) return;
    lastReportedPageUrl = key;
    try {
      chrome.runtime.sendMessage({
        type: "IDM_PAGE_VIDEO_READY",
        entry: pageEntry,
      });
    } catch {
      // Ignore
    }
  }

  function syncItemsNow() {
    const pageEntry = detectVideoSiteEntry();
    notifyBackgroundPageVideo(pageEntry);
    currentItems = mergeItems(networkItemsCache);
    render();
  }

  function matchesModifierKey(e: MouseEvent, spec: string): boolean {
    switch (spec) {
      case "Alt":
        return e.altKey && !e.ctrlKey;
      case "Ctrl":
        return e.ctrlKey && !e.altKey;
      case "Shift":
        return e.shiftKey && !e.ctrlKey && !e.altKey;
      case "Ctrl+Alt":
        return e.ctrlKey && e.altKey;
      default:
        return false;
    }
  }

  const reportAltBypass = (e: MouseEvent) => {
    if (!chrome.runtime?.id) return;
    if (matchesModifierKey(e, preventDownloadKey)) {
      try {
        chrome.runtime.sendMessage({
          type: "IDM_ALT_BYPASS",
          ts: Date.now(),
        });
      } catch {
        // Ignore extension context invalidation
      }
      return;
    }
    if (matchesModifierKey(e, forceDownloadKey)) {
      try {
        chrome.runtime.sendMessage({
          type: "IDM_FORCE_DOWNLOAD",
          ts: Date.now(),
        });
      } catch {
        // Ignore extension context invalidation
      }
      if (e.type === "click" && e.button === 0) {
        const target = e.target as Element | null;
        const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
        const href = anchor?.href || "";
        if (
          href &&
          (href.startsWith("http://") ||
            href.startsWith("https://") ||
            href.startsWith("ftp://") ||
            href.toLowerCase().startsWith("magnet:"))
        ) {
          e.preventDefault();
          e.stopPropagation();
          try {
            chrome.runtime.sendMessage({
              type: "IDM_DOWNLOAD_MEDIA",
              url: href,
              referrer: window.location.href,
            });
          } catch {
            // Ignore invalidated context
          }
        }
      }
    }
  };
  const onMagnetLinkClick = (e: MouseEvent) => {
    if (!magnetInterceptEnabled || matchesModifierKey(e, preventDownloadKey) || e.button !== 0 || !chrome.runtime?.id) return;
    const target = e.target as Element | null;
    const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
    const href = anchor?.getAttribute("href") || "";
    if (!href.toLowerCase().startsWith("magnet:")) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      chrome.runtime.sendMessage({
        type: "IDM_DOWNLOAD_MEDIA",
        url: href,
        referrer: window.location.href,
      });
    } catch {
      // Ignore invalidated context
    }
  };
  window.addEventListener("mousedown", reportAltBypass, true);
  window.addEventListener("click", reportAltBypass, true);
  window.addEventListener("click", onMagnetLinkClick, true);

  function collectSelectedLinks(): string[] {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    const anchors = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"));
    for (let r = 0; r < sel.rangeCount; r++) {
      const range = sel.getRangeAt(r);
      for (const a of anchors) {
        try {
          if (!range.intersectsNode(a)) continue;
        } catch {
          continue;
        }
        const href = a.href;
        if (
          href &&
          (href.startsWith("http://") ||
            href.startsWith("https://") ||
            href.startsWith("ftp://")) &&
          !seen.has(href)
        ) {
          seen.add(href);
          out.push(href);
        }
      }
    }
    return out;
  }

  const onRuntimeMessage = (
    msg: { type?: string; items?: unknown },
    _sender: chrome.runtime.MessageSender,
    sendResponse: (resp: unknown) => void
  ) => {
    if (msg?.type === "IDM_MEDIA_UPDATE" && Array.isArray(msg.items)) {
      networkItemsCache = msg.items as MediaEntry[];
      syncItemsNow();
    } else if (msg?.type === "IDM_GET_SELECTED_LINKS") {
      sendResponse({ links: collectSelectedLinks() });
      return false;
    }
  };
  chrome.runtime.onMessage.addListener(onRuntimeMessage);

  function handleUrlTransition() {
    if (!chrome.runtime?.id) {
      cleanup();
      return;
    }
    if (window.location.href !== lastHref) {
      lastHref = window.location.href;
      dismissed = false;
      dropdownOpen = false;
      probeState = null;
      networkItemsCache = [];
      lastReportedPageUrl = "";
      syncItemsNow();
    } else if (isVideoSitePageUrl(window.location.href)) {
      syncItemsNow();
    }
  }

  const onDocumentClick = (e: MouseEvent) => {
    if (!dropdownOpen) return;
    const host = document.getElementById(ROOT_ID);
    if (host && typeof e.composedPath === "function" && e.composedPath().includes(host)) {
      return;
    }
    dropdownOpen = false;
    render();
  };

  const onYtNavigateFinish = () => {
    window.setTimeout(handleUrlTransition, 150);
    window.setTimeout(syncItemsNow, 800);
  };
  const onYtPageData = () => {
    window.setTimeout(syncItemsNow, 150);
  };
  const onFullscreenChange = () => {
    window.setTimeout(render, 80);
  };

  document.addEventListener("click", onDocumentClick);
  window.addEventListener("yt-navigate-finish", onYtNavigateFinish);
  window.addEventListener("yt-page-data-updated", onYtPageData);
  window.addEventListener("popstate", handleUrlTransition);
  window.addEventListener("resize", schedulePositionUpdate);
  window.addEventListener("scroll", schedulePositionUpdate, { passive: true });
  document.addEventListener("fullscreenchange", onFullscreenChange);

  const pollTimer = window.setInterval(() => {
    handleUrlTransition();
  }, 600);

  const onStorageChanged = (
    changes: { [key: string]: chrome.storage.StorageChange },
    areaName: string
  ) => {
    if (areaName === "local" && changes[SETTINGS_KEY]) {
      const next = changes[SETTINGS_KEY].newValue as {
        enabled?: boolean;
        captureMediaSniffer?: boolean;
        interceptMagnets?: boolean;
        videoPanelMini?: boolean;
        hiddenVideoSites?: string[];
        preventDownloadKey?: string;
        forceDownloadKey?: string;
      } | null;
      overlayEnabled = next?.enabled !== false && next?.captureMediaSniffer !== false;
      magnetInterceptEnabled = next?.enabled !== false && next?.interceptMagnets !== false;
      videoPanelMini = Boolean(next?.videoPanelMini);
      hiddenVideoSites = Array.isArray(next?.hiddenVideoSites) ? next.hiddenVideoSites : [];
      if (typeof next?.preventDownloadKey === "string") {
        preventDownloadKey = next.preventDownloadKey;
      }
      if (typeof next?.forceDownloadKey === "string") {
        forceDownloadKey = next.forceDownloadKey;
      }
      render();
    }
  };
  chrome.storage?.onChanged.addListener(onStorageChanged);

  function cleanup() {
    window.clearInterval(pollTimer);
    document.removeEventListener("click", onDocumentClick);
    window.removeEventListener("mousedown", reportAltBypass, true);
    window.removeEventListener("click", reportAltBypass, true);
    window.removeEventListener("click", onMagnetLinkClick, true);
    window.removeEventListener("yt-navigate-finish", onYtNavigateFinish);
    window.removeEventListener("yt-page-data-updated", onYtPageData);
    window.removeEventListener("popstate", handleUrlTransition);
    window.removeEventListener("resize", schedulePositionUpdate);
    window.removeEventListener("scroll", schedulePositionUpdate);
    document.removeEventListener("fullscreenchange", onFullscreenChange);
    try {
      chrome.runtime.onMessage.removeListener(onRuntimeMessage);
      chrome.storage?.onChanged.removeListener(onStorageChanged);
    } catch {
      // Ignore invalidated context
    }
    document.getElementById(ROOT_ID)?.remove();
  }
  winAny.__idmCloneCleanup = cleanup;

  void chrome.storage?.local
    .get(SETTINGS_KEY)
    .then((res) => {
      const saved = res?.[SETTINGS_KEY] as {
        enabled?: boolean;
        captureMediaSniffer?: boolean;
        interceptMagnets?: boolean;
        videoPanelMini?: boolean;
        hiddenVideoSites?: string[];
        preventDownloadKey?: string;
        forceDownloadKey?: string;
      } | null;
      if (saved) {
        overlayEnabled = saved.enabled !== false && saved.captureMediaSniffer !== false;
        magnetInterceptEnabled = saved.enabled !== false && saved.interceptMagnets !== false;
        videoPanelMini = Boolean(saved.videoPanelMini);
        hiddenVideoSites = Array.isArray(saved.hiddenVideoSites) ? saved.hiddenVideoSites : [];
        if (typeof saved.preventDownloadKey === "string") {
          preventDownloadKey = saved.preventDownloadKey;
        }
        if (typeof saved.forceDownloadKey === "string") {
          forceDownloadKey = saved.forceDownloadKey;
        }
      }
      render();
    })
    .catch(() => {});

  syncItemsNow();
  try {
    chrome.runtime.sendMessage({ type: "IDM_GET_TAB_MEDIA" }, (resp) => {
      if (chrome.runtime.lastError) return;
      networkItemsCache = (resp?.items as MediaEntry[]) ?? [];
      syncItemsNow();
    });
  } catch {
    // Ignore
  }
})();
