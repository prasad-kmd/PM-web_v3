import "server-only";
import { createHash } from "node:crypto";
import {
  isFirebaseConfigured,
  rtdbDelete,
  rtdbGet,
  rtdbPut,
} from "@/lib/firebase/rtdb";
import type { AiTaskKind } from "./config";
import type { AiTokenLedger, AiUsageStats } from "./types";

const MEMORY_CACHE_LIMIT = 160;
const CACHE_SCHEMA_VERSION = 1;

type StoredCacheEnvelope<T = unknown> = {
  v: number;
  task: AiTaskKind;
  model: string;
  createdAtMs: number;
  expiresAtMs: number;
  generatedAt: string;
  usage: AiUsageStats;
  data: T;
};

const memoryCache = new Map<string, StoredCacheEnvelope>();

const memoryLedger: AiTokenLedger = {
  totalRequests: 0,
  cacheHits: 0,
  liveCalls: 0,
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  byTask: {},
  lastUpdatedAt: null,
};

let ledgerHydratedFromRtdb = false;

export function getAiCacheStorageMode(): "rtdb" | "memory" {
  return isFirebaseConfigured() ? "rtdb" : "memory";
}

export function buildAiCacheKey(
  task: AiTaskKind,
  payload: unknown,
): { hash: string; fullKey: string; rtdbPath: string } {
  const serialized = JSON.stringify({ v: CACHE_SCHEMA_VERSION, task, payload });
  const hash = createHash("sha256")
    .update(serialized, "utf8")
    .digest("hex")
    .slice(0, 28);
  return {
    hash,
    fullKey: `${task}:${hash}`,
    rtdbPath: `ai_cache/${task}/${hash}`,
  };
}

function setMemoryCacheEntry(
  fullKey: string,
  envelope: StoredCacheEnvelope,
): void {
  if (memoryCache.has(fullKey)) {
    memoryCache.delete(fullKey);
  } else if (memoryCache.size >= MEMORY_CACHE_LIMIT) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(fullKey, envelope);
}

export async function readAiCache<T>(
  task: AiTaskKind,
  payload: unknown,
): Promise<{
  data: T;
  model: string;
  generatedAt: string;
  usage: AiUsageStats;
  source: "memory" | "rtdb";
} | null> {
  const { fullKey, rtdbPath } = buildAiCacheKey(task, payload);
  const now = Date.now();

  const memHit = memoryCache.get(fullKey);
  if (memHit) {
    if (memHit.expiresAtMs > now && memHit.v === CACHE_SCHEMA_VERSION) {
      // Refresh LRU position
      memoryCache.delete(fullKey);
      memoryCache.set(fullKey, memHit);
      return {
        data: memHit.data as T,
        model: memHit.model,
        generatedAt: memHit.generatedAt,
        usage: memHit.usage,
        source: "memory",
      };
    }
    memoryCache.delete(fullKey);
  }

  if (!isFirebaseConfigured()) return null;

  const remote = await rtdbGet<StoredCacheEnvelope<T>>(rtdbPath, {
    revalidate: false,
    timeoutMs: 1_400,
  });
  if (
    !remote ||
    typeof remote !== "object" ||
    remote.v !== CACHE_SCHEMA_VERSION ||
    typeof remote.expiresAtMs !== "number" ||
    remote.expiresAtMs <= now ||
    remote.data === undefined
  ) {
    return null;
  }

  setMemoryCacheEntry(fullKey, remote);
  return {
    data: remote.data,
    model: remote.model || "cached:free",
    generatedAt: remote.generatedAt || new Date(remote.createdAtMs).toISOString(),
    usage: remote.usage ?? {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimated: true,
    },
    source: "rtdb",
  };
}

export async function writeAiCache<T>(options: {
  task: AiTaskKind;
  payload: unknown;
  data: T;
  model: string;
  usage: AiUsageStats;
  ttlSeconds: number;
  generatedAt: string;
}): Promise<void> {
  const { fullKey, rtdbPath } = buildAiCacheKey(options.task, options.payload);
  const now = Date.now();
  const envelope: StoredCacheEnvelope<T> = {
    v: CACHE_SCHEMA_VERSION,
    task: options.task,
    model: options.model,
    createdAtMs: now,
    expiresAtMs: now + Math.max(60, options.ttlSeconds) * 1000,
    generatedAt: options.generatedAt,
    usage: options.usage,
    data: options.data,
  };

  setMemoryCacheEntry(fullKey, envelope);

  if (isFirebaseConfigured()) {
    void rtdbPut(rtdbPath, envelope).catch(() => null);
  }
}

