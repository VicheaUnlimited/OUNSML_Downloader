import type { CategoryFilter, UiLanguage } from "../types/download";

export interface TranslationDict {
  menu: {
    tasks: string;
    downloads: string;
    view: string;
    options: string;
    help: string;
    addNew: string;
    openTorrent: string;
    batch: string;
    grabber: string;
    importEf2: string;
    exportEf2: string;
    exportUrls: string;
    exit: string;
    resume: string;
    pause: string;
    stopAll: string;
    delete: string;
    deleteCompleted: string;
    details: string;
    refreshUrl: string;
    redownload: string;
    clipboardMonitor: string;
    dropTarget: string;
    speedLimit: string;
    unlimited: string;
    theme: string;
    themeClassic: string;
    themeLight: string;
    themeDark: string;
    language: string;
    scheduler: string;
    configuration: string;
    checkUpdates: string;
    about: string;
  };
  toolbar: {
    addUrl: string;
    resume: string;
    stop: string;
    stopAll: string;
    redownload: string;
    delete: string;
    deleteCompleted: string;
    speedLimiterOn: string;
    speedLimiterOff: string;
    scheduler: string;
    options: string;
    batch: string;
    grabber: string;
    update: string;
    dropTarget: string;
    filterPlaceholder: string;
    deleteTitle: string;
    deleteHint: string;
    deleteDiskFiles: string;
    compactToolbar: string;
    fullToolbar: string;
  };
  sidebar: Record<CategoryFilter, string> & {
    categoriesHeader: string;
    customCategoriesHeader: string;
    queuesHeader: string;
  };
  columns: {
    fileName: string;
    size: string;
    statusProgress: string;
    timeLeft: string;
    transferRate: string;
    lastTryDate: string;
    queue: string;
    description: string;
    saveTo: string;
    showHideColumns: string;
    resetColumns: string;
    emptyTable: string;
  };
  context: {
    resume: string;
    pause: string;
    details: string;
    properties: string;
    moveToQueue: string;
    openFile: string;
    openFolder: string;
    refreshUrl: string;
    redownload: string;
    moveUp: string;
    moveDown: string;
    copyUrl: string;
    deleteList: string;
  };
  properties: {
    title: string;
    url: string;
    fileName: string;
    saveTo: string;
    category: string;
    customCategory: string;
    noneOption: string;
    connections: string;
    description: string;
    mirrors: string;
    save: string;
  };
  statusBar: {
    activeDownloads: string;
    totalRate: string;
    globalLimit: string;
    unlimited: string;
    browserHost: string;
  };
  common: {
    cancel: string;
    close: string;
    save: string;
    browse: string;
    apply: string;
    queue: string;
    unlimited: string;
    dismiss: string;
    yes: string;
    no: string;
  };
  addUrl: {
    title: string;
    urlLabel: string;
    saveAs: string;
    autoDetect: string;
    saveTo: string;
    connections: string;
    speedLimit: string;
    expectedChecksum: string;
    customHeaders: string;
    mirrorsLabel: string;
    mirrorsPlaceholder: string;
    descriptionLabel: string;
    downloadLater: string;
    startDownload: string;
  };
  confirm: {
    title: string;
    size: string;
    probing: string;
    resumeSupport: string;
    resumeYes: string;
    resumeNo: string;
    connections: string;
    fileName: string;
    category: string;
    hlsQuality: string;
    hlsDefaultBest: string;
    videoQuality: string;
    downloadType: string;
    typeVideo: string;
    typeAudio: string;
    videoToolsMissing: string;
    installVideoToolsBtn: string;
    installingTools: string;
    openOnComplete: string;
    openFolderOnComplete: string;
    saveAs: string;
    saveAsFolder: string;
    description: string;
    unknownSize: string;
    cookiesAttached: string;
    downloadLater: string;
    startDownload: string;
    duplicateUrlTitle: string;
    duplicateUrlHint: string;
    existingFileTitle: string;
    existingFileHint: string;
    overwriteFile: string;
    autoRenameFile: string;
    downloadAnyway: string;
    openExisting: string;
    previewZip: string;
    zipContentsTitle: string;
    extractSingleFile: string;
    extractingEntry: string;
    zipEmptyOrUnsupported: string;
  };
  detail: {
    tabStatus: string;
    tabSpeedLimiter: string;
    tabCompletion: string;
    showDetails: string;
    hideDetails: string;
    mainList: string;
    resumeCapability: string;
    enableSpeedLimiter: string;
    status: string;
    downloadedSize: string;
    transferRate: string;
    timeLeft: string;
    overallProgress: string;
    byteMapTitle: string;
    rangeSupported: string;
    singleStream: string;
    chunkBarsTitle: string;
    waitingProbe: string;
    perDownloadLimit: string;
    integrity: string;
    computedOnComplete: string;
    onCompletionTitle: string;
    openFileComplete: string;
    openFolderComplete: string;
    avStatusLabel: string;
    notScanned: string;
    redownloadBtn: string;
    mirrorsInfo: string;
    openFolder: string;
    refreshAddress: string;
    pause: string;
    resume: string;
    fileSizeLabel: string;
    downloadedLabel: string;
    connSectionTitle: string;
    colNum: string;
    colDownloaded: string;
    colInfo: string;
    sendGet: string;
    receivingData: string;
    connecting: string;
    pausedLabel: string;
    completedLabel: string;
    failedLabel: string;
  };
  complete: {
    title: string;
    fileName: string;
    downloadedSize: string;
    category: string;
    savedLocation: string;
    verifiedChecksum: string;
    dontShowAgain: string;
    open: string;
    openFolder: string;
  };
  batch: {
    title: string;
    patternLabel: string;
    targetQueue: string;
    connections: string;
    preview: string;
    checkSizes: string;
    checkingSizes: string;
    selectAll: string;
    selectNone: string;
    authUser: string;
    authPass: string;
    emptyPreview: string;
    addAllQueue: string;
    addStartQueue: string;
  };
  grabber: {
    title: string;
    scanPage: string;
    presetLabel: string;
    customExts: string;
    depth: string;
    sameDomain: string;
    preserveFolders: string;
    viewFlat: string;
    viewGrouped: string;
    projectsLabel: string;
    projectNamePlaceholder: string;
    saveProject: string;
    deleteProject: string;
    minSizeKb: string;
    maxSizeKb: string;
    sizeCol: string;
    discoveredLinks: string;
    selectAll: string;
    clear: string;
    emptyHint: string;
    addQueue: string;
    downloadSelected: string;
  };
  scheduler: {
    title: string;
    queue: string;
    newQueue: string;
    newQueuePlaceholder: string;
    deleteQueue: string;
    maxConcurrent: string;
    enableAuto: string;
    timeWindow: string;
    startTime: string;
    stopTime: string;
    oneTimeStart: string;
    stopAtEnd: string;
    postAction: string;
    actionNone: string;
    actionNotify: string;
    actionExit: string;
    actionCommand: string;
    postCommandLabel: string;
    actionSleep: string;
    actionHibernate: string;
    actionShutdown: string;
    startQueueNow: string;
    stopQueueNow: string;
    saveSchedule: string;
  };
  options: {
    title: string;
    tabGeneral: string;
    tabConnection: string;
    tabSave: string;
    tabFileTypes: string;
    tabProxy: string;
    tabLogins: string;
    tabBrowser: string;
    confirmBeforeDownload: string;
    autoOpenProgress: string;
    showCompleteDialog: string;
    clipboardMonitor: string;
    showDropTarget: string;
    autoResumeStartup: string;
    minimizeToTray: string;
    launchOnStartup: string;
    scanWithAntivirus: string;
    avCommandLabel: string;
    ffmpegPathLabel: string;
    ytdlpPathLabel: string;
    videoEngineTitle: string;
    videoEngineReady: string;
    videoEngineMissing: string;
    installVideoToolsBtn: string;
    speedLimiterKbs: string;
    domainLimitsTitle: string;
    domainHostPlaceholder: string;
    domainConnPlaceholder: string;
    addRule: string;
    removeBtn: string;
    fileTypesHint: string;
    proxyMode: string;
    proxySystem: string;
    proxyNone: string;
    proxyManual: string;
    proxyProtocol: string;
    proxyHost: string;
    proxyPort: string;
    proxyUsername: string;
    proxyPassword: string;
    proxyBypass: string;
    loginsTitle: string;
    loginsHost: string;
    loginsUser: string;
    loginsPass: string;
    loginsPath: string;
    loginsAdd: string;
    loginsEmpty: string;
    collisionPolicy: string;
    collisionRename: string;
    collisionOverwrite: string;
    collisionAsk: string;
    playSounds: string;
    promptDuplicateUrl: string;
    toolbarStyle: string;
    toolbarFull: string;
    toolbarCompact: string;
    categoryFoldersTitle: string;
    customCategoriesTitle: string;
    customCatName: string;
    customCatExts: string;
    customCatDir: string;
    addCustomCategory: string;
    excludedDomainsTitle: string;
    excludedDomainsHint: string;
    videoPanelMini: string;
    extensionSyncHint: string;
    language: string;
    theme: string;
    defaultConnections: string;
    globalSpeedLimit: string;
    minSplitThreshold: string;
    maxRetries: string;
    defaultDownloadFolder: string;
    tempFolder: string;
    sortCategorySubfolders: string;
    browserDesc: string;
    chromiumIds: string;
    firefoxIds: string;
    installHostBtn: string;
    registeredHosts: string;
    saveOptions: string;
  };
  siteLogin: {
    title: string;
    subtitle: string;
    username: string;
    password: string;
    saveForSite: string;
    submitResume: string;
  };
  power: {
    title: string;
    sleepMsg: string;
    hibernateMsg: string;
    shutdownMsg: string;
    secondsLeft: string;
    cancelCountdown: string;
    executeNow: string;
  };
  refresh: {
    title: string;
    description: string;
    submit: string;
  };
  update: {
    title: string;
    currentVersion: string;
    manifestUrl: string;
    manifestHint: string;
    checkNow: string;
    checking: string;
    available: string;
    upToDate: string;
    downloadUpdate: string;
    releaseNotes: string;
  };
  about: {
    title: string;
    version: string;
    description: string;
  };
  dropTarget: {
    label: string;
    dropHint: string;
  };
}

