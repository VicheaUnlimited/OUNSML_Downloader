import type { DownloadStatus, DownloadTask, SidebarFilter } from "../types/download";

export function formatBytes(bytes?: number | null): string {
  if (bytes == null || Number.isNaN(bytes)) return "Unknown";
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(2)} ${units[idx]}`;
}

export function formatSpeed(bps?: number | null): string {
  if (!bps || bps <= 0) return "--";
  return `${formatBytes(bps)}/s`;
}

export function formatEta(seconds?: number | null): string {
  if (seconds == null || seconds < 0 || !Number.isFinite(seconds)) return "--";
  if (seconds === 0) return "0s";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m.toString().padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${s.toString().padStart(2, "0")}s`;
  return `${s}s`;
}

export function formatDate(epochSeconds?: number | null): string {
  if (!epochSeconds) return "--";
  const d = new Date(epochSeconds * 1000);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function isUnfinishedStatus(status: DownloadStatus): boolean {
  return status !== "completed" && status !== "cancelled";
}

export function isActiveStatus(status: DownloadStatus): boolean {
  return (
    status === "probing" ||
    status === "downloading" ||
    status === "merging" ||
    status === "verifying"
  );
}

export function statusLabel(
  status: DownloadStatus,
  pct?: number | null,
  activeConns?: number,
  mergePct?: number | null
): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "probing":
      return "Connecting...";
    case "downloading":
      return `${(pct ?? 0).toFixed(1)}%${activeConns ? ` (${activeConns} conn)` : ""}`;
    case "paused":
      return pct != null ? `Paused (${pct.toFixed(1)}%)` : "Paused";
    case "merging":
      return mergePct != null ? `Merging (${mergePct.toFixed(0)}%)` : "Merging chunks...";
    case "verifying":
      return "Verifying checksum...";
    case "completed":
      return "Complete";
    case "error":
      return "Error";
    case "cancelled":
      return "Cancelled";
  }
}

export function matchesSidebarFilter(
  task: DownloadTask,
  filter: SidebarFilter,
  searchQuery: string
): boolean {
  if (searchQuery.trim().length > 0) {
    const q = searchQuery.trim().toLowerCase();
    const hay = `${task.filename} ${task.url} ${task.category} ${task.custom_category ?? ""} ${task.description ?? ""}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }

  if (typeof filter === "object" && "queueId" in filter) {
    return task.queue_id === filter.queueId;
  }

  if (typeof filter === "object" && "customCategoryId" in filter) {
    return task.custom_category === filter.customCategoryId;
  }

  switch (filter) {
    case "All Downloads":
      return true;
    case "Compressed":
    case "Documents":
    case "Music":
    case "Programs":
    case "Video":
      return task.category === filter;
    case "Unfinished":
      return isUnfinishedStatus(task.status);
    case "Finished":
      return task.status === "completed";
  }
}
