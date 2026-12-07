import React, { useEffect, useState } from "react";
import { X, CheckCircle2, FolderSearch, Plus, Trash2 } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useDownloadStore } from "../store/useDownloadStore";
import { getTranslations } from "../i18n/translations";
import type {
  AppSettings,
  CustomCategory,
  FileCollisionPolicy,
  ProxyConfig,
  ProxyMode,
  ProxyProtocol,
  UiLanguage,
  UiTheme,
} from "../types/download";

const BUILT_IN_CATEGORIES = [
  "Compressed",
  "Documents",
  "Music",
  "Programs",
  "Video",
] as const;

type TabKey =
  | "general"
  | "connection"
  | "save"
  | "fileTypes"
  | "proxy"
  | "logins"
  | "browser";

const DEFAULT_PROXY: ProxyConfig = {
  mode: "system",
  protocol: "http",
  host: "",
  port: 8080,
  username: "",
  password: "",
  bypass_list: [],
};

export const OptionsDialog: React.FC = () => {
  const {
    showOptions,
    setShowOptions,
    settings,
    saveSettings,
    installBrowserIntegration,
    siteLogins,
    fetchSiteLogins,
    upsertSiteLogin,
    deleteSiteLogin,
    videoToolsStatus,
    installingVideoTools,
    fetchVideoToolsStatus,
    installVideoTools,
  } = useDownloadStore();

  const tr = getTranslations(settings?.language);
  const [tab, setTab] = useState<TabKey>("general");
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [globalLimitKb, setGlobalLimitKb] = useState("");
  const [quickLimiterKb, setQuickLimiterKb] = useState("512");
  const [domainHostInput, setDomainHostInput] = useState("");
  const [domainConnsInput, setDomainConnsInput] = useState("4");
  const [bypassText, setBypassText] = useState("");

  const [loginHost, setLoginHost] = useState("");
  const [loginPath, setLoginPath] = useState("");
  const [loginUser, setLoginUser] = useState("");
  const [loginPass, setLoginPass] = useState("");

  const [chromeExtId, setChromeExtId] = useState("igimnpajjafpkbmfhnkdmdmmcdkpcdog");
  const [firefoxExtId, setFirefoxExtId] = useState("idm-clone@example.org");
  const [excludedDomainsText, setExcludedDomainsText] = useState("");
  const [customCatName, setCustomCatName] = useState("");
  const [customCatExts, setCustomCatExts] = useState("");
  const [customCatDir, setCustomCatDir] = useState("");
  const [installLog, setInstallLog] = useState<string[] | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);

  useEffect(() => {
    if (showOptions && settings) {
      const cloned = JSON.parse(JSON.stringify(settings)) as AppSettings;
      if (!cloned.proxy) {
        cloned.proxy = { ...DEFAULT_PROXY };
      }
      if (!cloned.per_domain_max_connections) {
        cloned.per_domain_max_connections = {};
      }
      if (!cloned.category_dirs) {
        cloned.category_dirs = {};
      }
      if (!cloned.custom_categories) {
        cloned.custom_categories = [];
      }
      setDraft(cloned);
      setGlobalLimitKb(
        settings.global_speed_limit_bps
          ? Math.round(settings.global_speed_limit_bps / 1024).toString()
          : ""
      );
      setQuickLimiterKb(
        Math.round((settings.speed_limiter_bps ?? 512 * 1024) / 1024).toString()
      );
      setBypassText((cloned.proxy.bypass_list ?? []).join(", "));
      setExcludedDomainsText((cloned.excluded_domains ?? []).join("\n"));
      setChromeExtId(
        (settings.chromium_extension_ids ?? ["igimnpajjafpkbmfhnkdmdmmcdkpcdog"]).join(", ")
      );
      setFirefoxExtId(
        (settings.firefox_extension_ids ?? ["idm-clone@example.org"]).join(", ")
      );
      setInstallLog(null);
      setInstallError(null);
      void fetchSiteLogins();
      void fetchVideoToolsStatus();
    }
  }, [showOptions, settings, fetchSiteLogins, fetchVideoToolsStatus]);

  if (!showOptions || !draft) return null;

  const proxy = draft.proxy ?? DEFAULT_PROXY;

  const updateProxy = (patch: Partial<ProxyConfig>) => {
    setDraft({
      ...draft,
      proxy: { ...proxy, ...patch },
    });
  };

  const pickDirectory = async (field: "default_download_dir" | "temp_dir") => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        defaultPath: draft[field],
      });
      if (typeof picked === "string") {
        setDraft({ ...draft, [field]: picked });
      }
    } catch {
      // Ignore outside Tauri runtime
    }
  };

  const pickCustomDir = async (
    currentPath: string | undefined,
    onPicked: (path: string) => void
  ) => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        defaultPath: currentPath || draft.default_download_dir || undefined,
      });
      if (typeof picked === "string") onPicked(picked);
    } catch {
      // Ignore outside Tauri runtime
    }
  };

  const handleAddCustomCategory = () => {
    const cleanName = customCatName.trim();
    if (!cleanName) return;
    const exts = customCatExts
      .split(",")
      .map((s) => s.trim().toLowerCase().replace(/^\./, ""))
      .filter(Boolean);
    const nextCat: CustomCategory = {
      id: `cat_${Date.now()}`,
      name: cleanName,
      extensions: exts,
      save_dir: customCatDir.trim() || null,
    };
    setDraft({
      ...draft,
      custom_categories: [...(draft.custom_categories ?? []), nextCat],
    });
    setCustomCatName("");
    setCustomCatExts("");
    setCustomCatDir("");
  };

  const handleRemoveCustomCategory = (id: string) => {
    setDraft({
      ...draft,
      custom_categories: (draft.custom_categories ?? []).filter((c) => c.id !== id),
    });
  };

  const handleSave = async () => {
    const parsedKb = Number(globalLimitKb);
    const parsedQuickKb = Math.max(16, Number(quickLimiterKb) || 512);
    const updated: AppSettings = {
      ...draft,
      global_speed_limit_bps:
        globalLimitKb.trim() && !Number.isNaN(parsedKb) && parsedKb > 0
          ? Math.round(parsedKb * 1024)
          : null,
      speed_limiter_bps: Math.round(parsedQuickKb * 1024),
      proxy: {
        ...proxy,
        bypass_list: bypassText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      },
      excluded_domains: excludedDomainsText
        .split("\n")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
      chromium_extension_ids: chromeExtId
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      firefox_extension_ids: firefoxExtId
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    };
    await saveSettings(updated);
    setShowOptions(false);
  };

  const handleInstallHost = async () => {
    setInstallError(null);
    setInstallLog(null);
    try {
      const results = await installBrowserIntegration(
        chromeExtId
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        firefoxExtId
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      );
      setInstallLog(results);
    } catch (e) {
      setInstallError(String(e));
    }
  };

  const handleAddDomainRule = () => {
    const host = domainHostInput.trim().toLowerCase();
    const conns = Math.max(1, Math.min(32, Number(domainConnsInput) || 4));
    if (!host) return;
    setDraft({
      ...draft,
      per_domain_max_connections: {
        ...(draft.per_domain_max_connections ?? {}),
        [host]: conns,
      },
    });
    setDomainHostInput("");
  };

  const handleRemoveDomainRule = (host: string) => {
    const next = { ...(draft.per_domain_max_connections ?? {}) };
    delete next[host];
    setDraft({ ...draft, per_domain_max_connections: next });
  };

  const handleAddSiteLogin = async () => {
    if (!loginHost.trim() || !loginUser.trim()) return;
    await upsertSiteLogin({
      id: "",
      host: loginHost.trim().toLowerCase(),
      path_prefix: loginPath.trim() || null,
      username: loginUser.trim(),
      password: loginPass,
      created_at: 0,
    });
    setLoginHost("");
    setLoginPath("");
    setLoginUser("");
    setLoginPass("");
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-4">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {tr.options.title}
          </h2>
          <button
            type="button"
            onClick={() => setShowOptions(false)}
            className="rounded p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap border-b border-slate-200 bg-slate-50 px-3 pt-2 text-xs dark:border-slate-700 dark:bg-slate-800">
          {(
            [
              ["general", tr.options.tabGeneral],
              ["connection", tr.options.tabConnection],
              ["save", tr.options.tabSave],
              ["fileTypes", tr.options.tabFileTypes],
              ["proxy", tr.options.tabProxy],
              ["logins", tr.options.tabLogins],
              ["browser", tr.options.tabBrowser],
            ] as [TabKey, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`border-b-2 px-2.5 py-2 font-medium transition ${tab === key
                ? "border-sky-600 text-sky-700 dark:text-sky-400"
                : "border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="min-h-[320px] flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {tab === "general" && (
            <div className="space-y-2.5">
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.confirm_before_download}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      confirm_before_download: e.target.checked,
                    })
                  }
                />
                {tr.options.confirmBeforeDownload}
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.show_progress_dialog_on_start}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      show_progress_dialog_on_start: e.target.checked,
                    })
                  }
                />
                {tr.options.autoOpenProgress}
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.show_complete_dialog}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      show_complete_dialog: e.target.checked,
                    })
                  }
                />
                {tr.options.showCompleteDialog}
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.clipboard_monitor}
                  onChange={(e) =>
                    setDraft({ ...draft, clipboard_monitor: e.target.checked })
                  }
                />
                {tr.options.clipboardMonitor}
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.show_drop_target}
                  onChange={(e) =>
                    setDraft({ ...draft, show_drop_target: e.target.checked })
                  }
                />
                {tr.options.showDropTarget}
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.auto_resume_on_startup}
                  onChange={(e) =>
                    setDraft({ ...draft, auto_resume_on_startup: e.target.checked })
                  }
                />
                {tr.options.autoResumeStartup}
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.minimize_to_tray_on_close ?? true}
                  onChange={(e) =>
                    setDraft({ ...draft, minimize_to_tray_on_close: e.target.checked })
                  }
                />
                {tr.options.minimizeToTray}
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.launch_on_startup ?? false}
                  onChange={(e) =>
                    setDraft({ ...draft, launch_on_startup: e.target.checked })
                  }
                />
                {tr.options.launchOnStartup}
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.play_sounds ?? true}
                  onChange={(e) =>
                    setDraft({ ...draft, play_sounds: e.target.checked })
                  }
                />
                {tr.options.playSounds}
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.prompt_duplicate_url ?? true}
                  onChange={(e) =>
                    setDraft({ ...draft, prompt_duplicate_url: e.target.checked })
                  }
                />
                {tr.options.promptDuplicateUrl}
              </label>

              <div className="grid grid-cols-2 gap-3 pt-2 md:grid-cols-4">
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {tr.options.collisionPolicy}
                  </label>
                  <select
                    value={draft.file_collision_policy}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        file_collision_policy: e.target.value as FileCollisionPolicy,
                      })
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                  >
                    <option value="auto_rename">{tr.options.collisionRename}</option>
                    <option value="overwrite">{tr.options.collisionOverwrite}</option>
                    <option value="ask">{tr.options.collisionAsk}</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {tr.options.language}
                  </label>
                  <select
                    value={draft.language}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        language: e.target.value as UiLanguage,
                      })
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                  >
                    <option value="en">English</option>
                    <option value="km">ភាសាខ្មែរ (Khmer)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {tr.options.theme}
                  </label>
                  <select
                    value={draft.theme}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        theme: e.target.value as UiTheme,
                      })
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                  >
                    <option value="classic">{tr.menu.themeClassic}</option>
                    <option value="light">{tr.menu.themeLight}</option>
                    <option value="dark">{tr.menu.themeDark}</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {tr.options.toolbarStyle}
                  </label>
                  <select
                    value={draft.toolbar_style ?? "full"}
                    onChange={(e) =>
                      setDraft({ ...draft, toolbar_style: e.target.value })
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                  >
                    <option value="full">{tr.options.toolbarFull}</option>
                    <option value="compact">{tr.options.toolbarCompact}</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {tab === "connection" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {tr.options.defaultConnections}
                  </label>
                  <select
                    value={draft.default_connections}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        default_connections: Number(e.target.value),
                      })
                    }
                    className="w-40 rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                  >
                    {[1, 2, 4, 8, 12, 16, 24, 32].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {tr.options.globalSpeedLimit}
                  </label>
                  <input
                    type="number"
                    min={0}
                    placeholder={tr.common.unlimited}
                    value={globalLimitKb}
                    onChange={(e) => setGlobalLimitKb(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {tr.options.speedLimiterKbs}
                  </label>
                  <input
                    type="number"
                    min={16}
                    value={quickLimiterKb}
                    onChange={(e) => setQuickLimiterKb(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {tr.options.minSplitThreshold}
                  </label>
                  <input
                    type="number"
                    min={256}
                    value={Math.round(draft.min_split_size_bytes / 1024)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        min_split_size_bytes: Math.max(256, Number(e.target.value) || 512) * 1024,
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {tr.options.maxRetries}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={draft.max_retries}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        max_retries: Math.max(0, Number(e.target.value) || 5),
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="rounded border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
                <div className="mb-2 font-medium text-slate-700 dark:text-slate-200">
                  {tr.options.domainLimitsTitle}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder={tr.options.domainHostPlaceholder}
                    value={domainHostInput}
                    onChange={(e) => setDomainHostInput(e.target.value)}
                    className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-800"
                  />
                  <input
                    type="number"
                    min={1}
                    max={32}
                    placeholder={tr.options.domainConnPlaceholder}
                    value={domainConnsInput}
                    onChange={(e) => setDomainConnsInput(e.target.value)}
                    className="w-24 rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={handleAddDomainRule}
                    className="flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1 font-medium text-white hover:bg-sky-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {tr.options.addRule}
                  </button>
                </div>
                {Object.entries(draft.per_domain_max_connections ?? {}).length > 0 && (
                  <div className="mt-2 space-y-1">
                    {Object.entries(draft.per_domain_max_connections ?? {}).map(
                      ([host, conns]) => (
                        <div
                          key={host}
                          className="flex items-center justify-between rounded bg-white px-2.5 py-1 dark:bg-slate-900"
                        >
                          <span className="font-mono">
                            {host} → <strong>{conns}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveDomainRule(host)}
                            className="text-rose-600 hover:underline"
                          >
                            {tr.options.removeBtn}
                          </button>
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "save" && (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                  {tr.options.defaultDownloadFolder}
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={draft.default_download_dir}
                    onChange={(e) =>
                      setDraft({ ...draft, default_download_dir: e.target.value })
                    }
                    className="flex-1 rounded border border-slate-300 px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => void pickDirectory("default_download_dir")}
                    className="flex items-center gap-1 rounded border border-slate-300 bg-slate-100 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-200 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <FolderSearch className="h-3.5 w-3.5" />
                    {tr.common.browse}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                  {tr.options.tempFolder}
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={draft.temp_dir}
                    onChange={(e) => setDraft({ ...draft, temp_dir: e.target.value })}
                    className="flex-1 rounded border border-slate-300 px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => void pickDirectory("temp_dir")}
                    className="flex items-center gap-1 rounded border border-slate-300 bg-slate-100 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-200 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <FolderSearch className="h-3.5 w-3.5" />
                    {tr.common.browse}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.use_category_subfolders}
                  onChange={(e) =>
                    setDraft({ ...draft, use_category_subfolders: e.target.checked })
                  }
                />
                {tr.options.sortCategorySubfolders}
              </label>

              <div className="rounded border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
                <div className="mb-2 font-medium text-slate-700 dark:text-slate-200">
                  {tr.options.categoryFoldersTitle}
                </div>
                <div className="space-y-1.5">
                  {BUILT_IN_CATEGORIES.map((cat) => (
                    <div key={cat} className="flex items-center gap-2">
                      <span className="w-24 font-medium text-slate-700 dark:text-slate-300">
                        {cat}
                      </span>
                      <input
                        type="text"
                        placeholder={draft.default_download_dir}
                        value={draft.category_dirs?.[cat] ?? ""}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            category_dirs: {
                              ...(draft.category_dirs ?? {}),
                              [cat]: e.target.value,
                            },
                          })
                        }
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] dark:border-slate-600 dark:bg-slate-800"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          void pickCustomDir(draft.category_dirs?.[cat], (path) =>
                            setDraft({
                              ...draft,
                              category_dirs: { ...(draft.category_dirs ?? {}), [cat]: path },
                            })
                          )
                        }
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
                      >
                        {tr.common.browse}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="border-t border-slate-200 pt-3 dark:border-slate-700">
                <label className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.scan_with_antivirus ?? false}
                    onChange={(e) =>
                      setDraft({ ...draft, scan_with_antivirus: e.target.checked })
                    }
                  />
                  {tr.options.scanWithAntivirus}
                </label>
                <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-slate-600 dark:text-slate-300">
                      {tr.options.avCommandLabel}
                    </label>
                    <input
                      type="text"
                      value={draft.av_command ?? ""}
                      onChange={(e) => setDraft({ ...draft, av_command: e.target.value })}
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-600 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-slate-600 dark:text-slate-300">
                      {tr.options.ffmpegPathLabel}
                    </label>
                    <input
                      type="text"
                      value={draft.ffmpeg_path ?? "ffmpeg"}
                      onChange={(e) => setDraft({ ...draft, ffmpeg_path: e.target.value })}
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-600 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-slate-600 dark:text-slate-300">
                      {tr.options.ytdlpPathLabel}
                    </label>
                    <input
                      type="text"
                      value={draft.ytdlp_path ?? "yt-dlp"}
                      onChange={(e) => setDraft({ ...draft, ytdlp_path: e.target.value })}
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-600 dark:bg-slate-800"
                    />
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800/60">
                  <div>
                    <div className="font-semibold text-slate-700 dark:text-slate-200">
                      {tr.options.videoEngineTitle}:{" "}
                      <span
                        className={
                          videoToolsStatus?.ready
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-amber-600 dark:text-amber-400"
                        }
                      >
                        {videoToolsStatus?.ready
                          ? `${tr.options.videoEngineReady} (yt-dlp: ✓, ffmpeg: ${videoToolsStatus.ffmpeg_path ? "✓" : "optional"})`
                          : tr.options.videoEngineMissing}
                      </span>
                    </div>
                    {videoToolsStatus?.tools_dir && (
                      <div className="truncate font-mono text-[10px] text-slate-500">
                        {videoToolsStatus.tools_dir}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={installingVideoTools}
                    onClick={() => void installVideoTools()}
                    className="rounded bg-indigo-600 px-3 py-1 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {installingVideoTools
                      ? tr.confirm.installingTools
                      : tr.options.installVideoToolsBtn}
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === "fileTypes" && (
            <div className="space-y-3">
              <p className="text-slate-600 dark:text-slate-300">
                {tr.options.fileTypesHint}
              </p>
              {Object.entries(draft.category_extensions).map(([cat, exts]) => (
                <div key={cat}>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {cat}
                  </label>
                  <input
                    type="text"
                    value={exts.join(", ")}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        category_extensions: {
                          ...draft.category_extensions,
                          [cat]: e.target.value
                            .split(",")
                            .map((s) => s.trim().toLowerCase())
                            .filter(Boolean),
                        },
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-600 dark:bg-slate-800"
                  />
                </div>
              ))}

              <div className="mt-4 space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
                <div className="font-semibold text-slate-700 dark:text-slate-200">
                  {tr.options.customCategoriesTitle}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    placeholder={tr.options.customCatName}
                    value={customCatName}
                    onChange={(e) => setCustomCatName(e.target.value)}
                    className="rounded border border-slate-300 px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                  />
                  <input
                    type="text"
                    placeholder={tr.options.customCatExts}
                    value={customCatExts}
                    onChange={(e) => setCustomCatExts(e.target.value)}
                    className="rounded border border-slate-300 px-2 py-1.5 font-mono text-[11px] dark:border-slate-600 dark:bg-slate-800"
                  />
                  <div className="flex gap-1">
                    <input
                      type="text"
                      placeholder={tr.options.customCatDir}
                      value={customCatDir}
                      onChange={(e) => setCustomCatDir(e.target.value)}
                      className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1.5 text-[11px] dark:border-slate-600 dark:bg-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void pickCustomDir(customCatDir, (path) => setCustomCatDir(path))
                      }
                      className="rounded border border-slate-300 bg-slate-100 px-2 py-1 text-[11px] dark:border-slate-600 dark:bg-slate-800"
                    >
                      {tr.common.browse}
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!customCatName.trim()}
                  onClick={handleAddCustomCategory}
                  className="inline-flex items-center gap-1 rounded bg-sky-600 px-3 py-1 font-medium text-white hover:bg-sky-700 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {tr.options.addCustomCategory}
                </button>
                {(draft.custom_categories?.length ?? 0) > 0 && (
                  <div className="space-y-1 pt-1">
                    {draft.custom_categories!.map((cc) => (
                      <div
                        key={cc.id}
                        className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800/70"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            {cc.name}
                          </span>
                          <span className="ml-2 font-mono text-[11px] text-slate-500">
                            [{cc.extensions.join(", ")}]
                          </span>
                          {cc.save_dir && (
                            <span className="ml-2 font-mono text-[11px] text-sky-700 dark:text-sky-400">
                              → {cc.save_dir}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveCustomCategory(cc.id)}
                          className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "proxy" && (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                  {tr.options.proxyMode}
                </label>
                <select
                  value={proxy.mode}
                  onChange={(e) => updateProxy({ mode: e.target.value as ProxyMode })}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                >
                  <option value="system">{tr.options.proxySystem}</option>
                  <option value="none">{tr.options.proxyNone}</option>
                  <option value="manual">{tr.options.proxyManual}</option>
                </select>
              </div>

              {proxy.mode === "manual" && (
                <div className="space-y-3 rounded border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                        {tr.options.proxyProtocol}
                      </label>
                      <select
                        value={proxy.protocol}
                        onChange={(e) =>
                          updateProxy({ protocol: e.target.value as ProxyProtocol })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                      >
                        <option value="http">HTTP</option>
                        <option value="https">HTTPS</option>
                        <option value="socks5">SOCKS5</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                        {tr.options.proxyHost}
                      </label>
                      <input
                        type="text"
                        placeholder="127.0.0.1"
                        value={proxy.host}
                        onChange={(e) => updateProxy({ host: e.target.value })}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                        {tr.options.proxyPort}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        value={proxy.port}
                        onChange={(e) =>
                          updateProxy({ port: Math.max(1, Number(e.target.value) || 8080) })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                        {tr.options.proxyUsername}
                      </label>
                      <input
                        type="text"
                        value={proxy.username ?? ""}
                        onChange={(e) =>
                          updateProxy({ username: e.target.value || null })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                        {tr.options.proxyPassword}
                      </label>
                      <input
                        type="password"
                        value={proxy.password ?? ""}
                        onChange={(e) =>
                          updateProxy({ password: e.target.value || null })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                      {tr.options.proxyBypass}
                    </label>
                    <input
                      type="text"
                      placeholder="localhost, 127.0.0.1, .internal"
                      value={bypassText}
                      onChange={(e) => setBypassText(e.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-[11px] dark:border-slate-600 dark:bg-slate-800"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "logins" && (
            <div className="space-y-3">
              <div className="font-medium text-slate-700 dark:text-slate-200">
                {tr.options.loginsTitle}
              </div>
              <div className="grid grid-cols-5 gap-2">
                <input
                  type="text"
                  placeholder={tr.options.loginsHost}
                  value={loginHost}
                  onChange={(e) => setLoginHost(e.target.value)}
                  className="col-span-2 rounded border border-slate-300 px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                />
                <input
                  type="text"
                  placeholder={tr.options.loginsUser}
                  value={loginUser}
                  onChange={(e) => setLoginUser(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                />
                <input
                  type="password"
                  placeholder={tr.options.loginsPass}
                  value={loginPass}
                  onChange={(e) => setLoginPass(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
                />
                <button
                  type="button"
                  onClick={() => void handleAddSiteLogin()}
                  className="rounded bg-sky-600 px-2.5 py-1.5 font-semibold text-white hover:bg-sky-700"
                >
                  {tr.options.loginsAdd}
                </button>
              </div>
              <input
                type="text"
                placeholder={tr.options.loginsPath}
                value={loginPath}
                onChange={(e) => setLoginPath(e.target.value)}
                className="w-full rounded border border-slate-300 px-2 py-1 text-[11px] dark:border-slate-600 dark:bg-slate-800"
              />

              <div className="max-h-44 overflow-y-auto rounded border border-slate-200 dark:border-slate-700">
                {siteLogins.length === 0 ? (
                  <div className="py-6 text-center text-slate-400">
                    {tr.options.loginsEmpty}
                  </div>
                ) : (
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      <tr>
                        <th className="px-2.5 py-1.5">{tr.options.loginsHost}</th>
                        <th className="px-2.5 py-1.5">{tr.options.loginsPath}</th>
                        <th className="px-2.5 py-1.5">{tr.options.loginsUser}</th>
                        <th className="w-12 px-2.5 py-1.5" />
                      </tr>
                    </thead>
                    <tbody>
                      {siteLogins.map((l) => (
                        <tr
                          key={l.id}
                          className="border-t border-slate-100 dark:border-slate-800"
                        >
                          <td className="px-2.5 py-1.5 font-mono">{l.host}</td>
                          <td className="px-2.5 py-1.5 text-slate-500">
                            {l.path_prefix ?? "/"}
                          </td>
                          <td className="px-2.5 py-1.5">{l.username}</td>
                          <td className="px-2.5 py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => void deleteSiteLogin(l.id)}
                              className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {tab === "browser" && (
            <div className="space-y-3">
              <p className="text-slate-600 dark:text-slate-300">
                {tr.options.browserDesc}
              </p>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {tr.options.chromiumIds}
                  </label>
                  <input
                    type="text"
                    value={chromeExtId}
                    onChange={(e) => setChromeExtId(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-600 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {tr.options.firefoxIds}
                  </label>
                  <input
                    type="text"
                    value={firefoxExtId}
                    onChange={(e) => setFirefoxExtId(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-600 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="space-y-2 rounded border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.video_panel_mini)}
                    onChange={(e) =>
                      setDraft({ ...draft, video_panel_mini: e.target.checked })
                    }
                  />
                  {tr.options.videoPanelMini}
                </label>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                      Prevent Download Key
                    </label>
                    <select
                      value={draft.prevent_download_key ?? "Alt"}
                      onChange={(e) =>
                        setDraft({ ...draft, prevent_download_key: e.target.value })
                      }
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-800"
                    >
                      <option value="Alt">Alt</option>
                      <option value="Ctrl">Ctrl</option>
                      <option value="Shift">Shift</option>
                      <option value="Ctrl+Alt">Ctrl + Alt</option>
                      <option value="None">Disabled</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                      Force Download Key
                    </label>
                    <select
                      value={draft.force_download_key ?? "Ctrl+Alt"}
                      onChange={(e) =>
                        setDraft({ ...draft, force_download_key: e.target.value })
                      }
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-800"
                    >
                      <option value="Ctrl+Alt">Ctrl + Alt</option>
                      <option value="Alt">Alt</option>
                      <option value="Ctrl">Ctrl</option>
                      <option value="Shift">Shift</option>
                      <option value="None">Disabled</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    {tr.options.excludedDomainsTitle}
                  </label>
                  <textarea
                    rows={3}
                    placeholder={tr.options.excludedDomainsHint}
                    value={excludedDomainsText}
                    onChange={(e) => setExcludedDomainsText(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-600 dark:bg-slate-800"
                  />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {tr.options.extensionSyncHint}
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleInstallHost()}
                className="rounded bg-indigo-600 px-3.5 py-1.5 font-semibold text-white hover:bg-indigo-700"
              >
                {tr.options.installHostBtn}
              </button>

              {installError && (
                <div className="rounded border border-rose-200 bg-rose-50 p-2 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
                  {installError}
                </div>
              )}

              {installLog && (
                <div className="space-y-1 rounded border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="h-4 w-4" />
                    {tr.options.registeredHosts}
                  </div>
                  <ul className="list-disc pl-5 text-[11px]">
                    {installLog.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setShowOptions(false)}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            {tr.common.cancel}
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            className="rounded bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
          >
            {tr.options.saveOptions}
          </button>
        </div>
      </div>
    </div>
  );
};