export async function purgeAiCache(task?: AiTaskKind): Promise<{
  clearedMemory: number;
  clearedRtdb: boolean;
}> {
  let clearedMemory = 0;
  if (!task) {
    clearedMemory = memoryCache.size;
    memoryCache.clear();
  } else {
    const prefix = `${task}:`;
    for (const key of [...memoryCache.keys()]) {
      if (key.startsWith(prefix)) {
        memoryCache.delete(key);
        clearedMemory += 1;
      }
    }
  }

  let clearedRtdb = false;
  if (isFirebaseConfigured()) {
    clearedRtdb = await rtdbDelete(task ? `ai_cache/${task}` : "ai_cache");
  }

  return { clearedMemory, clearedRtdb };
}

async function ensureLedgerHydrated(): Promise<void> {
  if (ledgerHydratedFromRtdb || !isFirebaseConfigured()) return;
  ledgerHydratedFromRtdb = true;
  const saved = await rtdbGet<AiTokenLedger>("ai_ledger/summary", {
    revalidate: false,
    timeoutMs: 3_000,
  });
  if (!saved || typeof saved !== "object") return;

  memoryLedger.totalRequests += saved.totalRequests ?? 0;
  memoryLedger.cacheHits += saved.cacheHits ?? 0;
  memoryLedger.liveCalls += saved.liveCalls ?? 0;
  memoryLedger.promptTokens += saved.promptTokens ?? 0;
  memoryLedger.completionTokens += saved.completionTokens ?? 0;
  memoryLedger.totalTokens += saved.totalTokens ?? 0;
  if (saved.byTask && typeof saved.byTask === "object") {
    for (const [k, stats] of Object.entries(saved.byTask)) {
      if (!stats) continue;
      const key = k as AiTaskKind;
      const cur = memoryLedger.byTask[key] ?? {
        calls: 0,
        cacheHits: 0,
        totalTokens: 0,
      };
      memoryLedger.byTask[key] = {
        calls: cur.calls + (stats.calls ?? 0),
        cacheHits: cur.cacheHits + (stats.cacheHits ?? 0),
        totalTokens: cur.totalTokens + (stats.totalTokens ?? 0),
      };
    }
  }
  if (!memoryLedger.lastUpdatedAt && saved.lastUpdatedAt) {
    memoryLedger.lastUpdatedAt = saved.lastUpdatedAt;
  }
}

export async function recordAiLedgerEvent(options: {
  task: AiTaskKind;
  cached: boolean;
  usage: AiUsageStats;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  memoryLedger.totalRequests += 1;
  if (options.cached) {
    memoryLedger.cacheHits += 1;
  } else {
    memoryLedger.liveCalls += 1;
    memoryLedger.promptTokens += options.usage.promptTokens;
    memoryLedger.completionTokens += options.usage.completionTokens;
    memoryLedger.totalTokens += options.usage.totalTokens;
  }
  const taskEntry = memoryLedger.byTask[options.task] ?? {
    calls: 0,
    cacheHits: 0,
    totalTokens: 0,
  };
  taskEntry.calls += 1;
  if (options.cached) {
    taskEntry.cacheHits += 1;
  } else {
    taskEntry.totalTokens += options.usage.totalTokens;
  }
  memoryLedger.byTask[options.task] = taskEntry;
  memoryLedger.lastUpdatedAt = nowIso;

  if (isFirebaseConfigured()) {
    void ensureLedgerHydrated()
      .then(() => rtdbPut("ai_ledger/summary", memoryLedger))
      .catch(() => null);
  }
}

export async function getAiTokenLedger(): Promise<AiTokenLedger> {
  await ensureLedgerHydrated();
  return {
    ...memoryLedger,
    byTask: { ...memoryLedger.byTask },
  };
}
