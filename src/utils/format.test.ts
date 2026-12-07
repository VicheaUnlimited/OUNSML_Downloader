import { describe, expect, it } from "vitest";
import type { DownloadTask } from "../types/download";
import { formatBytes, formatEta, formatSpeed, matchesSidebarFilter } from "./format";

function makeTask(overrides: Partial<DownloadTask> = {}): DownloadTask {
  return {
    id: "1",
    url: "https://example.com/archive.zip",
    filename: "archive.zip",
    dest_dir: "/downloads",
    temp_dir: "/temp",
    category: "Compressed",
    downloaded_bytes: 0,
    supports_ranges: true,
    incognito: false,
    status: "downloading",
    max_connections: 8,
    retry_count: 0,
    queue_id: "default",
    created_at: 1700000000,
    last_try_at: 1700000000,
    ...overrides,
  };
}

describe("format utilities", () => {
  it("formats byte sizes cleanly", () => {
    expect(formatBytes(null)).toBe("Unknown");
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1024)).toBe("1.00 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.00 MB");
  });

  it("formats speed and ETA", () => {
    expect(formatSpeed(0)).toBe("--");
    expect(formatSpeed(2 * 1024 * 1024)).toBe("2.00 MB/s");
    expect(formatEta(65)).toBe("1m 05s");
    expect(formatEta(3661)).toBe("1h 01m");
  });

  it("filters sidebar categories and search query", () => {
    const zip = makeTask({ category: "Compressed", status: "downloading" });
    const done = makeTask({ id: "2", filename: "song.mp3", category: "Music", status: "completed" });

    expect(matchesSidebarFilter(zip, "All Downloads", "")).toBe(true);
    expect(matchesSidebarFilter(zip, "Compressed", "")).toBe(true);
    expect(matchesSidebarFilter(zip, "Unfinished", "")).toBe(true);
    expect(matchesSidebarFilter(zip, "Finished", "")).toBe(false);
    expect(matchesSidebarFilter(done, "Finished", "")).toBe(true);
    expect(matchesSidebarFilter(done, "Music", "song")).toBe(true);
    expect(matchesSidebarFilter(done, "Music", "video")).toBe(false);

    const customFont = makeTask({
      id: "3",
      filename: "inter.woff2",
      custom_category: "fonts",
      description: "Google Fonts variable",
    });
    expect(matchesSidebarFilter(customFont, { customCategoryId: "fonts" }, "")).toBe(true);
    expect(matchesSidebarFilter(done, { customCategoryId: "fonts" }, "")).toBe(false);
    expect(matchesSidebarFilter(customFont, "All Downloads", "variable")).toBe(true);
  });
});
