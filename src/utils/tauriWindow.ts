import { getCurrentWindow } from "@tauri-apps/api/window";
import { LogicalSize } from "@tauri-apps/api/dpi";

export async function closeCurrentTauriWindow(): Promise<void> {
  try {
    await getCurrentWindow().close();
  } catch {
    // Ignore outside Tauri or if window already closing
  }
}

export async function setCurrentTauriWindowTitle(title: string): Promise<void> {
  try {
    await getCurrentWindow().setTitle(title);
  } catch {
    // Ignore if unsupported
  }
}

export async function setCurrentTauriWindowSize(
  width: number,
  height: number
): Promise<void> {
  try {
    await getCurrentWindow().setSize(new LogicalSize(width, height));
  } catch {
    // Ignore outside Tauri or if unsupported
  }
}
