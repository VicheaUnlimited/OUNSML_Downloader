import type { ExtensionSettings } from "./types";

export function extractFileExtension(url: string, filename?: string): string | null {
  const candidate = filename?.trim() || url;
  const withoutQuery = candidate.split(/[?#]/)[0];
  const lastSegment = withoutQuery.split(/[/\\]/).pop() ?? "";
  const dotIdx = lastSegment.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === lastSegment.length - 1) return null;
  return lastSegment.slice(dotIdx + 1).toLowerCase();
}

export function shouldInterceptDownload(
  url: string,
  filename: string | undefined,
  fileSize: number | undefined,
  settings: ExtensionSettings
): boolean {
  if (!settings.enabled) return false;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol === "magnet:") {
    return settings.interceptMagnets !== false;
  }

  if (
    parsed.protocol !== "http:" &&
    parsed.protocol !== "https:" &&
    parsed.protocol !== "ftp:"
  ) {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  for (const domain of settings.excludedDomains) {
    const clean = domain.trim().toLowerCase();
    if (!clean) continue;
    if (host === clean || host.endsWith(`.${clean}`)) {
      return false;
    }
  }

  const ext = extractFileExtension(url, filename);
  const extMatches =
    (ext === "torrent" && settings.interceptMagnets !== false) ||
    (ext !== null &&
      settings.interceptExtensions.some((e) => e.trim().toLowerCase() === ext));

  if (fileSize != null && fileSize >= 0) {
    if (fileSize < settings.minFileSizeBytes && !extMatches) {
      return false;
    }
    return fileSize >= settings.minFileSizeBytes || extMatches;
  }

  if (extMatches) return true;
  return settings.interceptUnknownSize;
}
