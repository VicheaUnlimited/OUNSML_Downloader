import type { NativeDownloadRequest, NativeDownloadResponse } from "./types";

export const NATIVE_HOST_NAME = "com.idmclone.native_host";

interface BrowserRuntimeLike {
  sendNativeMessage: (
    application: string,
    message: object
  ) => Promise<NativeDownloadResponse>;
}

function getRuntime(): BrowserRuntimeLike | null {
  const globalAny = globalThis as unknown as {
    browser?: { runtime?: BrowserRuntimeLike };
    chrome?: { runtime?: BrowserRuntimeLike };
  };
  return globalAny.browser?.runtime ?? globalAny.chrome?.runtime ?? null;
}

export async function sendDownloadToDesktop(
  payload: NativeDownloadRequest
): Promise<NativeDownloadResponse> {
  const runtime = getRuntime();
  if (!runtime?.sendNativeMessage) {
    throw new Error("Native Messaging API is unavailable in this browser context");
  }

  return new Promise<NativeDownloadResponse>((resolve, reject) => {
    try {
      const maybePromise = runtime.sendNativeMessage(NATIVE_HOST_NAME, payload);
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise
          .then((resp) => {
            if (!resp) {
              reject(new Error("Empty response from Native Messaging host"));
            } else {
              resolve(resp);
            }
          })
          .catch((err) => reject(err));
      } else {
        // Fallback for older callback-style Chrome runtimes
        (
          chrome.runtime.sendNativeMessage as unknown as (
            app: string,
            msg: object,
            cb: (resp: NativeDownloadResponse) => void
          ) => void
        )(NATIVE_HOST_NAME, payload, (resp) => {
          const lastErr = chrome.runtime.lastError;
          if (lastErr) {
            reject(new Error(lastErr.message));
          } else if (!resp) {
            reject(new Error("Empty response from Native Messaging host"));
          } else {
            resolve(resp);
          }
        });
      }
    } catch (err) {
      reject(err);
    }
  });
}
