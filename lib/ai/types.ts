import type { AiTaskKind } from "./config";

export type AiErrorCode =
  | "not_configured"
  | "non_free_model"
  | "input_too_large"
  | "rate_limited"
  | "providers_busy"
  | "auth_failed"
  | "timeout"
  | "invalid_json"
  | "upstream"
  | "network";

export type AiError = {
  code: AiErrorCode;
  message: string;
  status?: number;
  retryAfterSec?: number;
  attemptedModels?: string[];
};

export type AiUsageStats = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** `true` when upstream omitted `usage` and counts were estimated locally. */
  estimated: boolean;
};

export type AiRunMeta = {
  task: AiTaskKind;
  model: string;
  cached: boolean;
  cacheSource: "memory" | "rtdb" | "none";
  usage: AiUsageStats;
  latencyMs: number;
  generatedAt: string;
};

export type AiResult<T> =
  | { ok: true; data: T; meta: AiRunMeta }
  | { ok: false; error: AiError };

export function aiOk<T>(data: T, meta: AiRunMeta): AiResult<T> {
  return { ok: true, data, meta };
}

export function aiFail<T = never>(
  code: AiErrorCode,
  message: string,
  extra: Omit<AiError, "code" | "message"> = {},
): AiResult<T> {
  return { ok: false, error: { code, message, ...extra } };
}

export type AiModelHealth = {
  id: string;
  coolingDown: boolean;
  cooldownRemainingSec: number;
  lastState: "idle" | "ok" | "rate_limited" | "busy" | "invalid" | "error";
  lastUsedAt: string | null;
};

export type AiTokenLedger = {
  totalRequests: number;
  cacheHits: number;
  liveCalls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  byTask: Partial<
    Record<
      AiTaskKind,
      {
        calls: number;
        cacheHits: number;
        totalTokens: number;
      }
    >
  >;
  lastUpdatedAt: string | null;
};

export type AiStatusSummary = {
  configured: boolean;
  freeOnly: true;
  baseUrl: string;
  storageMode: "rtdb" | "memory";
  preferredModel: string;
  activeChain: string[];
  models: AiModelHealth[];
  ledger: AiTokenLedger;
  discoveredFreeModels?: string[];
};
