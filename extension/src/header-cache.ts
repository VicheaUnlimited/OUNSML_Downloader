const SESSION_STORAGE_KEY = "idm_header_cache_v1";
const HEADER_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 250;

const CAPTURED_HEADER_NAMES = new Set([
  "referer",
  "user-agent",
  "authorization",
  "origin",
  "accept-language",
]);

interface CachedEntry {
  headers: Record<string, string>;
  capturedAt: number;
}

type CacheMap = Record<string, CachedEntry>;

const memoryCache = new Map<string, CachedEntry>();
let hydrated = false;

function getSessionStorage(): chrome.storage.StorageArea | undefined {
  return chrome.storage?.session;
}

async function hydrateIfNeeded(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  const session = getSessionStorage();
  if (!session) return;
  try {
    const res = await session.get(SESSION_STORAGE_KEY);
    const saved = res?.[SESSION_STORAGE_KEY] as CacheMap | undefined;
    if (saved) {
      const now = Date.now();
      for (const [url, entry] of Object.entries(saved)) {
        if (now - entry.capturedAt <= HEADER_TTL_MS) {
          memoryCache.set(url, entry);
        }
      }
    }
  } catch {
    // Ignore session storage unavailability
  }
}

async function persistSession(): Promise<void> {
  const session = getSessionStorage();
  if (!session) return;
  const obj: CacheMap = {};
  for (const [k, v] of memoryCache.entries()) {
    obj[k] = v;
  }
  try {
    await session.set({ [SESSION_STORAGE_KEY]: obj });
  } catch {
    // Ignore storage quota errors
  }
}

export function recordRequestHeaders(
  url: string,
  rawHeaders?: chrome.webRequest.HttpHeader[]
): void {
  if (!rawHeaders || (!url.startsWith("http://") && !url.startsWith("https://"))) {
    return;
  }

  const captured: Record<string, string> = {};
  for (const h of rawHeaders) {
    const lower = h.name.toLowerCase();
    if (CAPTURED_HEADER_NAMES.has(lower) && h.value) {
      captured[h.name] = h.value;
    }
  }
  if (Object.keys(captured).length === 0) return;

  if (memoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(url, { headers: captured, capturedAt: Date.now() });
  void persistSession();
}

export async function consumeCachedHeaders(
  url: string,
  finalUrl?: string
): Promise<Record<string, string>> {
  await hydrateIfNeeded();
  const now = Date.now();

  for (const candidate of [finalUrl, url]) {
    if (!candidate) continue;
    const entry = memoryCache.get(candidate);
    if (entry && now - entry.capturedAt <= HEADER_TTL_MS) {
      return { ...entry.headers };
    }
  }
  return {};
}

export async function pruneHeaderCache(): Promise<void> {
  await hydrateIfNeeded();
  const now = Date.now();
  let changed = false;
  for (const [key, entry] of memoryCache.entries()) {
    if (now - entry.capturedAt > HEADER_TTL_MS) {
      memoryCache.delete(key);
      changed = true;
    }
  }
  if (changed) {
    await persistSession();
  }
}
