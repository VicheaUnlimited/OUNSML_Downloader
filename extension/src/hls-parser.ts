export interface ParsedHlsVariant {
  url: string;
  qualityLabel: string;
  bandwidth: number;
  height: number;
}

/**
 * Parses `#EXT-X-STREAM-INF` entries from an HLS master playlist into ranked quality options.
 */
export function parseHlsMasterVariants(
  playlistText: string,
  masterUrl: string
): ParsedHlsVariant[] {
  if (!playlistText || !playlistText.includes("#EXT-X-STREAM-INF")) {
    return [];
  }

  const lines = playlistText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const variants: ParsedHlsVariant[] = [];
  const seenUrls = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;

    let uriLine = "";
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].startsWith("#")) {
        uriLine = lines[j];
        i = j;
        break;
      }
    }
    if (!uriLine) continue;

    let resolvedUrl: string;
    try {
      resolvedUrl = new URL(uriLine, masterUrl).toString();
    } catch {
      continue;
    }
    if (seenUrls.has(resolvedUrl)) continue;
    seenUrls.add(resolvedUrl);

    const attrs = line.slice("#EXT-X-STREAM-INF:".length);
    const bwMatch = attrs.match(/BANDWIDTH=(\d+)/i);
    const bandwidth = bwMatch ? Number(bwMatch[1]) : 0;
    const resMatch = attrs.match(/RESOLUTION=(\d+)x(\d+)/i);
    const height = resMatch ? Number(resMatch[2]) : 0;

    const qualityLabel = height > 0
      ? `${height}p`
      : bandwidth > 0
        ? `${Math.max(1, Math.round(bandwidth / 1000))} kbps`
        : "Stream";

    variants.push({
      url: resolvedUrl,
      qualityLabel:
        bandwidth >= 100_000 && height > 0
          ? `${qualityLabel} • ${(bandwidth / 1_000_000).toFixed(1)} Mbps`
          : qualityLabel,
      bandwidth,
      height,
    });
  }

  variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
  return variants;
}
