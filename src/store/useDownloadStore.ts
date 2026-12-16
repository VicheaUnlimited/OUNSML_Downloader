import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { playCompletionChime, playErrorChime } from "../utils/sound";

const recentlyDeletedIds = new Set<string>();
function markRecentlyDeleted(ids: string[]) {
  for (const id of ids) {
    recentlyDeletedIds.add(id);
    window.setTimeout(() => recentlyDeletedIds.delete(id), 30_000);
  }
}
import type {
  AddDownloadRequest,
  AppSettings,
  BatchCheckItem,
  Category,
  DownloadDetail,
  DownloadTask,
  DuplicateCheckResult,
  EngineEvent,
  GrabbedLink,
  GrabberProject,
  PostAction,
  ProbePreview,
  ProgressSnapshot,
  QueueConfig,
  SidebarFilter,
  SiteLogin,
  UiLanguage,
  UiTheme,
  UpdateCheckResult,
  VideoToolsStatus,
  ZipEntryPreview,
} from "../types/download";

interface DownloadStoreState {
  tasks: DownloadTask[];
  snapshots: Record<string, ProgressSnapshot>;
  detailsCache: Record<string, DownloadDetail>;
  queues: QueueConfig[];
  siteLogins: SiteLogin[];
  grabberProjects: GrabberProject[];
  settings: AppSettings | null;
  videoToolsStatus: VideoToolsStatus | null;
  installingVideoTools: boolean;
  browserHostStatus: string;
  selectedIds: string[];
  activeFilter: SidebarFilter;
  searchQuery: string;
  focusSearchNonce: number;
  detailDownloadId: string | null;
  propertiesTargetId: string | null;
  refreshTargetId: string | null;
  pendingConfirmRequest: AddDownloadRequest | null;
  grabberInitialUrl: string | null;
  batchInitialUrls: string[] | null;
  authPrompt: { downloadId: string; url: string; host: string } | null;
  powerCountdown: { queueId: string; action: "sleep" | "hibernate" | "shutdown" } | null;
  completedAlerts: DownloadTask[];
  showAddUrl: boolean;
  showBatchDialog: boolean;
  showGrabberDialog: boolean;
  showScheduler: boolean;
  showOptions: boolean;
  showUpdateDialog: boolean;
  autoStartUpdate: boolean;
  showAboutDialog: boolean;
  updateCheckResult: UpdateCheckResult | null;
  checkingUpdates: boolean;
  queueCompleteAlert: { queueId: string; postAction: PostAction } | null;
  errorBanner: string | null;

  initialize: () => Promise<() => void>;
  initializeStandaloneProgress: (downloadId: string) => Promise<() => void>;
  setActiveFilter: (filter: SidebarFilter) => void;
  setSearchQuery: (q: string) => void;
  setSelectedIds: (ids: string[]) => void;
  openDetail: (id: string | null, titleHint?: string | null) => Promise<void>;
  setPropertiesTargetId: (id: string | null) => void;
  setPendingConfirmRequest: (req: AddDownloadRequest | null) => void;
  dismissCompletedAlert: (id: string) => void;
  setShowAddUrl: (open: boolean) => void;
  setShowBatchDialog: (open: boolean) => void;
  setShowGrabberDialog: (open: boolean) => void;
  setShowScheduler: (open: boolean) => void;
  setShowOptions: (open: boolean) => void;
  setShowUpdateDialog: (open: boolean) => void;
  requestImmediateUpdate: () => void;
  clearAutoStartUpdate: () => void;
  setShowAboutDialog: (open: boolean) => void;
  setRefreshTargetId: (id: string | null) => void;
  dismissQueueAlert: () => void;
  clearError: () => void;
  triggerFocusSearch: () => void;
  setGrabberInitialUrl: (url: string | null) => void;
  setBatchInitialUrls: (urls: string[] | null) => void;
  dismissAuthPrompt: () => void;
  dismissPowerCountdown: () => void;

