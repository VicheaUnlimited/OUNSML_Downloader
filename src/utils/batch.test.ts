import { describe, expect, it } from "vitest";
import { expandBatchWildcardUrl, extractClipboardDownloadUrl } from "./batch";

describe("batch wildcard and clipboard helpers", () => {
  it("expands zero-padded numeric ranges and steps", () => {
    expect(expandBatchWildcardUrl("https://ex.com/part_[01..03].zip")).toEqual([
      "https://ex.com/part_01.zip",
      "https://ex.com/part_02.zip",
      "https://ex.com/part_03.zip",
    ]);
    expect(expandBatchWildcardUrl("https://ex.com/f_[0..4:2].bin")).toEqual([
      "https://ex.com/f_0.bin",
      "https://ex.com/f_2.bin",
      "https://ex.com/f_4.bin",
    ]);
  });

  it("expands alphabetical ranges", () => {
    expect(expandBatchWildcardUrl("https://ex.com/vol_[a..c].rar")).toEqual([
      "https://ex.com/vol_a.rar",
      "https://ex.com/vol_b.rar",
      "https://ex.com/vol_c.rar",
    ]);
  });

  it("extracts downloadable URLs from clipboard safely", () => {
    expect(extractClipboardDownloadUrl("https://cdn.example.com/setup.exe?v=2")).toBe(
      "https://cdn.example.com/setup.exe?v=2"
    );
    expect(extractClipboardDownloadUrl("ftp://ftp.example.com/pub/archive.iso")).toBe(
      "ftp://ftp.example.com/pub/archive.iso"
    );
    expect(
      extractClipboardDownloadUrl("magnet:?xt=urn:btih:cab507494d02ebb1178b38f2e9d7be299c86b862&dn=ubuntu")
    ).toBe("magnet:?xt=urn:btih:cab507494d02ebb1178b38f2e9d7be299c86b862&dn=ubuntu");
    expect(extractClipboardDownloadUrl("https://example.com/ubuntu.torrent")).toBe(
      "https://example.com/ubuntu.torrent"
    );
    expect(extractClipboardDownloadUrl("https://example.com/about")).toBeNull();
    expect(extractClipboardDownloadUrl("not a url")).toBeNull();
  });
});