const EN: TranslationDict = {
  menu: {
    tasks: "Tasks",
    downloads: "Downloads",
    view: "View",
    options: "Options",
    help: "Help",
    addNew: "Add New Download...",
    openTorrent: "Open .torrent File...",
    batch: "Add Batch Download...",
    grabber: "Run Site Grabber...",
    importEf2: "Import (.ef2 / .txt)...",
    exportEf2: "Export Download List (.ef2)",
    exportUrls: "Export Download URLs (.txt)",
    exit: "Exit",
    resume: "Resume Selected",
    pause: "Stop Selected",
    stopAll: "Stop All Downloads",
    delete: "Delete Selected",
    deleteCompleted: "Delete All Completed",
    details: "Chunk Progress Details",
    refreshUrl: "Refresh Download Address",
    redownload: "Redownload from Start",
    clipboardMonitor: "Monitor Clipboard URLs",
    dropTarget: "Show Floating Drop Target",
    speedLimit: "Speed Limiter",
    unlimited: "Unlimited",
    theme: "Theme",
    themeClassic: "Classic IDM",
    themeLight: "Modern Light",
    themeDark: "Dark Mode",
    language: "Language",
    scheduler: "Scheduler & Queues...",
    configuration: "Options...",
    checkUpdates: "Check for Updates...",
    about: "About OUNSML_Downloader",
  },
  toolbar: {
    addUrl: "Add URL",
    resume: "Resume",
    stop: "Stop",
    stopAll: "Stop All",
    redownload: "Redownload",
    delete: "Delete",
    deleteCompleted: "Delete Done",
    speedLimiterOn: "Limiter: ON",
    speedLimiterOff: "Limiter: OFF",
    scheduler: "Scheduler",
    options: "Options",
    batch: "Batch",
    grabber: "Grabber",
    update: "Update",
    dropTarget: "Drop Box",
    filterPlaceholder: "Filter downloads...",
    deleteTitle: "Delete selected download(s)?",
    deleteHint: "Temporary chunk files will be removed automatically.",
    deleteDiskFiles: "Also delete completed file(s) from disk",
    compactToolbar: "Compact Toolbar",
    fullToolbar: "Standard Toolbar",
  },
  sidebar: {
    categoriesHeader: "Categories",
    customCategoriesHeader: "Custom Categories",
    queuesHeader: "Queues",
    "All Downloads": "All Downloads",
    Compressed: "Compressed",
    Documents: "Documents",
    Music: "Music",
    Programs: "Programs",
    Video: "Video",
    Unfinished: "Unfinished",
    Finished: "Finished",
  },
  columns: {
    fileName: "File Name",
    size: "Size",
    statusProgress: "Status / Progress",
    timeLeft: "Time Left",
    transferRate: "Transfer Rate",
    lastTryDate: "Last Try Date",
    queue: "Queue",
    description: "Description",
    saveTo: "Save To",
    showHideColumns: "Choose Columns",
    resetColumns: "Reset Columns",
    emptyTable: "No downloads here yet. Click Add URL, drag a link here, or download from your browser.",
  },
  context: {
    resume: "Resume Download",
    pause: "Pause / Stop",
    details: "Show Chunk Progress Details",
    properties: "Properties...",
    moveToQueue: "Move to Queue",
    openFile: "Open File",
    openFolder: "Open Containing Folder",
    refreshUrl: "Refresh Download Address...",
    redownload: "Redownload from Start",
    moveUp: "Move Up in Queue",
    moveDown: "Move Down in Queue",
    copyUrl: "Copy Source URL",
    deleteList: "Delete...",
  },
  properties: {
    title: "Download Properties",
    url: "Address (URL)",
    fileName: "File Name",
    saveTo: "Save To Folder",
    category: "Category",
    customCategory: "Custom Category",
    noneOption: "(None — Standard)",
    connections: "Max Connections (1–32)",
    description: "Description",
    mirrors: "Alternate Mirrors (one URL per line)",
    save: "Save Changes",
  },
  statusBar: {
    activeDownloads: "Active downloads:",
    totalRate: "Total transfer rate:",
    globalLimit: "Global Limit:",
    unlimited: "Unlimited",
    browserHost: "Browser Host:",
  },
  common: {
    cancel: "Cancel",
    close: "Close",
    save: "Save",
    browse: "Browse",
    apply: "Apply",
    queue: "Queue",
    unlimited: "Unlimited",
    dismiss: "Dismiss",
    yes: "Yes",
    no: "No",
  },
  addUrl: {
    title: "Add New Download URL",
    urlLabel: "Address (URL)",
    saveAs: "Save As (Optional)",
    autoDetect: "Auto-detect from server",
    saveTo: "Save To Folder",
    connections: "Connections (1–32)",
    speedLimit: "Speed Limit (KB/s, empty = unlimited)",
    expectedChecksum: "Expected Checksum (Optional Verification)",
    customHeaders: "Custom HTTP Headers (Optional, one Key: Value per line)",
    mirrorsLabel: "Alternate Mirror URLs (Optional, one per line)",
    mirrorsPlaceholder: "https://mirror2.example.com/file.zip",
    descriptionLabel: "Description (Optional)",
    downloadLater: "Download Later (Queue)",
    startDownload: "Start Download",
  },
  confirm: {
    title: "Download File Info",
    size: "File Size",
    probing: "Probing...",
    resumeSupport: "Resume Support",
    resumeYes: "Yes (Multi-Segment)",
    resumeNo: "No (Single Stream)",
    connections: "Connections",
    fileName: "File Name",
    category: "Category",
    hlsQuality: "HLS Video Quality",
    hlsDefaultBest: "Auto (Best Available)",
    videoQuality: "Video Quality / Format",
    downloadType: "Download Type",
    typeVideo: "Video (MP4)",
    typeAudio: "Audio Only (MP3 / M4A)",
    videoToolsMissing: "YouTube & video sites need the Video Engine (yt-dlp + ffmpeg) to extract HD MP4 streams.",
    installVideoToolsBtn: "Install Video Engine Now",
    installingTools: "Installing yt-dlp & ffmpeg...",
    openOnComplete: "Open file automatically when complete",
    openFolderOnComplete: "Open folder when complete",
    saveAs: "Save As",
    saveAsFolder: "Save As Folder",
    description: "Description",
    unknownSize: "Unknown",
    cookiesAttached: "Browser session cookies attached",
    downloadLater: "Download Later",
    startDownload: "Start Download",
    duplicateUrlTitle: "Duplicate Download Link",
    duplicateUrlHint: "This URL already exists in your download list:",
    existingFileTitle: "File Already Exists on Disk",
    existingFileHint: "A file with this name already exists in the destination folder:",
    overwriteFile: "Overwrite Existing File",
    autoRenameFile: "Download as Numbered Copy",
    downloadAnyway: "Add Anyway",
    openExisting: "Open Existing",
    previewZip: "Preview ZIP",
    zipContentsTitle: "Remote ZIP Archive Contents",
    extractSingleFile: "Extract File",
    extractingEntry: "Extracting...",
    zipEmptyOrUnsupported: "No readable ZIP entries or server does not support HTTP Range requests.",
  },
  detail: {
    tabStatus: "Download status",
    tabSpeedLimiter: "Speed Limiter",
    tabCompletion: "Options on completion",
    showDetails: "Show details",
    hideDetails: "Hide details",
    mainList: "Main List",
    resumeCapability: "Resume capability",
    enableSpeedLimiter: "Use speed limiter for this file",
    status: "Status",
    downloadedSize: "Downloaded / Size",
    transferRate: "Transfer Rate",
    timeLeft: "Time Left",
    overallProgress: "Overall Progress",
    byteMapTitle: "Live Segmented Byte Map (dynamic splitting active)",
    rangeSupported: "HTTP Range Supported",
    singleStream: "Single Stream",
    chunkBarsTitle: "Individual Chunk Progress Bars",
    waitingProbe: "Segments will appear once connection probe completes.",
    perDownloadLimit: "Per-Download Speed Limiter (KB/s)",
    integrity: "Integrity",
    computedOnComplete: "Computed on completion",
    onCompletionTitle: "Options on completion",
    openFileComplete: "Open file when done",
    openFolderComplete: "Open folder when done",
    avStatusLabel: "Antivirus scan",
    notScanned: "Not scanned",
    redownloadBtn: "Redownload",
    mirrorsInfo: "Mirrors configured",
    openFolder: "Open Folder",
    refreshAddress: "Refresh Address",
    pause: "Pause",
    resume: "Resume",
    fileSizeLabel: "File size",
    downloadedLabel: "Downloaded",
    connSectionTitle: "Start positions and download progress by connections",
    colNum: "N.",
    colDownloaded: "Downloaded",
    colInfo: "Info",
    sendGet: "Send GET...",
    receivingData: "Receiving data...",
    connecting: "Connecting...",
    pausedLabel: "Paused",
    completedLabel: "Complete",
    failedLabel: "Error",
  },
  complete: {
    title: "Download Complete",
    fileName: "File Name",
    downloadedSize: "Downloaded Size",
    category: "Category",
    savedLocation: "Saved Location",
    verifiedChecksum: "Verified Checksum",
    dontShowAgain: "Don't show this dialog again",
    open: "Open",
    openFolder: "Open Folder",
  },
  batch: {
    title: "Add Batch Download (Wildcards & Link Checklist)",
    patternLabel: "URL Pattern (supports [01..12], [a..z], or [0..20:2])",
    targetQueue: "Target Queue",
    connections: "Connections per File",
    preview: "Preview",
    checkSizes: "Check Sizes",
    checkingSizes: "Checking...",
    selectAll: "Check All",
    selectNone: "Uncheck All",
    authUser: "HTTP Username (Optional)",
    authPass: "HTTP Password (Optional)",
    emptyPreview: "Enter a valid http:// or https:// pattern.",
    addAllQueue: "Add All to Queue",
    addStartQueue: "Add & Start Queue",
  },
  grabber: {
    title: "IDM Site Grabber",
    scanPage: "Scan Page",
    presetLabel: "File Filter Preset",
    customExts: "Custom Extensions (optional)",
    depth: "Depth:",
    sameDomain: "Same domain only",
    preserveFolders: "Preserve site folder structure",
    viewFlat: "Flat List",
    viewGrouped: "Folder Tree",
    projectsLabel: "Saved Projects",
    projectNamePlaceholder: "Project name...",
    saveProject: "Save Project",
    deleteProject: "Delete Project",
    minSizeKb: "Min Size (KB)",
    maxSizeKb: "Max Size (KB)",
    sizeCol: "Size",
    discoveredLinks: "Discovered Links",
    selectAll: "Select All",
    clear: "Clear",
    emptyHint: "Enter a web page URL and click Scan Page.",
    addQueue: "Add to Queue",
    downloadSelected: "Download Selected",
  },
  scheduler: {
    title: "Download Scheduler & Queue Settings",
    queue: "Queue",
    newQueue: "New Queue",
    newQueuePlaceholder: "Queue name (e.g. Night Queue)",
    deleteQueue: "Delete Queue",
    maxConcurrent: "Max Concurrent Downloads",
    enableAuto: "Enable automatic queue scheduling",
    timeWindow: "Active Time Window (Optional, local 24h)",
    startTime: "Start Time",
    stopTime: "Stop Time",
    oneTimeStart: "One-Time Start Date & Time (Optional)",
    stopAtEnd: "Stop scheduling queue when Stop Time is reached",
    postAction: "Action When Queue Completes",
    actionNone: "Do Nothing",
    actionNotify: "Show Completion Alert",
    actionExit: "Prompt & Exit OUNSML_Downloader",
    actionCommand: "Run Custom Command",
    postCommandLabel: "Shell Command to Run on Queue Completion",
    actionSleep: "Put Computer to Sleep (30s countdown)",
    actionHibernate: "Hibernate Computer (30s countdown)",
    actionShutdown: "Shut Down Computer (30s countdown)",
    startQueueNow: "Start Queue Now",
    stopQueueNow: "Stop Queue",
    saveSchedule: "Save Schedule",
  },
  options: {
    title: "OUNSML_Downloader Configuration (Options)",
    tabGeneral: "General",
    tabConnection: "Connections & Speed",
    tabSave: "Save & Antivirus",
    tabFileTypes: "File Types",
    tabProxy: "Proxy / Socks",
    tabLogins: "Site Logins",
    tabBrowser: "Browser Integration",
    confirmBeforeDownload: 'Show "Download File Info" confirmation dialog before starting browser downloads',
    autoOpenProgress: "Automatically open live chunk progress dialog when starting a download",
    showCompleteDialog: 'Show "Download Complete" summary dialog when finished',
    clipboardMonitor: "Monitor clipboard for downloadable URLs on window focus",
    showDropTarget: "Show floating IDM Drop Target basket on desktop",
    autoResumeStartup: "Automatically resume interrupted downloads after app restart/crash recovery",
    minimizeToTray: "Minimize to system tray when clicking the window Close (X) button",
    launchOnStartup: "Launch OUNSML_Downloader minimized automatically on OS startup",
    scanWithAntivirus: "Scan completed downloads automatically with antivirus scanner",
    avCommandLabel: "Antivirus Scanner Path / Command (e.g. Windows Defender MpCmdRun.exe)",
    ffmpegPathLabel: "FFmpeg Binary Path (HLS & YouTube MP4 audio/video muxing)",
    ytdlpPathLabel: "yt-dlp Binary Path (YouTube / 1000+ Video Sites)",
    videoEngineTitle: "YouTube & Streaming Video Engine Status",
    videoEngineReady: "Video Engine Ready",
    videoEngineMissing: "Not installed yet",
    installVideoToolsBtn: "Auto-Install / Update Video Engine (yt-dlp + ffmpeg)",
    speedLimiterKbs: "Quick Speed Limiter Target (KB/s)",
    domainLimitsTitle: "Per-Domain Max Connections Overrides",
    domainHostPlaceholder: "host (e.g. slowserver.com)",
    domainConnPlaceholder: "Max Conns",
    addRule: "Add Rule",
    removeBtn: "Remove",
    fileTypesHint: "Configure file extensions (comma-separated) automatically sorted into each category:",
    proxyMode: "Proxy Mode",
    proxySystem: "Use System Proxy Settings",
    proxyNone: "No Proxy (Direct Connection)",
    proxyManual: "Manual Proxy / SOCKS5",
    proxyProtocol: "Protocol",
    proxyHost: "Proxy Host / IP",
    proxyPort: "Port",
    proxyUsername: "Username (Optional)",
    proxyPassword: "Password (Optional)",
    proxyBypass: "No Proxy Bypass List (comma-separated hosts)",
    loginsTitle: "Saved HTTP Basic / FTP Credentials",
    loginsHost: "Server / Host",
    loginsUser: "Username",
    loginsPass: "Password",
    loginsPath: "Path Prefix (Optional)",
    loginsAdd: "Save Site Login",
    loginsEmpty: "No saved site credentials yet.",
    collisionPolicy: "When Destination File Exists",
    collisionRename: "Auto-rename (e.g. file (1).zip)",
    collisionOverwrite: "Overwrite existing file",
    collisionAsk: "Ask what to do (Overwrite / Auto-rename)",
    playSounds: "Play completion & error sound alerts",
    promptDuplicateUrl: "Warn when adding a URL that is already in the list",
    toolbarStyle: "Toolbar Style",
    toolbarFull: "Standard Icons + Labels",
    toolbarCompact: "Compact Bar",
    categoryFoldersTitle: "Per-Category Default Save Folders",
    customCategoriesTitle: "Custom Categories (IDM Sub-folders & Extensions)",
    customCatName: "Category Name",
    customCatExts: "Extensions (comma-separated, e.g. iso, img)",
    customCatDir: "Custom Save Folder (Optional)",
    addCustomCategory: "Add Category",
    excludedDomainsTitle: "Excluded Websites (Skip Browser Interception)",
    excludedDomainsHint: "One domain per line (synced to Browser Extension)",
    videoPanelMini: "Use compact mini floating video download button in browser",
    extensionSyncHint: "Desktop extension rules automatically sync to Chrome/Edge/Firefox via extension_sync.json.",
    language: "Interface Language",
    theme: "UI Theme",
    defaultConnections: "Default Max Connections per File (8–16 recommended)",
    globalSpeedLimit: "Global Speed Limit (KB/s, empty = unlimited)",
    minSplitThreshold: "Min Dynamic Split Threshold (KB)",
    maxRetries: "Max Retries per Segment (Exponential Backoff)",
    defaultDownloadFolder: "Default Download Folder",
    tempFolder: "Temporary Chunks Directory (.part files)",
    sortCategorySubfolders: "Sort downloads automatically into category subfolders (Compressed, Documents, Music, Programs, Video)",
    browserDesc: "Register the Native Messaging host for Chrome, Edge, Brave, and Firefox so the Manifest V3 extension can forward intercepted downloads with cookies & headers.",
    chromiumIds: "Chromium Extension ID(s)",
    firefoxIds: "Firefox Extension ID(s)",
    installHostBtn: "Install / Repair Native Messaging Host",
    registeredHosts: "Registered Native Messaging Hosts:",
    saveOptions: "Save Options",
  },
  siteLogin: {
    title: "Site Authentication Required (HTTP 401)",
    subtitle: "Enter credentials required to download from",
    username: "Username",
    password: "Password",
    saveForSite: "Remember credentials for this site in Site Logins",
    submitResume: "Save & Resume Download",
  },
  power: {
    title: "Scheduled Power Action",
    sleepMsg: "Queue completed. Your computer will enter Sleep mode in:",
    hibernateMsg: "Queue completed. Your computer will Hibernate in:",
    shutdownMsg: "Queue completed. Your computer will shut down in:",
    secondsLeft: "Click Cancel to abort the scheduled power action.",
    cancelCountdown: "Cancel Power Action",
    executeNow: "Execute Now",
  },
  refresh: {
    title: "Refresh Download Address",
    description: "Replace expired URL while preserving already downloaded chunks for:",
    submit: "Update & Resume",
  },
  update: {
    title: "Check for Updates",
    currentVersion: "Installed Version",
    manifestUrl: "Update Feed URL (GitHub Releases API or JSON manifest)",
    manifestHint: "Leave empty to inspect local build status, or paste a release JSON endpoint to check remotely.",
    checkNow: "Check Now",
    checking: "Checking...",
    available: "New Update Available",
    upToDate: "Up to Date",
    downloadUpdate: "Download Update",
    releaseNotes: "Release Notes",
  },
  about: {
    title: "OUNSML_Downloader — Cross-Platform v0.3",
    version: "Version",
    description: "Multi-segment HTTP/HTTPS/FTP/HLS (.m3u8 + AES-128) engine with dynamic chunk splitting, proxy & SOCKS5 support, Site Logins, SQLite WAL crash recovery, bandwidth throttling, MD5/SHA-256 & Antivirus checks, Scheduler, Site Grabber, and MV3 Browser Integration.",
  },
  dropTarget: {
    label: "IDM Drop",
    dropHint: "Drop URL",
  },
};