  fetchDetail: (id: string) => Promise<void>;
  probeUrlPreview: (
    url: string,
    headers?: Record<string, string> | null,
    hintFilename?: string | null
  ) => Promise<ProbePreview>;
  scanSiteLinks: (
    rootUrl: string,
    maxDepth: number,
    sameDomainOnly: boolean,
    extensionsFilter: string[]
  ) => Promise<GrabbedLink[]>;
  addDownload: (req: AddDownloadRequest) => Promise<DownloadTask>;
  addBatchDownloads: (requests: AddDownloadRequest[]) => Promise<void>;
  startDownloads: (ids: string[]) => Promise<void>;
  pauseDownloads: (ids: string[]) => Promise<void>;
  stopAll: () => Promise<void>;
  deleteDownloads: (ids: string[], deleteFilesOnDisk: boolean) => Promise<void>;
  deleteCompletedDownloads: () => Promise<string[]>;
  refreshAddress: (
    id: string,
    newUrl: string,
    newHeaders?: Record<string, string> | null
  ) => Promise<void>;
  setDownloadSpeedLimit: (id: string, limitBps: number | null) => Promise<void>;
  setGlobalSpeedLimit: (limitBps: number | null) => Promise<void>;
  setLanguage: (lang: UiLanguage) => Promise<void>;
  setTheme: (theme: UiTheme) => Promise<void>;
  toggleDropTarget: (show: boolean) => Promise<void>;
  checkForUpdates: (manifestUrl?: string | null) => Promise<UpdateCheckResult>;
  saveSettings: (settings: AppSettings) => Promise<void>;
  upsertQueue: (queue: QueueConfig) => Promise<void>;
  deleteQueue: (queueId: string) => Promise<void>;
  startQueueNow: (queueId: string) => Promise<void>;
  stopQueueNow: (queueId: string) => Promise<void>;
  moveDownloadToQueue: (id: string, queueId: string) => Promise<void>;
  updateDownloadProperties: (params: {
    id: string;
    url: string;
    filename: string;
    destDir: string;
    category: Category;
    customCategory?: string | null;
    maxConnections: number;
    description?: string | null;
    mirrors: string[];
  }) => Promise<DownloadTask>;
  checkDuplicateOrExists: (
    url: string,
    filename?: string | null,
    destDir?: string | null,
    category?: Category | null,
    customCategory?: string | null
  ) => Promise<DuplicateCheckResult>;
  batchCheckUrls: (urls: string[]) => Promise<BatchCheckItem[]>;
  previewRemoteZip: (
    url: string,
    headers?: Record<string, string> | null
  ) => Promise<ZipEntryPreview[]>;
  downloadZipEntry: (
    url: string,
    headers: Record<string, string> | null,
    entry: ZipEntryPreview,
    destDir?: string | null
  ) => Promise<DownloadTask>;
  fetchGrabberProjects: () => Promise<void>;
  upsertGrabberProject: (project: GrabberProject) => Promise<GrabberProject>;
  deleteGrabberProject: (id: string) => Promise<void>;
  openFile: (id: string) => Promise<void>;
  openFolder: (id: string) => Promise<void>;
  installBrowserIntegration: (
    chromiumIds: string[],
    firefoxIds: string[]
  ) => Promise<string[]>;
  executePostActionExit: () => Promise<void>;
  executePowerAction: (action: PostAction) => Promise<void>;
  toggleSpeedLimiter: (enabled: boolean, limitBps?: number) => Promise<void>;
  redownloadTask: (id: string) => Promise<void>;
  moveQueueItem: (id: string, delta: number) => Promise<void>;
  updateCompletionOptions: (
    id: string,
    openFile: boolean,
    openFolder: boolean,
    description?: string | null,
    mirrors?: string[] | null
  ) => Promise<void>;
  exportEf2: (ids?: string[]) => Promise<string>;
  importEf2: (
    content: string,
    queueId?: string | null,
    startImmediately?: boolean
  ) => Promise<DownloadTask[]>;
  fetchSiteLogins: () => Promise<void>;
  upsertSiteLogin: (login: SiteLogin) => Promise<SiteLogin>;
  deleteSiteLogin: (id: string) => Promise<void>;
  submitSiteLoginAndResume: (
    downloadId: string,
    username: string,
    password: string,
    saveForSite: boolean
  ) => Promise<void>;
  fetchVideoToolsStatus: () => Promise<VideoToolsStatus | null>;
  installVideoTools: () => Promise<VideoToolsStatus>;
}

