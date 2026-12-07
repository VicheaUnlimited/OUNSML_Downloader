const MAX_BATCH_URLS = 500;

/**
 * Expands IDM-style wildcard patterns such as:
 * - https://example.com/part_[01..12].zip
 * - https://example.com/vol_[a..f].bin
 * - https://example.com/file_[0..20:2].tar.gz
 */
export function expandBatchWildcardUrl(pattern: string): string[] {
  const trimmed = pattern.trim();
  if (!trimmed) return [];

  const match = trimmed.match(/\[([0-9]+|[a-zA-Z])\.\.([0-9]+|[a-zA-Z])(?::([0-9]+))?\]/);
  if (!match || match.index == null) {
    return /^(https?|ftp):\/\//i.test(trimmed) ? [trimmed] : [];
  }

  const [fullToken, startRaw, endRaw, stepRaw] = match;
  const prefix = trimmed.slice(0, match.index);
  const suffix = trimmed.slice(match.index + fullToken.length);
  const step = Math.max(1, Number(stepRaw) || 1);

  const values: string[] = [];

  if (/^\d+$/.test(startRaw) && /^\d+$/.test(endRaw)) {
    const start = Number(startRaw);
    const end = Number(endRaw);
    const padLen =
      startRaw.length > 1 && startRaw.startsWith("0")
        ? Math.max(startRaw.length, endRaw.length)
        : 0;
    const forward = start <= end;
    for (
      let n = start;
      (forward ? n <= end : n >= end) && values.length < MAX_BATCH_URLS;
      n += forward ? step : -step
    ) {
      const formatted = padLen > 0 ? String(n).padStart(padLen, "0") : String(n);
      values.push(`${prefix}${formatted}${suffix}`);
    }
  } else if (/^[a-zA-Z]$/.test(startRaw) && /^[a-zA-Z]$/.test(endRaw)) {
    const startCode = startRaw.charCodeAt(0);
    const endCode = endRaw.charCodeAt(0);
    const forward = startCode <= endCode;
    for (
      let code = startCode;
      (forward ? code <= endCode : code >= endCode) && values.length < MAX_BATCH_URLS;
      code += forward ? step : -step
    ) {
      values.push(`${prefix}${String.fromCharCode(code)}${suffix}`);
    }
  } else {
    return [];
  }

  return values;
}

const CLIPBOARD_EXT_RE =
  /\.(zip|rar|7z|tar|gz|xz|iso|exe|msi|dmg|deb|rpm|apk|mp4|mkv|avi|mov|webm|mp3|flac|wav|pdf|torrent|docx?|xlsx?|pptx?)($|[?#])/i;

export function extractClipboardDownloadUrl(text: string): string | null {
  const candidate = text.trim();
  if (/^magnet:\?xt=urn:/i.test(candidate)) {
    return candidate.split(/\s+/)[0];
  }
  if (!/^(https?|ftp):\/\/\S+$/i.test(candidate)) return null;
  try {
    const u = new URL(candidate);
    if (!CLIPBOARD_EXT_RE.test(u.pathname + u.search)) return null;
    return u.toString();
  } catch {
    return null;
  }
}
