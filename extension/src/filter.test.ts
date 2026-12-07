import { describe, expect, it } from "vitest";
import { DEFAULT_EXTENSION_SETTINGS } from "./types";
import { shouldInterceptDownload } from "./filter";
import { parseHlsMasterVariants } from "./hls-parser";
import { buildFallbackVideoOptions, mapProbeVariantsToOptions } from "./video-options";

describe("extension download filter", () => {
  it("skips non-http schemes like blob and data", () => {
    expect(
      shouldInterceptDownload("blob:https://example.com/123", "a.zip", 5_000_000, DEFAULT_EXTENSION_SETTINGS)
    ).toBe(false);
    expect(
      shouldInterceptDownload("data:text/plain;base64,SGVsbG8=", "a.txt", 100, DEFAULT_EXTENSION_SETTINGS)
    ).toBe(false);
  });

  it("respects excluded domains and subdomains", () => {
    const settings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      excludedDomains: ["internal.corp"],
    };
    expect(
      shouldInterceptDownload("https://dl.internal.corp/archive.zip", "archive.zip", 10_000_000, settings)
    ).toBe(false);
    expect(
      shouldInterceptDownload("https://cdn.example.org/archive.zip", "archive.zip", 10_000_000, settings)
    ).toBe(true);
  });

  it("intercepts matching extensions, ftp scheme, and files above threshold", () => {
    expect(
      shouldInterceptDownload("https://example.com/setup.exe", "setup.exe", 50_000, DEFAULT_EXTENSION_SETTINGS)
    ).toBe(true);
    expect(
      shouldInterceptDownload("ftp://ftp.example.com/pub/release.iso", "release.iso", 50_000, DEFAULT_EXTENSION_SETTINGS)
    ).toBe(true);
    expect(
      shouldInterceptDownload("https://example.com/small.json", "small.json", 4_096, DEFAULT_EXTENSION_SETTINGS)
    ).toBe(false);
  });

  it("intercepts magnet links and .torrent files cleanly", () => {
    expect(
      shouldInterceptDownload(
        "magnet:?xt=urn:btih:cab507494d02ebb1178b38f2e9d7be299c86b862&dn=ubuntu",
        undefined,
        undefined,
        DEFAULT_EXTENSION_SETTINGS
      )
    ).toBe(true);
    expect(
      shouldInterceptDownload(
        "https://releases.ubuntu.com/ubuntu.torrent",
        "ubuntu.torrent",
        24_000,
        { ...DEFAULT_EXTENSION_SETTINGS, interceptExtensions: ["zip"] }
      )
    ).toBe(true);
    expect(
      shouldInterceptDownload(
        "magnet:?xt=urn:btih:cab507494d02ebb1178b38f2e9d7be299c86b862",
        undefined,
        undefined,
        { ...DEFAULT_EXTENSION_SETTINGS, interceptMagnets: false }
      )
    ).toBe(false);
  });

  it("parses and ranks HLS master playlist #EXT-X-STREAM-INF variants", () => {
    const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480
low/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5200000,RESOLUTION=1920x1080
https://cdn.example.com/1080p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720
720p/index.m3u8`;

    const variants = parseHlsMasterVariants(master, "https://video.example.com/hls/master.m3u8");
    expect(variants.map((v) => v.height)).toEqual([1080, 720, 480]);
    expect(variants[0].url).toBe("https://cdn.example.com/1080p/index.m3u8");
    expect(variants[0].qualityLabel).toContain("1080p");
    expect(variants[2].url).toBe("https://video.example.com/hls/low/index.m3u8");
  });

  it("maps probed video and audio variants to crisp menu options with categories and extensions", () => {
    const mapped = mapProbeVariantsToOptions(
      [
        {
          url: "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]",
          bandwidth: 42_000_000,
          resolution: "1080p",
          codecs: "mp4+m4a",
          name: "1080p Full HD (MP4 + Audio) (~40.1 MB)",
          audio_url: null,
        },
        {
          url: "idm:audio:mp3",
          bandwidth: 4_200_000,
          resolution: "Audio",
          codecs: "mp3",
          name: "Audio Only (MP3) (~4.0 MB)",
          audio_url: null,
        },
      ],
      "Demo Clip.mp4"
    );

    expect(mapped).toHaveLength(2);
    expect(mapped[0]).toMatchObject({
      kind: "video",
      badge: "1080p",
      filename: "Demo Clip.mp4",
      category: "Video",
      sizeBytes: 42_000_000,
    });
    expect(mapped[1]).toMatchObject({
      kind: "audio",
      badge: "MP3",
      filename: "Demo Clip.mp3",
      mimeType: "audio/mpeg",
      category: "Music",
      sizeBytes: 4_200_000,
    });

    const fallback = buildFallbackVideoOptions("Live Stream.mp4");
    expect(fallback.some((o) => o.kind === "video" && o.badge === "1080p HD")).toBe(true);
    expect(fallback.some((o) => o.kind === "audio" && o.badge === "MP3" && o.filename === "Live Stream.mp3")).toBe(true);
  });
});
