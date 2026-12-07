import React, { useEffect, useState } from "react";
import { ArrowDownToLine, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AppSettings, EngineEvent } from "../types/download";
import { getTranslations } from "../i18n/translations";

export const DropTargetApp: React.FC = () => {
  const [draggingOver, setDraggingOver] = useState(false);
  const [activeCount, setActiveCount] = useState(0);
  const [lang, setLang] = useState<"en" | "km">("en");

  useEffect(() => {
    void invoke<AppSettings>("get_settings")
      .then((s) => {
        setLang(s.language === "km" ? "km" : "en");
      })
      .catch(() => {});

    let unlisten: (() => void) | undefined;
    void listen<EngineEvent>("engine-event", (ev) => {
      if (ev.payload.type === "progress_batch") {
        setActiveCount(ev.payload.snapshots.length);
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  const tr = getTranslations(lang);

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDraggingOver(false);
    const raw =
      e.dataTransfer.getData("text/uri-list") ||
      e.dataTransfer.getData("text/plain") ||
      "";
    const firstUrl = raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(
        (s) =>
          s.startsWith("http://") ||
          s.startsWith("https://") ||
          s.startsWith("ftp://") ||
          s.toLowerCase().startsWith("magnet:") ||
          (s.toLowerCase().startsWith("file://") && s.toLowerCase().endsWith(".torrent"))
      );
    if (firstUrl) {
      await invoke("submit_dropped_url", { url: firstUrl });
    }
  };

  return (
    <div
      data-tauri-drag-region
      onDragOver={(e) => {
        e.preventDefault();
        setDraggingOver(true);
      }}
      onDragLeave={() => setDraggingOver(false)}
      onDrop={(e) => void handleDrop(e)}
      className={`relative flex h-full w-full flex-col items-center justify-center rounded-xl border-2 text-white shadow-xl select-none transition ${
        draggingOver
          ? "border-emerald-300 bg-gradient-to-b from-emerald-500 to-teal-700"
          : "border-sky-300/70 bg-gradient-to-b from-sky-600 to-sky-800"
      }`}
    >
      <button
        type="button"
        onClick={() => void invoke("toggle_drop_target", { show: false })}
        title="Hide Drop Target"
        className="absolute top-1 right-1 rounded bg-white/15 p-0.5 hover:bg-white/30"
      >
        <X className="h-3 w-3" />
      </button>

      <ArrowDownToLine className="pointer-events-none h-7 w-7" />
      <span className="pointer-events-none mt-1 text-[11px] font-bold">
        {draggingOver ? tr.dropTarget.dropHint : tr.dropTarget.label}
      </span>
      {activeCount > 0 && (
        <span className="pointer-events-none mt-0.5 rounded-full bg-white/25 px-1.5 text-[10px]">
          {activeCount} active
        </span>
      )}
    </div>
  );
};