export const isTauriEnv = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function applyThemeToDom(theme?: UiTheme | string | null) {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", theme === "dark");
}

export const useDownloadStore = create<DownloadStoreState>((set, get) => ({
  tasks: [],
  snapshots: {},
  detailsCache: {},
  queues: [],
  siteLogins: [],
  grabberProjects: [],
  settings: null,
  videoToolsStatus: null,
  installingVideoTools: false,
  browserHostStatus: "Checking...",
  selectedIds: [],
  activeFilter: "All Downloads",
  searchQuery: "",
  focusSearchNonce: 0,
  detailDownloadId: null,
  propertiesTargetId: null,
  refreshTargetId: null,
  pendingConfirmRequest: null,
  grabberInitialUrl: null,
  batchInitialUrls: null,
  authPrompt: null,
  powerCountdown: null,
  completedAlerts: [],
  showAddUrl: false,
  showBatchDialog: false,
  showGrabberDialog: false,
  showScheduler: false,
  showOptions: false,
  showUpdateDialog: false,
  autoStartUpdate: false,
  showAboutDialog: false,
  updateCheckResult: null,
  checkingUpdates: false,
  queueCompleteAlert: null,
  errorBanner: null,

  setActiveFilter: (filter) => set({ activeFilter: filter }),
  setSearchQuery: (q) => set({ searchQuery: q }),
  setSelectedIds: (ids) => set({ selectedIds: ids }),
  openDetail: async (id, titleHint) => {
    if (id && isTauriEnv() && typeof window !== "undefined") {
      const mode = new URLSearchParams(window.location.search).get("mode");
      if (mode !== "progress") {
        const task = get().tasks.find((t) => t.id === id);
        await invoke("open_progress_window", {
          id,
          titleHint: titleHint ?? task?.filename ?? null,
        });
        return;
      }
    }
    set({ detailDownloadId: id });
    if (id) {
      void get().fetchDetail(id);
    }
  },
  setPendingConfirmRequest: (req) => set({ pendingConfirmRequest: req }),
  setPropertiesTargetId: (id) => set({ propertiesTargetId: id }),
  dismissCompletedAlert: (id) =>
    set((state) => ({
      completedAlerts: state.completedAlerts.filter((t) => t.id !== id),
    })),
  setShowAddUrl: (open) => set({ showAddUrl: open }),
  setShowBatchDialog: (open) => set({ showBatchDialog: open }),
  setShowGrabberDialog: (open) => set({ showGrabberDialog: open }),
  setShowScheduler: (open) => set({ showScheduler: open }),
  setShowOptions: (open) => set({ showOptions: open }),
  setShowUpdateDialog: (open) =>
    set((state) => ({
      showUpdateDialog: open,
      autoStartUpdate: open ? state.autoStartUpdate : false,
    })),
  requestImmediateUpdate: () =>
    set({ showUpdateDialog: true, autoStartUpdate: true }),
  clearAutoStartUpdate: () => set({ autoStartUpdate: false }),
  setShowAboutDialog: (open) => set({ showAboutDialog: open }),
  setRefreshTargetId: (id) => set({ refreshTargetId: id }),
  dismissQueueAlert: () => set({ queueCompleteAlert: null }),
  clearError: () => set({ errorBanner: null }),
  triggerFocusSearch: () => set((s) => ({ focusSearchNonce: s.focusSearchNonce + 1 })),
  setGrabberInitialUrl: (url) => set({ grabberInitialUrl: url }),
  setBatchInitialUrls: (urls) => set({ batchInitialUrls: urls }),
  dismissAuthPrompt: () => set({ authPrompt: null }),
  dismissPowerCountdown: () => set({ powerCountdown: null }),

  initialize: async () => {
    if (!isTauriEnv()) {
      return () => {};
    }
    try {
      const [tasks, queues, settings, hostStatus, siteLogins, videoToolsStatus, grabberProjects] = await Promise.all([
        invoke<DownloadTask[]>("list_downloads"),
        invoke<QueueConfig[]>("list_queues"),
        invoke<AppSettings>("get_settings"),
        invoke<string>("get_browser_host_status"),
        invoke<SiteLogin[]>("list_site_logins"),
        invoke<VideoToolsStatus>("get_video_tools_status"),
        invoke<GrabberProject[]>("list_grabber_projects"),
      ]);
      applyThemeToDom(settings.theme);
      set({
        tasks,
        queues,
        settings,
        browserHostStatus: hostStatus,
        siteLogins,
        videoToolsStatus,
        grabberProjects,
      });
    } catch (e) {
      set({ errorBanner: String(e) });
    }

    const unlistenEngine = await listen<EngineEvent>("engine-event", (event) => {
      const payload = event.payload;
      if (payload.type === "task_added") {
        recentlyDeletedIds.delete(payload.task.id);
        set((state) => ({
          tasks: [payload.task, ...state.tasks.filter((t) => t.id !== payload.task.id)],
        }));
      } else if (payload.type === "task_updated") {
        if (recentlyDeletedIds.has(payload.task.id)) {
          return;
        }
        const existingTask = get().tasks.find((t) => t.id === payload.task.id);
        if (!existingTask) {
          return;
        }
        const becameCompleted =
          payload.task.status === "completed" &&
          existingTask.status !== "completed";
        const becameError =
          payload.task.status === "error" &&
          existingTask.status !== "error";

        set((state) => {
          const prevTask = state.tasks.find((t) => t.id === payload.task.id);
          if (!prevTask) return state;
          const nextTasks = state.tasks.map((t) =>
            t.id === payload.task.id ? payload.task : t
          );

          const nextSnapshots = { ...state.snapshots };
          if (
            payload.task.status !== "downloading" &&
            payload.task.status !== "merging" &&
            payload.task.status !== "verifying" &&
            payload.task.status !== "probing"
          ) {
            delete nextSnapshots[payload.task.id];
          }

          return {
            tasks: nextTasks,
            snapshots: nextSnapshots,
          };
        });
        if (get().settings?.play_sounds !== false) {
          if (becameCompleted) {
            playCompletionChime();
          } else if (becameError) {
            playErrorChime();
          }
        }
        if (get().detailDownloadId === payload.task.id) {
          void get().fetchDetail(payload.task.id);
        }
      } else if (payload.type === "task_removed") {
        markRecentlyDeleted([payload.download_id]);
        set((state) => {
          const nextSnapshots = { ...state.snapshots };
          delete nextSnapshots[payload.download_id];
          return {
            tasks: state.tasks.filter((t) => t.id !== payload.download_id),
            selectedIds: state.selectedIds.filter((id) => id !== payload.download_id),
            snapshots: nextSnapshots,
            detailDownloadId:
              state.detailDownloadId === payload.download_id ? null : state.detailDownloadId,
          };
        });
      } else if (payload.type === "progress_batch") {
        set((state) => {
          const nextSnapshots = { ...state.snapshots };
          for (const snap of payload.snapshots) {
            nextSnapshots[snap.download_id] = snap;
          }
          return { snapshots: nextSnapshots };
        });
      } else if (payload.type === "queue_completed") {
        if (
          payload.post_action === "sleep" ||
          payload.post_action === "hibernate" ||
          payload.post_action === "shutdown"
        ) {
          set({
            powerCountdown: {
              queueId: payload.queue_id,
              action: payload.post_action,
            },
          });
        } else if (payload.post_action === "notify" || payload.post_action === "exit") {
          set({
            queueCompleteAlert: {
              queueId: payload.queue_id,
              postAction: payload.post_action,
            },
          });
        }
      } else if (payload.type === "auth_required") {
        set({
          authPrompt: {
            downloadId: payload.download_id,
            url: payload.url,
            host: payload.host,
          },
        });
      }
    });

    const unlistenGrabber = await listen<string>(
      "browser-open-grabber",
      (event) => {
        set({ grabberInitialUrl: event.payload, showGrabberDialog: true });
      }
    );

    const unlistenBatchUrls = await listen<string[]>(
      "browser-open-batch-urls",
      (event) => {
        set({ batchInitialUrls: event.payload, showBatchDialog: true });
      }
    );

    const unlistenSettings = await listen<AppSettings>(
      "settings-updated",
      (event) => {
        applyThemeToDom(event.payload.theme);
        set({ settings: event.payload });
      }
    );

    return () => {
      unlistenEngine();
      unlistenGrabber();
      unlistenBatchUrls();
      unlistenSettings();
    };
  },

  initializeStandaloneProgress: async (downloadId) => {
    if (!isTauriEnv()) {
      return () => {};
    }
    try {
      const [settings, detail] = await Promise.all([
        invoke<AppSettings>("get_settings"),
        invoke<DownloadDetail>("get_download_detail", { id: downloadId }),
      ]);
      applyThemeToDom(settings.theme);
      set({
        settings,
        tasks: [detail.task],
        detailsCache: { [downloadId]: detail },
        detailDownloadId: downloadId,
      });
    } catch (e) {
      set({ errorBanner: String(e) });
    }

    const unlistenEngine = await listen<EngineEvent>("engine-event", (event) => {
      const payload = event.payload;
      if (payload.type === "task_updated" && payload.task.id === downloadId) {
        set((state) => {
          const nextSnapshots = { ...state.snapshots };
          if (
            payload.task.status !== "downloading" &&
            payload.task.status !== "merging" &&
            payload.task.status !== "verifying" &&
            payload.task.status !== "probing"
          ) {
            delete nextSnapshots[downloadId];
          }
          return {
            tasks: [payload.task],
            snapshots: nextSnapshots,
          };
        });
        void get().fetchDetail(downloadId);
      } else if (payload.type === "progress_batch") {
        const match = payload.snapshots.find((s) => s.download_id === downloadId);
        if (match) {
          set((state) => ({
            snapshots: { ...state.snapshots, [downloadId]: match },
          }));
        }
      } else if (payload.type === "task_removed" && payload.download_id === downloadId) {
        set({ detailDownloadId: null });
      }
    });

    return () => {
      unlistenEngine();
    };
  },

  fetchDetail: async (id) => {
    if (!isTauriEnv()) return;
    try {
      const detail = await invoke<DownloadDetail>("get_download_detail", { id });
      set((state) => ({
        tasks: state.tasks.some((t) => t.id === id)
          ? state.tasks.map((t) => (t.id === id ? detail.task : t))
          : [detail.task, ...state.tasks],
        detailsCache: { ...state.detailsCache, [id]: detail },
      }));
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  probeUrlPreview: async (url, headers = null, hintFilename = null) => {
    return invoke<ProbePreview>("probe_url_preview", {
      url,
      headers,
      hintFilename,
    });
  },

  scanSiteLinks: async (rootUrl, maxDepth, sameDomainOnly, extensionsFilter) => {
    return invoke<GrabbedLink[]>("scan_site_links", {
      rootUrl,
      maxDepth,
      sameDomainOnly,
      extensionsFilter,
    });
  },

  addDownload: async (request) => {
    try {
      const task = await invoke<DownloadTask>("add_download", { request });
      if (!isTauriEnv() && request.start_immediately && get().settings?.show_progress_dialog_on_start) {
        await get().openDetail(task.id, task.filename);
      }
      return task;
    } catch (e) {
      set({ errorBanner: String(e) });
      throw e;
    }
  },

  addBatchDownloads: async (requests) => {
    try {
      await invoke<DownloadTask[]>("add_batch_downloads", { requests });
    } catch (e) {
      set({ errorBanner: String(e) });
      throw e;
    }
  },

  startDownloads: async (ids) => {
    try {
      await Promise.all(ids.map((id) => invoke("start_download", { id })));
      if (ids.length === 1 && get().settings?.show_progress_dialog_on_start) {
        void get().openDetail(ids[0]);
      }
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  pauseDownloads: async (ids) => {
    try {
      await Promise.all(ids.map((id) => invoke("pause_download", { id })));
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  stopAll: async () => {
    try {
      await invoke("stop_all_downloads");
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  deleteDownloads: async (ids, deleteFilesOnDisk) => {
    markRecentlyDeleted(ids);
    const idSet = new Set(ids);
    set((state) => {
      const nextSnapshots = { ...state.snapshots };
      for (const id of ids) delete nextSnapshots[id];
      return {
        tasks: state.tasks.filter((t) => !idSet.has(t.id)),
        selectedIds: state.selectedIds.filter((id) => !idSet.has(id)),
        snapshots: nextSnapshots,
      };
    });
    try {
      await invoke("delete_downloads", { ids, deleteFilesOnDisk });
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  deleteCompletedDownloads: async () => {
    try {
      const removed = await invoke<string[]>("delete_completed_downloads");
      return removed;
    } catch (e) {
      set({ errorBanner: String(e) });
      return [];
    }
  },

  refreshAddress: async (id, newUrl, newHeaders = null) => {
    try {
      await invoke("refresh_download_address", { id, newUrl, newHeaders });
      await invoke("start_download", { id });
    } catch (e) {
      set({ errorBanner: String(e) });
      throw e;
    }
  },

  setDownloadSpeedLimit: async (id, limitBps) => {
    try {
      await invoke("set_download_speed_limit", { id, limitBps });
      await get().fetchDetail(id);
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  setGlobalSpeedLimit: async (limitBps) => {
    const s = get().settings;
    if (!s) return;
    await get().saveSettings({
      ...s,
      global_speed_limit_bps: limitBps,
      speed_limiter_enabled: limitBps != null && limitBps > 0,
    });
  },

  setLanguage: async (lang) => {
    const s = get().settings;
    if (!s) return;
    await get().saveSettings({ ...s, language: lang });
  },

  setTheme: async (theme) => {
    applyThemeToDom(theme);
    const s = get().settings;
    if (!s) return;
    await get().saveSettings({ ...s, theme });
  },

  toggleDropTarget: async (show) => {
    if (isTauriEnv()) {
      await invoke("toggle_drop_target", { show });
    }
    const s = get().settings;
    if (s) {
      const next = { ...s, show_drop_target: show };
      await invoke("update_settings", { settings: next });
      set({ settings: next });
    }
  },

  checkForUpdates: async (manifestUrl) => {
    set({ checkingUpdates: true });
    try {
      const res = await invoke<UpdateCheckResult>("check_for_updates", {
        manifestUrl: manifestUrl ?? null,
      });
      set({ updateCheckResult: res });
      return res;
    } catch (e) {
      const fallback: UpdateCheckResult = {
        current_version: "",
        latest_version: null,
        update_available: false,
        release_notes: null,
        download_url: null,
        checked_at: Math.floor(Date.now() / 1000),
        message: `Update check failed: ${String(e)}`,
      };
      set({ updateCheckResult: fallback });
      return fallback;
    } finally {
      set({ checkingUpdates: false });
    }
  },

  saveSettings: async (settings) => {
    try {
      applyThemeToDom(settings.theme);
      await invoke("update_settings", { settings });
      if (isTauriEnv()) {
        await invoke("toggle_drop_target", { show: settings.show_drop_target });
      }
      set({ settings });
    } catch (e) {
      set({ errorBanner: String(e) });
      throw e;
    }
  },

  upsertQueue: async (queue) => {
    try {
      await invoke("upsert_queue", { queue });
      const queues = await invoke<QueueConfig[]>("list_queues");
      set({ queues });
    } catch (e) {
      set({ errorBanner: String(e) });
      throw e;
    }
  },

  deleteQueue: async (queueId) => {
    try {
      await invoke("delete_queue", { queueId });
      const [queues, tasks] = await Promise.all([
        invoke<QueueConfig[]>("list_queues"),
        invoke<DownloadTask[]>("list_downloads"),
      ]);
      set({ queues, tasks });
    } catch (e) {
      set({ errorBanner: String(e) });
      throw e;
    }
  },

  startQueueNow: async (queueId) => {
    try {
      await invoke("start_queue_now", { queueId });
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  stopQueueNow: async (queueId) => {
    try {
      await invoke("stop_queue_now", { queueId });
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  moveDownloadToQueue: async (id, queueId) => {
    try {
      await invoke("move_download_to_queue", { id, queueId });
      set((state) => ({
        tasks: state.tasks.map((t) => (t.id === id ? { ...t, queue_id: queueId } : t)),
      }));
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  updateDownloadProperties: async (params) => {
    try {
      const updated = await invoke<DownloadTask>("update_download_properties", {
        id: params.id,
        url: params.url,
        filename: params.filename,
        destDir: params.destDir,
        category: params.category,
        customCategory: params.customCategory ?? null,
        maxConnections: params.maxConnections,
        description: params.description ?? null,
        mirrors: params.mirrors,
      });
      set((state) => ({
        tasks: state.tasks.map((t) => (t.id === updated.id ? updated : t)),
      }));
      return updated;
    } catch (e) {
      set({ errorBanner: String(e) });
      throw e;
    }
  },

  checkDuplicateOrExists: async (
    url,
    filename = null,
    destDir = null,
    category = null,
    customCategory = null
  ) => {
    return invoke<DuplicateCheckResult>("check_duplicate_or_exists", {
      url,
      filename,
      destDir,
      category,
      customCategory,
    });
  },

  batchCheckUrls: async (urls) => {
    return invoke<BatchCheckItem[]>("batch_check_urls", { urls });
  },

  previewRemoteZip: async (url, headers = null) => {
    return invoke<ZipEntryPreview[]>("preview_remote_zip", { url, headers });
  },

  downloadZipEntry: async (url, headers, entry, destDir = null) => {
    return invoke<DownloadTask>("download_zip_entry", {
      url,
      headers,
      entry,
      destDir,
    });
  },

  fetchGrabberProjects: async () => {
    if (!isTauriEnv()) return;
    const grabberProjects = await invoke<GrabberProject[]>("list_grabber_projects");
    set({ grabberProjects });
  },

  upsertGrabberProject: async (project) => {
    const saved = await invoke<GrabberProject>("upsert_grabber_project", { project });
    await get().fetchGrabberProjects();
    return saved;
  },

  deleteGrabberProject: async (id) => {
    await invoke("delete_grabber_project", { id });
    await get().fetchGrabberProjects();
  },

  openFile: async (id) => {
    try {
      await invoke("open_downloaded_file", { id });
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  openFolder: async (id) => {
    try {
      await invoke("open_containing_folder", { id });
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  installBrowserIntegration: async (chromiumIds, firefoxIds) => {
    try {
      const res = await invoke<string[]>("install_browser_integration", {
        chromiumIds,
        firefoxIds,
      });
      const hostStatus = await invoke<string>("get_browser_host_status");
      set({ browserHostStatus: hostStatus });
      return res;
    } catch (e) {
      set({ errorBanner: String(e) });
      throw e;
    }
  },

  executePostActionExit: async () => {
    if (isTauriEnv()) {
      await invoke("execute_post_action_exit");
    }
  },

  executePowerAction: async (action) => {
    if (isTauriEnv()) {
      await invoke("execute_power_action", { action });
    }
    set({ powerCountdown: null });
  },

  toggleSpeedLimiter: async (enabled, limitBps) => {
    try {
      const updated = await invoke<AppSettings>("toggle_speed_limiter", {
        enabled,
        limitBps: limitBps ?? null,
      });
      set({ settings: updated });
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  redownloadTask: async (id) => {
    try {
      await invoke("redownload_task", { id });
      if (!isTauriEnv() && get().settings?.show_progress_dialog_on_start) {
        await get().openDetail(id);
      }
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  moveQueueItem: async (id, delta) => {
    try {
      await invoke("move_queue_item", { id, delta });
      const tasks = await invoke<DownloadTask[]>("list_downloads");
      set({ tasks });
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  updateCompletionOptions: async (
    id,
    openFile,
    openFolder,
    description = null,
    mirrors = null
  ) => {
    try {
      await invoke("update_download_completion_options", {
        id,
        openFile,
        openFolder,
        description,
        mirrors,
      });
      set((state) => ({
        tasks: state.tasks.map((t) =>
          t.id === id
            ? {
                ...t,
                on_complete_open_file: openFile,
                on_complete_open_folder: openFolder,
                description: description ?? t.description,
                mirrors: mirrors ?? t.mirrors,
              }
            : t
        ),
      }));
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  exportEf2: async (ids) => {
    return invoke<string>("export_ef2", { ids: ids ?? null });
  },

  importEf2: async (content, queueId = "default", startImmediately = false) => {
    try {
      const imported = await invoke<DownloadTask[]>("import_ef2", {
        content,
        queueId,
        startImmediately,
      });
      const tasks = await invoke<DownloadTask[]>("list_downloads");
      set({ tasks });
      return imported;
    } catch (e) {
      set({ errorBanner: String(e) });
      throw e;
    }
  },

  fetchSiteLogins: async () => {
    if (!isTauriEnv()) return;
    const siteLogins = await invoke<SiteLogin[]>("list_site_logins");
    set({ siteLogins });
  },

  upsertSiteLogin: async (login) => {
    const saved = await invoke<SiteLogin>("upsert_site_login", { login });
    await get().fetchSiteLogins();
    return saved;
  },

  deleteSiteLogin: async (id) => {
    await invoke("delete_site_login", { id });
    await get().fetchSiteLogins();
  },

  submitSiteLoginAndResume: async (downloadId, username, password, saveForSite) => {
    await invoke("submit_site_login_and_resume", {
      downloadId,
      username,
      password,
      saveForSite,
    });
    set({ authPrompt: null });
    if (saveForSite) {
      await get().fetchSiteLogins();
    }
  },

  fetchVideoToolsStatus: async () => {
    if (!isTauriEnv()) return null;
    const status = await invoke<VideoToolsStatus>("get_video_tools_status");
    set({ videoToolsStatus: status });
    return status;
  },

  installVideoTools: async () => {
    set({ installingVideoTools: true });
    try {
      const status = await invoke<VideoToolsStatus>("install_video_tools");
      set({ videoToolsStatus: status });
      return status;
    } catch (e) {
      set({ errorBanner: String(e) });
      throw e;
    } finally {
      set({ installingVideoTools: false });
    }
  },
}));
