import type { HlsVariantInfo, VideoMenuOption } from "./types";

export function stripMediaExtension(name: string): string {
  return name.replace(/\.(mp4|mkv|webm|m4a|mp3|ts)$/i, "").trim() || "video";
}

export function buildVideoFilename(baseTitle: string, ext: ".mp4" | ".mp3" | ".m4a"): string {
  const clean = stripMediaExtension(baseTitle);
  return `${clean}${ext}`;
}

export function buildFallbackVideoOptions(baseTitle: string): VideoMenuOption[] {
  const mp4 = buildVideoFilename(baseTitle, ".mp4");
  const mp3 = buildVideoFilename(baseTitle, ".mp3");
  const m4a = buildVideoFilename(baseTitle, ".m4a");
  return [
    {
      videoFormat: "bestvideo[height=2160][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=2160]+bestaudio/bestvideo[height<=2160]+bestaudio/best[height<=2160]",
      kind: "video",
      badge: "2160p 4K",
      label: "2160p 4K Ultra HD (MP4)",
      filename: mp4,
      mimeType: "video/mp4",
      category: "Video",
    },
    {
      videoFormat: "bestvideo[height=1440][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=1440]+bestaudio/bestvideo[height<=1440]+bestaudio/best[height<=1440]",
      kind: "video",
      badge: "1440p 2K",
      label: "1440p 2K QHD (MP4)",
      filename: mp4,
      mimeType: "video/mp4",
      category: "Video",
    },
    {
      videoFormat: "bestvideo[height=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=1080]+bestaudio/bestvideo[height<=1080]+bestaudio/best[height<=1080]",
      kind: "video",
      badge: "1080p HD",
      label: "1080p Full HD (MP4)",
      filename: mp4,
      mimeType: "video/mp4",
      category: "Video",
    },
    {
      videoFormat: "bestvideo[height=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=720]+bestaudio/bestvideo[height<=720]+bestaudio/best[height<=720]",
      kind: "video",
      badge: "720p HD",
      label: "720p HD (MP4)",
      filename: mp4,
      mimeType: "video/mp4",
      category: "Video",
    },
    {
      videoFormat: "bestvideo[height=480][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=480]+bestaudio/bestvideo[height<=480]+bestaudio/best[height<=480]",
      kind: "video",
      badge: "480p SD",
      label: "480p SD (MP4)",
      filename: mp4,
      mimeType: "video/mp4",
      category: "Video",
    },
    {
      videoFormat: "bestvideo[height=360][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=360]+bestaudio/bestvideo[height<=360]+bestaudio/best[height<=360]",
      kind: "video",
      badge: "360p SD",
      label: "360p SD (MP4)",
      filename: mp4,
      mimeType: "video/mp4",
      category: "Video",
    },
    {
      videoFormat: "idm:audio:mp3",
      kind: "audio",
      badge: "MP3",
      label: "Audio Only (MP3)",
      filename: mp3,
      mimeType: "audio/mpeg",
      category: "Music",
    },
    {
      videoFormat: "bestaudio[ext=m4a]/bestaudio",
      kind: "audio",
      badge: "M4A",
      label: "Audio Only (M4A)",
      filename: m4a,
      mimeType: "audio/mp4",
      category: "Music",
    },
  ];
}

export function mapProbeVariantsToOptions(
  variants: HlsVariantInfo[],
  baseTitle: string
): VideoMenuOption[] {
  if (!variants || variants.length === 0) {
    return buildFallbackVideoOptions(baseTitle);
  }
  const cleanTitle = stripMediaExtension(baseTitle);
  return variants.map((v) => {
    const isAudio = v.resolution === "Audio";
    const isMp3 = isAudio && (v.codecs === "mp3" || v.url === "idm:audio:mp3");
    const ext: ".mp4" | ".mp3" | ".m4a" = isAudio ? (isMp3 ? ".mp3" : ".m4a") : ".mp4";
    const cleanName = v.name.replace(/\s*\(~[^)]+\)\s*$/, "").trim();
    const badge = isAudio
      ? isMp3
        ? "MP3"
        : "M4A"
      : v.resolution && v.resolution !== "360p/720p"
        ? v.resolution
        : "MP4";
    return {
      videoFormat: v.url,
      kind: isAudio ? "audio" : "video",
      badge,
      label: cleanName,
      filename: buildVideoFilename(cleanTitle, ext),
      mimeType: isAudio ? (isMp3 ? "audio/mpeg" : "audio/mp4") : "video/mp4",
      category: isAudio ? "Music" : "Video",
      sizeBytes: v.bandwidth > 10_000 ? v.bandwidth : undefined,
    };
  });
}
