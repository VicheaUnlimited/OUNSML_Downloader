export type DownloadStatus =
  | "queued"
  | "probing"
  | "downloading"
  | "paused"
  | "merging"
  | "verifying"
  | "completed"
  | "error"
  | "cancelled";

export type SegmentStatus =
  | "pending"
  | "active"
  | "paused"
  | "completed"
  | "failed";

export type Category =
  | "Compressed"
  | "Documents"
  | "Music"
  | "Programs"
  | "Video"
  | "General";

export type ChecksumAlgo = "md5" | "sha256";

export type PostAction =
  | "none"
  | "notify"
  | "exit"
  | "command"
  | "sleep"
  | "hibernate"
  | "shutdown";

export type FileCollisionPolicy = "auto_rename" | "overwrite" | "ask";

export interface CustomCategory {
  id: string;
  name: string;
  extensions: string[];
  save_dir?: string | null;
}

export interface DuplicateCheckResult {
  existing_url_task?: DownloadTask | null;
  disk_file_exists: boolean;
  target_path: string;
  auto_renamed_filename: string;
}

export interface BatchCheckItem {
  url: string;
  reachable: boolean;
  filename: string;
  total_size?: number | null;
  supports_ranges: boolean;
  error?: string | null;
}

export interface ZipEntryPreview {
  index: number;
  filename: string;
  compressed_size: number;
  uncompressed_size: number;
  compression_method: number;
  local_header_offset: number;
  is_dir: boolean;
}

export interface GrabberProject {
  id: string;
  name: string;
  root_url: string;
  max_depth: number;
  same_domain_only: boolean;
  preset: string;
  custom_extensions: string;
  preserve_folder_structure: boolean;
  updated_at: number;
}

export type ProxyMode = "system" | "none" | "manual";

export type ProxyProtocol = "http" | "https" | "socks5";

export interface ProxyConfig {
  mode: ProxyMode;
  protocol: ProxyProtocol;
  host: string;
  port: number;
  username?: string | null;
  password?: string | null;
  bypass_list: string[];
}

export interface SiteLogin {
  id: string;
  host: string;
  username: string;
  password: string;
  path_prefix?: string | null;
  created_at: number;
}

export interface HlsVariant {
  url: string;
  bandwidth: number;
  resolution?: string | null;
  codecs?: string | null;
  name: string;
  audio_url?: string | null;
}

export interface DownloadTask {
  id: string;
  url: string;
  final_url?: string | null;
  filename: string;
  dest_dir: string;
  temp_dir: string;
  category: Category;
  mime_type?: string | null;
  total_size?: number | null;
  downloaded_bytes: number;
  supports_ranges: boolean;
  etag?: string | null;
  last_modified?: string | null;
  headers?: Record<string, string> | null;
  incognito: boolean;
  expected_checksum_algo?: ChecksumAlgo | null;
  expected_checksum_hex?: string | null;
  actual_checksum_hex?: string | null;
  status: DownloadStatus;
  error_message?: string | null;
  max_connections: number;
  speed_limit_bps?: number | null;
  retry_count: number;
  queue_id?: string | null;
  created_at: number;
  last_try_at: number;
  completed_at?: number | null;
  mirrors?: string[];
  description?: string | null;
  queue_order?: number;
  on_complete_open_file?: boolean;
  on_complete_open_folder?: boolean;
  av_status?: string | null;
  video_format?: string | null;
  custom_category?: string | null;
}

export interface Segment {
  id: number;
  download_id: string;
  segment_index: number;
  start_byte: number;
  end_byte?: number | null;
  downloaded_bytes: number;
  temp_filename: string;
  status: SegmentStatus;
  updated_at: number;
}

export interface SegmentProgress {
  id: number;
  segment_index: number;
  start_byte: number;
  end_byte?: number | null;
  downloaded_bytes: number;
  speed_bps: number;
  status: SegmentStatus;
  retry_count: number;
}

export interface ProgressSnapshot {
  download_id: string;
  status: DownloadStatus;
  total_size?: number | null;
  downloaded_bytes: number;
  speed_bps: number;
  eta_seconds?: number | null;
  active_connections: number;
  segments: SegmentProgress[];
  merge_progress_pct?: number | null;
  actual_checksum_hex?: string | null;
  error_message?: string | null;
}