const KM: TranslationDict = {
  menu: {
    tasks: "កិច្ចការ",
    downloads: "ការទាញយក",
    view: "ទិដ្ឋភាព",
    options: "ជម្រើស",
    help: "ជំនួយ",
    addNew: "បន្ថែម URL ថ្មី...",
    openTorrent: "បើកឯកសារ .torrent...",
    batch: "ទាញយកជាឈុត (Batch)...",
    grabber: "ចាប់តំណពីវេបសាយ (Grabber)...",
    importEf2: "នាំចូលបញ្ជី (.ef2 / .txt)...",
    exportEf2: "នាំចេញបញ្ជី (.ef2)",
    exportUrls: "នាំចេញតំណ URLs (.txt)",
    exit: "ចាកចេញ",
    resume: "បន្តទាញយក",
    pause: "ផ្អាកការទាញយក",
    stopAll: "បញ្ឈប់ទាំងអស់",
    delete: "លុបចេញ",
    deleteCompleted: "លុបឯកសារទាញចប់ទាំងអស់",
    details: "មើលព័ត៌មាន Chunk",
    refreshUrl: "ផ្លាស់ប្តូរ URL ថ្មី",
    redownload: "ទាញយកឡើងវិញពីដើម",
    clipboardMonitor: "តាមដាន URL ពី Clipboard",
    dropTarget: "បង្ហាញប្រអប់ទម្លាក់ URL (Drop Target)",
    speedLimit: "កំណត់ល្បឿន",
    unlimited: "គ្មានដែនកំណត់",
    theme: "រចនាប័ទ្ម (Theme)",
    themeClassic: "Classic IDM",
    themeLight: "ពណ៌ភ្លឺ (Light)",
    themeDark: "ពណ៌ងងឹត (Dark)",
    language: "ភាសា (Language)",
    scheduler: "កំណត់ពេល និងជួរ...",
    configuration: "ការកំណត់ (Options)...",
    checkUpdates: "ពិនិត្យបច្ចុប្បន្នភាព (Update)...",
    about: "អំពី OUNSML_Downloader",
  },
  toolbar: {
    addUrl: "បន្ថែម URL",
    resume: "បន្ត",
    stop: "បញ្ឈប់",
    stopAll: "ឈប់ទាំងអស់",
    redownload: "ទាញឡើងវិញ",
    delete: "លុប",
    deleteCompleted: "លុបឯកសារចប់",
    speedLimiterOn: "កម្រិត: បើក",
    speedLimiterOff: "កម្រិត: បិទ",
    scheduler: "កំណត់ពេល",
    options: "ការកំណត់",
    batch: "ជាឈុត",
    grabber: "Grabber",
    update: "Update",
    dropTarget: "Drop Box",
    filterPlaceholder: "ស្វែងរកឯកសារ...",
    deleteTitle: "តើអ្នកចង់លុបការទាញយកដែលបានជ្រើសឬ?",
    deleteHint: "ឯកសារ Chunk បណ្តោះអាសន្ននឹងត្រូវលុបចេញដោយស្វ័យប្រវត្តិ។",
    deleteDiskFiles: "លុបឯកសារដែលបានទាញយករួចចេញពី Disk ផងដែរ",
    compactToolbar: "របារប៊ូតុងតូច",
    fullToolbar: "របារប៊ូតុងស្តង់ដារ",
  },
  sidebar: {
    categoriesHeader: "ប្រភេទឯកសារ",
    customCategoriesHeader: "ប្រភេទផ្ទាល់ខ្លួន",
    queuesHeader: "ជួររង់ចាំ",
    "All Downloads": "ការទាញយកទាំងអស់",
    Compressed: "ឯកសារបង្ហាប់",
    Documents: "ឯកសារ",
    Music: "តន្ត្រី",
    Programs: "កម្មវិធី",
    Video: "វីដេអូ",
    Unfinished: "មិនទាន់រួចរាល់",
    Finished: "បានបញ្ចប់",
  },
  columns: {
    fileName: "ឈ្មោះឯកសារ",
    size: "ទំហំ",
    statusProgress: "ស្ថានភាព / វឌ្ឍនភាព",
    timeLeft: "ពេលនៅសល់",
    transferRate: "ល្បឿនទាញយក",
    lastTryDate: "កាលបរិច្ឆេទចុងក្រោយ",
    queue: "ជួររង់ចាំ",
    description: "កំណត់ចំណាំ",
    saveTo: "ទីតាំងរក្សាទុក",
    showHideColumns: "ជ្រើសជួរឈរ (Columns)",
    resetColumns: "កំណត់ជួរឈរឡើងវិញ",
    emptyTable: "មិនទាន់មានឯកសារនៅទីនេះទេ។ ចុច បន្ថែម URL អូសតំណទម្លាក់ទីនេះ ឬទាញយកពី Browser។",
  },
  context: {
    resume: "បន្តការទាញយក",
    pause: "ផ្អាក / បញ្ឈប់",
    details: "មើលព័ត៌មានលម្អិត Chunk",
    properties: "លក្ខណៈសម្បត្តិ (Properties)...",
    moveToQueue: "ផ្លាស់ទីទៅជួរ",
    openFile: "បើកឯកសារ",
    openFolder: "បើកថតឯកសារ",
    refreshUrl: "ផ្លាស់ប្តូរអាសយដ្ឋាន URL ថ្មី...",
    redownload: "ទាញយកឡើងវិញពីដើម",
    moveUp: "រំកិលឡើងលើក្នុងជួរ",
    moveDown: "រំកិលចុះក្រោមក្នុងជួរ",
    copyUrl: "ចម្លង URL ដើម",
    deleteList: "លុបចេញ...",
  },
  properties: {
    title: "លក្ខណៈសម្បត្តិការទាញយក (Properties)",
    url: "អាសយដ្ឋាន (URL)",
    fileName: "ឈ្មោះឯកសារ",
    saveTo: "ថតរក្សាទុក",
    category: "ប្រភេទ",
    customCategory: "ប្រភេទផ្ទាល់ខ្លួន",
    noneOption: "(គ្មាន — តាមស្តង់ដារ)",
    connections: "តំណភ្ជាប់អតិបរមា (1–32)",
    description: "កំណត់ចំណាំ",
    mirrors: "Mirror URLs បន្ថែម (មួយជួរមួយ URL)",
    save: "រក្សាទុក",
  },
  statusBar: {
    activeDownloads: "កំពុងទាញយក:",
    totalRate: "ល្បឿនសរុប:",
    globalLimit: "កម្រិតល្បឿន:",
    unlimited: "គ្មានដែនកំណត់",
    browserHost: "Browser Host:",
  },
  common: {
    cancel: "បោះបង់",
    close: "បិទ",
    save: "រក្សាទុក",
    browse: "ជ្រើសរើស",
    apply: "អនុវត្ត",
    queue: "ជួររង់ចាំ",
    unlimited: "គ្មានដែនកំណត់",
    dismiss: "បិទសារ",
    yes: "បាទ/ចាស",
    no: "ទេ",
  },
  addUrl: {
    title: "បន្ថែមតំណទាញយកថ្មី",
    urlLabel: "អាសយដ្ឋាន (URL)",
    saveAs: "រក្សាទុកជាឈ្មោះ (ស្រេចចិត្ត)",
    autoDetect: "រកឈ្មោះស្វ័យប្រវត្តិពី Server",
    saveTo: "ថតរក្សាទុក",
    connections: "ចំនួនតំណភ្ជាប់ (1–32)",
    speedLimit: "កំណត់ល្បឿន (KB/s, ទទេ = គ្មានដែនកំណត់)",
    expectedChecksum: "Checksum ផ្ទៀងផ្ទាត់ (ស្រេចចិត្ត)",
    customHeaders: "HTTP Headers បន្ថែម (Key: Value មួយជួរមួយ)",
    mirrorsLabel: "តំណ Mirror ជំនួស (ស្រេចចិត្ត, មួយជួរមួយ)",
    mirrorsPlaceholder: "https://mirror2.example.com/file.zip",
    descriptionLabel: "កំណត់ចំណាំ (ស្រេចចិត្ត)",
    downloadLater: "ទុកទាញយកពេលក្រោយ",
    startDownload: "ចាប់ផ្តើមទាញយក",
  },
  confirm: {
    title: "ព័ត៌មានឯកសារមុនទាញយក",
    size: "ទំហំឯកសារ",
    probing: "កំពុងពិនិត្យ...",
    resumeSupport: "គាំទ្រ Resume",
    resumeYes: "គាំទ្រ (Multi-Segment)",
    resumeNo: "មិនគាំទ្រ (Single Stream)",
    connections: "តំណភ្ជាប់",
    fileName: "ឈ្មោះឯកសារ",
    category: "ប្រភេទ",
    hlsQuality: "គុណភាពវីដេអូ HLS",
    hlsDefaultBest: "ស្វ័យប្រវត្តិ (ល្អបំផុត)",
    videoQuality: "គុណភាពវីដេអូ / ទម្រង់",
    downloadType: "ប្រភេទទាញយក",
    typeVideo: "វីដេអូ (MP4)",
    typeAudio: "សំឡេងតែប៉ុណ្ណោះ (MP3 / M4A)",
    videoToolsMissing: "សម្រាប់ YouTube និងគេហទំព័រវីដេអូ ត្រូវដំឡើង Video Engine (yt-dlp + ffmpeg) ដើម្បីទាញយក MP4 ច្បាស់ជាមួយសំឡេង។",
    installVideoToolsBtn: "ដំឡើង Video Engine ឥឡូវនេះ",
    installingTools: "កំពុងទាញយក និងដំឡើង yt-dlp + ffmpeg...",
    openOnComplete: "បើកឯកសារស្វ័យប្រវត្តិពេលទាញចប់",
    openFolderOnComplete: "បើកថតឯកសារពេលទាញចប់",
    saveAs: "រក្សាទុកជា",
    saveAsFolder: "រក្សាទុកក្នុងថត",
    description: "ការពិពណ៌នា",
    unknownSize: "មិនស្គាល់",
    cookiesAttached: "បានភ្ជាប់ Cookies ពី Browser រួច",
    downloadLater: "ទាញយកពេលក្រោយ",
    startDownload: "ចាប់ផ្តើមទាញយក",
    duplicateUrlTitle: "តំណ URL នេះមានរួចហើយ",
    duplicateUrlHint: "URL នេះមាននៅក្នុងបញ្ជីទាញយករបស់អ្នករួចហើយ:",
    existingFileTitle: "មានឯកសារឈ្មោះដូចគ្នាលើ Disk",
    existingFileHint: "មានឯកសារឈ្មោះនេះរួចហើយក្នុងថតរក្សាទុក:",
    overwriteFile: "សរសេរជាន់លើឯកសារចាស់",
    autoRenameFile: "ទាញយកដោយប្តូរឈ្មោះ (ថែមលេខ)",
    downloadAnyway: "បន្ថែមទាញយកដដែល",
    openExisting: "បើកឯកសារចាស់",
    previewZip: "មើលខាងក្នុង ZIP",
    zipContentsTitle: "មាតិកាក្នុងឯកសារ ZIP ពី Server",
    extractSingleFile: "ទាញយកឯកសារនេះ",
    extractingEntry: "កំពុងទាញយក...",
    zipEmptyOrUnsupported: "មិនអាចអានមាតិកា ZIP ឬ Server មិនគាំទ្រ HTTP Range។",
  },
  detail: {
    tabStatus: "ស្ថានភាពទាញយក",
    tabSpeedLimiter: "កម្រិតល្បឿន",
    tabCompletion: "ជម្រើសពេលចប់",
    showDetails: "បង្ហាញលម្អិត",
    hideDetails: "លាក់លម្អិត",
    mainList: "បញ្ជីមេ",
    resumeCapability: "លទ្ធភាព Resume",
    enableSpeedLimiter: "ប្រើកម្រិតល្បឿនសម្រាប់ឯកសារនេះ",
    status: "ស្ថានភាព",
    downloadedSize: "បានទាញយក / ទំហំសរុប",
    transferRate: "ល្បឿនទាញយក",
    timeLeft: "ពេលនៅសល់",
    overallProgress: "វឌ្ឍនភាពសរុប",
    byteMapTitle: "ផែនទីផ្នែក Byte ផ្ទាល់ (Dynamic Splitting)",
    rangeSupported: "គាំទ្រ HTTP Range",
    singleStream: "តំណភ្ជាប់ទោល",
    chunkBarsTitle: "របារវឌ្ឍនភាព Chunk នីមួយៗ",
    waitingProbe: "ផ្នែកនានានឹងបង្ហាញបន្ទាប់ពីពិនិត្យតំណភ្ជាប់រួច។",
    perDownloadLimit: "កំណត់ល្បឿនឯកសារនេះ (KB/s)",
    integrity: "ផ្ទៀងផ្ទាត់ឯកសារ",
    computedOnComplete: "គណនាពេលទាញយកចប់",
    onCompletionTitle: "ជម្រើសពេលទាញយកចប់",
    openFileComplete: "បើកឯកសារពេលរួចរាល់",
    openFolderComplete: "បើកថតឯកសារពេលរួចរាល់",
    avStatusLabel: "ស្កេនមេរោគ (Antivirus)",
    notScanned: "មិនទាន់ស្កេន",
    redownloadBtn: "ទាញយកឡើងវិញ",
    mirrorsInfo: "Mirror ជំនួស",
    openFolder: "បើកថតឯកសារ",
    refreshAddress: "ប្តូរ URL ថ្មី",
    pause: "ផ្អាក",
    resume: "បន្ត",
    fileSizeLabel: "ទំហំឯកសារ",
    downloadedLabel: "បានទាញយក",
    connSectionTitle: "ទីតាំងចាប់ផ្តើម និងវឌ្ឍនភាពតាមតំណភ្ជាប់នីមួយៗ",
    colNum: "ល.រ",
    colDownloaded: "បានទាញយក",
    colInfo: "ព័ត៌មាន",
    sendGet: "កំពុងផ្ញើ GET...",
    receivingData: "កំពុងទទួលទិន្នន័យ...",
    connecting: "កំពុងភ្ជាប់...",
    pausedLabel: "បានផ្អាក",
    completedLabel: "បានបញ្ចប់",
    failedLabel: "មានបញ្ហា",
  },
  complete: {
    title: "ការទាញយកបានបញ្ចប់",
    fileName: "ឈ្មោះឯកសារ",
    downloadedSize: "ទំហំបានទាញយក",
    category: "ប្រភេទ",
    savedLocation: "ទីតាំងរក្សាទុក",
    verifiedChecksum: "Checksum បានផ្ទៀងផ្ទាត់",
    dontShowAgain: "កុំបង្ហាញផ្ទាំងនេះម្តងទៀត",
    open: "បើកឯកសារ",
    openFolder: "បើកថត",
  },
  batch: {
    title: "ទាញយកជាឈុត (Wildcards & បញ្ជីតំណ)",
    patternLabel: "ទម្រង់ URL (គាំទ្រ [01..12], [a..z], ឬ [0..20:2])",
    targetQueue: "ជួរគោលដៅ",
    connections: "តំណភ្ជាប់ក្នុងមួយឯកសារ",
    preview: "មើលបញ្ជីតំណ",
    checkSizes: "ពិនិត្យទំហំឯកសារ",
    checkingSizes: "កំពុងពិនិត្យ...",
    selectAll: "ជ្រើសទាំងអស់",
    selectNone: "ដកជម្រើសទាំងអស់",
    authUser: "ឈ្មោះអ្នកប្រើ HTTP (ស្រេចចិត្ត)",
    authPass: "ពាក្យសម្ងាត់ HTTP (ស្រេចចិត្ត)",
    emptyPreview: "សូមបញ្ចូលទម្រង់ http:// ឬ https:// ឲ្យត្រឹមត្រូវ។",
    addAllQueue: "ដាក់ចូលជួរទាំងអស់",
    addStartQueue: "ដាក់ចូល & ចាប់ផ្តើមជួរ",
  },
  grabber: {
    title: "IDM Site Grabber",
    scanPage: "ស្កេនទំព័រ",
    presetLabel: "តម្រងប្រភេទឯកសារ",
    customExts: "កន្ទុយឯកសារផ្ទាល់ខ្លួន",
    depth: "ជម្រៅ:",
    sameDomain: "តែក្នុង Domain ដូចគ្នា",
    preserveFolders: "រក្សារចនាសម្ព័ន្ធថតរបស់វេបសាយ",
    viewFlat: "បញ្ជីធម្មតា",
    viewGrouped: "មើលតាមថត",
    projectsLabel: "គម្រោងដែលបានរក្សាទុក",
    projectNamePlaceholder: "ឈ្មោះគម្រោង...",
    saveProject: "រក្សាទុកគម្រោង",
    deleteProject: "លុបគម្រោង",
    minSizeKb: "ទំហំអប្បបរមា (KB)",
    maxSizeKb: "ទំហំអតិបរមា (KB)",
    sizeCol: "ទំហំ",
    discoveredLinks: "តំណដែលរកឃើញ",
    selectAll: "ជ្រើសទាំងអស់",
    clear: "សម្អាត",
    emptyHint: "បញ្ចូល URL វេបសាយ រួចចុច ស្កេនទំព័រ។",
    addQueue: "ដាក់ចូលជួរ",
    downloadSelected: "ទាញយកដែលបានជ្រើស",
  },
  scheduler: {
    title: "កំណត់ពេល និងជួរទាញយក",
    queue: "ជួររង់ចាំ",
    newQueue: "ជួរថ្មី",
    newQueuePlaceholder: "ឈ្មោះជួរថ្មី (ឧ. Night Queue)",
    deleteQueue: "លុបជួរ",
    maxConcurrent: "ចំនួនទាញយកព្រមគ្នាអតិបរមា",
    enableAuto: "បើកដំណើរការកំណត់ពេលស្វ័យប្រវត្តិ",
    timeWindow: "ចន្លោះម៉ោងដំណើរការ (24 ម៉ោង)",
    startTime: "ម៉ោងចាប់ផ្តើម",
    stopTime: "ម៉ោងឈប់",
    oneTimeStart: "ថ្ងៃ និងម៉ោងចាប់ផ្តើមតែម្តង (ស្រេចចិត្ត)",
    stopAtEnd: "បញ្ឈប់ជួរពេលដល់ម៉ោងឈប់",
    postAction: "សកម្មភាពពេលជួរទាញយកចប់",
    actionNone: "មិនធ្វើអ្វីទេ",
    actionNotify: "បង្ហាញការជូនដំណឹង",
    actionExit: "សួរដើម្បីបិទកម្មវិធី",
    actionCommand: "ដំណើរការ Command ផ្ទាល់ខ្លួន",
    postCommandLabel: "Shell Command ដែលត្រូវដំណើរការពេលជួរចប់",
    actionSleep: "ដាក់កុំព្យូទ័រឲ្យ Sleep (រាប់ថយក្រោយ 30វិនាទី)",
    actionHibernate: "ដាក់កុំព្យូទ័រឲ្យ Hibernate (រាប់ថយក្រោយ 30វិនាទី)",
    actionShutdown: "បិទកុំព្យូទ័រ Shutdown (រាប់ថយក្រោយ 30វិនាទី)",
    startQueueNow: "ចាប់ផ្តើមជួរឥឡូវ",
    stopQueueNow: "បញ្ឈប់ជួរ",
    saveSchedule: "រក្សាទុកកំណត់ពេល",
  },
  options: {
    title: "ការកំណត់កម្មវិធី OUNSML_Downloader (Options)",
    tabGeneral: "ទូទៅ",
    tabConnection: "តំណភ្ជាប់ & ល្បឿន",
    tabSave: "ថត & Antivirus",
    tabFileTypes: "ប្រភេទឯកសារ",
    tabProxy: "Proxy / Socks",
    tabLogins: "គណនីគេហទំព័រ",
    tabBrowser: "ភ្ជាប់ Browser",
    confirmBeforeDownload: 'បង្ហាញផ្ទាំង "ព័ត៌មានឯកសារ" មុនចាប់ផ្តើមទាញយកពី Browser',
    autoOpenProgress: "បើកផ្ទាំងតាមដាន Chunk ដោយស្វ័យប្រវត្តិពេលចាប់ផ្តើមទាញយក",
    showCompleteDialog: 'បង្ហាញផ្ទាំង "ការទាញយកបានបញ្ចប់" ពេលរួចរាល់',
    clipboardMonitor: "តាមដានតំណទាញយកពី Clipboard ពេលបើកផ្ទាំងកម្មវិធី",
    showDropTarget: "បង្ហាញប្រអប់ទម្លាក់ URL អណ្តែតលើអេក្រង់ (Drop Target)",
    autoResumeStartup: "បន្តការទាញយកដែលផ្អាកដោយស្វ័យប្រវត្តិពេលបើកកម្មវិធីវិញ",
    minimizeToTray: "លាក់ទៅ System Tray ពេលចុចប៊ូតុងបិទ (X) លើផ្ទាំងកម្មវិធី",
    launchOnStartup: "បើក OUNSML_Downloader ស្វ័យប្រវត្តិក្នុង Tray ពេលបើកកុំព្យូទ័រ",
    scanWithAntivirus: "ស្កេនមេរោគដោយស្វ័យប្រវត្តិលើឯកសារដែលទាញយកចប់",
    avCommandLabel: "ទីតាំងកម្មវិធី Antivirus (ឧ. Windows Defender MpCmdRun.exe)",
    ffmpegPathLabel: "ទីតាំង FFmpeg (សម្រាប់បម្លែង HLS និងភ្ជាប់សំឡេងវីដេអូ YouTube)",
    ytdlpPathLabel: "ទីតាំង yt-dlp (សម្រាប់ YouTube / គេហទំព័រវីដេអូ)",
    videoEngineTitle: "ស្ថានភាព Video Engine (YouTube / HLS)",
    videoEngineReady: "រួចរាល់ (Ready)",
    videoEngineMissing: "មិនទាន់បានដំឡើង",
    installVideoToolsBtn: "ដំឡើង / ធ្វើបច្ចុប្បន្នភាព Video Engine (yt-dlp + ffmpeg)",
    speedLimiterKbs: "ល្បឿន Quick Speed Limiter (KB/s)",
    domainLimitsTitle: "កំណត់ចំនួនតំណភ្ជាប់អតិបរមាតាម Domain",
    domainHostPlaceholder: "host (ឧ. slowserver.com)",
    domainConnPlaceholder: "តំណភ្ជាប់អតិបរមា",
    addRule: "បន្ថែម",
    removeBtn: "លុប",
    fileTypesHint: "កំណត់កន្ទុយឯកសារ (បំបែកដោយសញ្ញា ,) ដើម្បីរៀបចំចូលប្រភេទនីមួយៗ:",
    proxyMode: "ទម្រង់ Proxy",
    proxySystem: "ប្រើ Proxy របស់ប្រព័ន្ធ (System)",
    proxyNone: "មិនប្រើ Proxy (ផ្ទាល់)",
    proxyManual: "កំណត់ Proxy / SOCKS5 ដោយដៃ",
    proxyProtocol: "ពិធីការ (Protocol)",
    proxyHost: "អាសយដ្ឋាន Proxy Host / IP",
    proxyPort: "Port",
    proxyUsername: "ឈ្មោះអ្នកប្រើ (ស្រេចចិត្ត)",
    proxyPassword: "ពាក្យសម្ងាត់ (ស្រេចចិត្ត)",
    proxyBypass: "បញ្ជីរំលង Proxy (បំបែកដោយ ,)",
    loginsTitle: "គណនី HTTP Basic / FTP ដែលបានរក្សាទុក",
    loginsHost: "Server / Host",
    loginsUser: "ឈ្មោះអ្នកប្រើ",
    loginsPass: "ពាក្យសម្ងាត់",
    loginsPath: "Path Prefix (ស្រេចចិត្ត)",
    loginsAdd: "រក្សាទុកគណនី",
    loginsEmpty: "មិនទាន់មានគណនីគេហទំព័រដែលបានរក្សាទុកទេ។",
    collisionPolicy: "ពេលមានឯកសារឈ្មោះដូចគ្នា",
    collisionRename: "ប្តូរឈ្មោះស្វ័យប្រវត្តិ (ឧ. file (1).zip)",
    collisionOverwrite: "សរសេរជាន់លើឯកសារចាស់",
    collisionAsk: "សួរមុន (សរសេរជាន់ / ប្តូរឈ្មោះ)",
    playSounds: "បន្លឺសំឡេងពេលទាញយកចប់ ឬមានបញ្ហា",
    promptDuplicateUrl: "ដាស់តឿនពេល URL ដដែលមានក្នុងបញ្ជីរួចហើយ",
    toolbarStyle: "រចនាប័ទ្មរបារប៊ូតុង (Toolbar)",
    toolbarFull: "រូបតំណាង + អក្សរ",
    toolbarCompact: "របារប៊ូតុងតូច",
    categoryFoldersTitle: "ថតរក្សាទុកតាមប្រភេទឯកសារនីមួយៗ",
    customCategoriesTitle: "ប្រភេទផ្ទាល់ខ្លួន (កន្ទុយឯកសារ និងថតរក្សាទុក)",
    customCatName: "ឈ្មោះប្រភេទ",
    customCatExts: "កន្ទុយឯកសារ (បំបែកដោយ , ឧ. iso, img)",
    customCatDir: "ថតរក្សាទុកផ្ទាល់ខ្លួន (ស្រេចចិត្ត)",
    addCustomCategory: "បន្ថែមប្រភេទ",
    excludedDomainsTitle: "គេហទំព័រដែលលើកលែង (មិនចាប់ពី Browser)",
    excludedDomainsHint: "មួយ Domain ក្នុងមួយជួរ (Sync ទៅ Browser Extension)",
    videoPanelMini: "បង្ហាញប៊ូតុងទាញយកវីដេអូតូចលើគេហទំព័រ",
    extensionSyncHint: "ការកំណត់លើកម្មវិធីនឹង Sync ស្វ័យប្រវត្តិទៅ Browser Extension តាម extension_sync.json។",
    language: "ភាសាកម្មវិធី (Language)",
    theme: "រចនាប័ទ្ម (Theme)",
    defaultConnections: "ចំនួនតំណភ្ជាប់លំនាំដើម (ណែនាំ 8–16)",
    globalSpeedLimit: "កម្រិតល្បឿនសរុប (KB/s, ទទេ = គ្មានដែនកំណត់)",
    minSplitThreshold: "ទំហំអប្បបរមាសម្រាប់បំបែក Chunk (KB)",
    maxRetries: "ចំនួនព្យាយាមម្តងទៀតអតិបរមា",
    defaultDownloadFolder: "ថតទាញយកលំនាំដើម",
    tempFolder: "ថតឯកសារ Chunk បណ្តោះអាសន្ន (.part)",
    sortCategorySubfolders: "រៀបចំឯកសារចូលថតតាមប្រភេទស្វ័យប្រវត្តិ (Compressed, Documents, Music, Programs, Video)",
    browserDesc: "ចុះឈ្មោះ Native Messaging Host សម្រាប់ Chrome, Edge, Brave និង Firefox ដើម្បីឲ្យ Extension បញ្ជូនតំណជាមួយ Cookies & Headers។",
    chromiumIds: "Chromium Extension ID(s)",
    firefoxIds: "Firefox Extension ID(s)",
    installHostBtn: "ដំឡើង / ជួសជុល Native Messaging Host",
    registeredHosts: "បានចុះឈ្មោះ Native Messaging Hosts សម្រាប់:",
    saveOptions: "រក្សាទុកការកំណត់",
  },
  siteLogin: {
    title: "តម្រូវឲ្យបញ្ចូលគណនីគេហទំព័រ (HTTP 401)",
    subtitle: "សូមបញ្ចូលឈ្មោះអ្នកប្រើ និងពាក្យសម្ងាត់សម្រាប់",
    username: "ឈ្មោះអ្នកប្រើ (Username)",
    password: "ពាក្យសម្ងាត់ (Password)",
    saveForSite: "ចងចាំគណនីនេះទុកក្នុង Site Logins",
    submitResume: "រក្សាទុក & បន្តទាញយក",
  },
  power: {
    title: "កំណត់ពេលថាមពលប្រព័ន្ធ",
    sleepMsg: "ជួរទាញយកបានបញ្ចប់។ កុំព្យូទ័រនឹងចូល Sleep ក្នុងរយៈពេល:",
    hibernateMsg: "ជួរទាញយកបានបញ្ចប់។ កុំព្យូទ័រនឹងចូល Hibernate ក្នុងរយៈពេល:",
    shutdownMsg: "ជួរទាញយកបានបញ្ចប់។ កុំព្យូទ័រនឹងបិទម៉ាស៊ីន (Shutdown) ក្នុងរយៈពេល:",
    secondsLeft: "ចុច បោះបង់ ប្រសិនបើមិនចង់ឲ្យប្រព័ន្ធអនុវត្តសកម្មភាពនេះ។",
    cancelCountdown: "បោះបង់សកម្មភាព",
    executeNow: "អនុវត្តឥឡូវនេះ",
  },
  refresh: {
    title: "ផ្លាស់ប្តូរអាសយដ្ឋាន URL ថ្មី",
    description: "ជំនួស URL ដែលផុតកំណត់ដោយរក្សាទុក Chunk ដែលបានទាញយករួចសម្រាប់:",
    submit: "ធ្វើបច្ចុប្បន្នភាព & បន្ត",
  },
  update: {
    title: "ពិនិត្យបច្ចុប្បន្នភាព (Check for Updates)",
    currentVersion: "កំណែបច្ចុប្បន្ន",
    manifestUrl: "URL សម្រាប់ពិនិត្យកំណែថ្មី (GitHub Releases ឬ JSON manifest)",
    manifestHint: "ទុកទទេដើម្បីពិនិត្យស្ថានភាពក្នុងម៉ាស៊ីន ឬបញ្ចូលតំណ Release JSON ដើម្បីពិនិត្យតាមអ៊ីនធឺណិត។",
    checkNow: "ពិនិត្យឥឡូវនេះ",
    checking: "កំពុងពិនិត្យ...",
    available: "មានកំណែថ្មី!",
    upToDate: "កំណែចុងក្រោយរួចហើយ",
    downloadUpdate: "ទាញយកកំណែថ្មី",
    releaseNotes: "ព័ត៌មានកំណែថ្មី",
  },
  about: {
    title: "OUNSML_Downloader — កំណែ v0.3",
    version: "កំណែ",
    description: "កម្មវិធីគ្រប់គ្រងការទាញយកល្បឿនលឿនគាំទ្រ HTTP/HTTPS/FTP/HLS (.m3u8 + AES-128) បំបែក Chunk ស្វ័យប្រវត្តិ Proxy/SOCKS5 គណនីគេហទំព័រ SQLite WAL ផ្ទៀងផ្ទាត់ MD5/SHA-256 & Antivirus កំណត់ពេលជួរ Site Grabber និងភ្ជាប់ Browser MV3។",
  },
  dropTarget: {
    label: "IDM ទម្លាក់",
    dropHint: "ទម្លាក់ URL",
  },
};

export function getTranslations(lang?: UiLanguage | string | null): TranslationDict {
  return lang === "km" ? KM : EN;
}