export interface DownloadDetail {
  task: DownloadTask;
  segments: Segment[];
}

export interface QueueConfig {
  id: string;
  name: string;
  max_concurrent: number;
  start_time?: string | null;
  stop_time?: string | null;
  days_mask: number;
  post_action: PostAction;
  post_command?: string | null;
  enabled: boolean;
  one_time_start_at?: number | null;
  stop_at_end?: boolean;
}

export type UiLanguage = "en" | "km";

export type UiTheme = "classic" | "light" | "dark";

export interface AppSettings {
  default_connections: number;
  min_segment_size_bytes: number;
  min_split_size_bytes: number;
  global_speed_limit_bps?: number | null;
  max_retries: number;
  base_retry_delay_ms: number;
  max_retry_delay_ms: number;
  default_download_dir: string;
  temp_dir: string;
  auto_resume_on_startup: boolean;
  show_progress_dialog_on_start: boolean;
  file_collision_policy: FileCollisionPolicy;
  category_extensions: Record<string, string[]>;
  use_category_subfolders: boolean;
  category_dirs: Record<string, string>;
  confirm_before_download: boolean;
  show_complete_dialog: boolean;
  clipboard_monitor: boolean;
  language: UiLanguage;
  theme: UiTheme;
  show_drop_target: boolean;
  update_manifest_url: string;
  chromium_extension_ids: string[];
  firefox_extension_ids: string[];
  proxy?: ProxyConfig;
  per_domain_max_connections?: Record<string, number>;
  minimize_to_tray_on_close?: boolean;
  launch_on_startup?: boolean;
  scan_with_antivirus?: boolean;
  av_command?: string;
  ffmpeg_path?: string;
  ytdlp_path?: string;
  speed_limiter_enabled?: boolean;
  speed_limiter_bps?: number;
  custom_categories?: CustomCategory[];
  play_sounds?: boolean;
  prompt_duplicate_url?: boolean;
  toolbar_style?: "full" | "compact" | string;
  hidden_columns?: string[];
  column_widths?: Record<string, number>;
  excluded_domains?: string[];
  extension_intercept_exts?: string[];
  video_panel_mini?: boolean;
  prevent_download_key?: string;
  force_download_key?: string;
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version?: string | null;
  update_available: boolean;
  release_notes?: string | null;
  download_url?: string | null;
  checked_at: number;
  message: string;
}

export interface VideoToolsStatus {
  ytdlp_path?: string | null;
  ffmpeg_path?: string | null;
  tools_dir: string;
  ready: boolean;
}

export interface ProbePreview {
  final_url: string;
  filename: string;
  mime_type?: string | null;
  total_size?: number | null;
  supports_ranges: boolean;
  category: Category;
  suggested_dest_dir: string;
  is_hls?: boolean;
  is_video_page?: boolean;
  video_tools_ready?: boolean;
  hls_variants?: HlsVariant[];
}

export interface GrabbedLink {
  url: string;
  filename: string;
  category: Category;
  source_tag: string;
  size_bytes?: number | null;
}

export interface AddDownloadRequest {
  url: string;
  filename?: string | null;
  dest_dir?: string | null;
  category?: Category | null;
  headers?: Record<string, string> | null;
  incognito: boolean;
  max_connections?: number | null;
  speed_limit_bps?: number | null;
  expected_checksum_algo?: ChecksumAlgo | null;
  expected_checksum_hex?: string | null;
  queue_id?: string | null;
  start_immediately: boolean;
  mirrors?: string[];
  description?: string | null;
  on_complete_open_file?: boolean;
  on_complete_open_folder?: boolean;
  video_format?: string | null;
  custom_category?: string | null;
}

export type EngineEvent =
  | { type: "task_added"; task: DownloadTask }
  | { type: "task_updated"; task: DownloadTask }
  | { type: "task_removed"; download_id: string }
  | { type: "progress_batch"; snapshots: ProgressSnapshot[] }
  | { type: "queue_completed"; queue_id: string; post_action: PostAction }
  | { type: "auth_required"; download_id: string; url: string; host: string };

export type CategoryFilter =
  | "All Downloads"
  | "Compressed"
  | "Documents"
  | "Music"
  | "Programs"
  | "Video"
  | "Unfinished"
  | "Finished";

export type SidebarFilter =
  | CategoryFilter
  | { queueId: string }
  | { customCategoryId: string };
