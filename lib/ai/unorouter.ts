import "server-only";
import type { z } from "zod";
import { cleanEnvValue } from "@/lib/telegram";
import {
  getAiCacheStorageMode,
  getAiTokenLedger,
  readAiCache,
  recordAiLedgerEvent,
  writeAiCache,
} from "./cache";
import {
  AI_TASK_BUDGETS,
  isFreeModelId,
  UNOROUTER_BUSY_COOLDOWN_MS,
  UNOROUTER_DEFAULT_BASE_URL,
  UNOROUTER_DEFAULT_COOLDOWN_MS,
  UNOROUTER_DEFAULT_DEADLINE_MS,
  UNOROUTER_DEFAULT_FREE_MODELS,
  UNOROUTER_FREE_INPUT_CAP_TOKENS,
  UNOROUTER_INVALID_MODEL_COOLDOWN_MS,
  UNOROUTER_MAX_ATTEMPTS,
  UNOROUTER_MODELS_TIMEOUT_MS,
  UNOROUTER_PER_MODEL_TIMEOUT_MS,
  UNOROUTER_SLOW_FREE_MODELS,
  type AiTaskKind,
} from "./config";
import { estimateTokens, parseStructuredAiOutput } from "./token-budget";
import {
  aiFail,
  aiOk,
  type AiModelHealth,
  type AiResult,
  type AiStatusSummary,
  type AiUsageStats,
} from "./types";

type ModelRuntimeState = {
  cooldownUntilMs: number;
  lastState: AiModelHealth["lastState"];
  lastUsedAt: string | null;
};

const modelStates = new Map<string, ModelRuntimeState>();
let sessionPreferredModel: string | null = null;

/** Cached `/v1/models` `:free` list so admin panels don't hit UnoRouter repeatedly. */
let discoveredModelsCache: { ids: string[]; expiresAtMs: number } | null = null;

/**
 * Single-concurrency FIFO queue for live UnoRouter completions.
 * UnoRouter enforces a parallel-request concurrency limit on free accounts;
 * serializing live admin calls prevents spurious 429s while cache hits bypass
 * this queue completely.
 */
let liveQueue: Promise<void> = Promise.resolve();

function withSingleFlight<T>(fn: () => Promise<T>): Promise<T> {
  const prev = liveQueue;
  let release!: () => void;
  liveQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  return prev.then(fn).finally(() => release());
}

function getApiKey(): string | null {
  const key = cleanEnvValue(
    process.env.UNOROUTER_API_KEY || process.env.UNOROUTER_KEY,
  );
  return key || null;
}

export function getUnoRouterBaseUrl(): string {
  const raw = cleanEnvValue(process.env.UNOROUTER_BASE_URL);
  return (raw || UNOROUTER_DEFAULT_BASE_URL).replace(/\/+$/, "");
}

export function isUnoRouterConfigured(): boolean {
  return getApiKey() !== null;
}

/**
 * Some reasoning/diffusion model providers on UnoRouter reject custom
 * `temperature` values (requiring default `1` or omitted).
 */
function supportsCustomTemperature(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  if (
    lower.startsWith("gpt-6") ||
    lower.startsWith("claude-") ||
    lower.startsWith("mercury-") ||
    lower.startsWith("mindshub-") ||
    lower.startsWith("o1") ||
    lower.startsWith("o3") ||
    lower.startsWith("o4")
  ) {
    return false;
  }
  return true;
}

/**
 * Resolves the active `:free` model chain.
 * - Any non-`:free` identifier in env overrides is discarded so paid models
 *   can never enter rotation.
 * - Known >12s–45s shared-queue slugs from legacy `.env` configs are moved
 *   behind fast sub-7s `:free` defaults unless explicitly chosen in Settings.
 */
export function getConfiguredFreeModelChain(): string[] {
  const fastTier: string[] = [];
  const slowTier: string[] = [];
  const seen = new Set<string>();

  const pushExplicit = (candidate: string | null | undefined) => {
    if (!candidate) return;
    const trimmed = candidate.trim();
    if (!isFreeModelId(trimmed) || seen.has(trimmed)) return;
    seen.add(trimmed);
    fastTier.push(trimmed);
  };

  const pushEnvOrBuiltin = (candidate: string | null | undefined) => {
    if (!candidate) return;
    const trimmed = candidate.trim();
    if (!isFreeModelId(trimmed) || seen.has(trimmed)) return;
    seen.add(trimmed);
    if (UNOROUTER_SLOW_FREE_MODELS.has(trimmed.toLowerCase())) {
      slowTier.push(trimmed);
    } else {
      fastTier.push(trimmed);
    }
  };

  // Explicit runtime picker override always wins first position.
  pushExplicit(sessionPreferredModel);

  pushEnvOrBuiltin(cleanEnvValue(process.env.UNOROUTER_DEFAULT_MODEL));

  const envFallbacks = cleanEnvValue(process.env.UNOROUTER_FALLBACK_MODELS);
  if (envFallbacks) {
    for (const part of envFallbacks.split(",")) {
      pushEnvOrBuiltin(part);
    }
  }

  for (const builtin of UNOROUTER_DEFAULT_FREE_MODELS) {
    pushEnvOrBuiltin(builtin);
  }

  return [...fastTier, ...slowTier];
}

export function setSessionPreferredFreeModel(modelId: string | null): boolean {
  if (modelId === null || modelId.trim() === "") {
    sessionPreferredModel = null;
    return true;
  }
  if (!isFreeModelId(modelId)) return false;
  sessionPreferredModel = modelId.trim();
  return true;
}

function getModelState(modelId: string): ModelRuntimeState {
  let state = modelStates.get(modelId);
  if (!state) {
    state = { cooldownUntilMs: 0, lastState: "idle", lastUsedAt: null };
    modelStates.set(modelId, state);
  }
  return state;
}

function markModelCooldown(
  modelId: string,
  durationMs: number,
  lastState: AiModelHealth["lastState"],
): void {
  const state = getModelState(modelId);
  state.cooldownUntilMs = Math.max(
    state.cooldownUntilMs,
    Date.now() + Math.max(1_000, durationMs),
  );
  state.lastState = lastState;
  state.lastUsedAt = new Date().toISOString();
}

function markModelHealthy(modelId: string): void {
  const state = getModelState(modelId);
  state.cooldownUntilMs = 0;
  state.lastState = "ok";
  state.lastUsedAt = new Date().toISOString();
}

function parseRetryAfterMs(headers: Headers): number {
  const retryAfter = headers.get("retry-after");
  if (retryAfter) {
    const secs = Number.parseFloat(retryAfter);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(Math.ceil(secs * 1000) + 1_000, 5 * 60_000);
    }
  }
  const reset = headers.get("x-ratelimit-reset");
  if (reset) {
    const epochSec = Number.parseInt(reset, 10);
    if (Number.isFinite(epochSec) && epochSec > 1_700_000_000) {
      const deltaMs = epochSec * 1000 - Date.now();
      if (deltaMs > 0) return Math.min(deltaMs + 1_000, 5 * 60_000);
    }
  }
  return UNOROUTER_DEFAULT_COOLDOWN_MS;
}

type UnoRouterChatPayload = {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }> | null;
      reasoning_content?: string | null;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: {
    message?: string;
    type?: string;
    code?: string;
  };
};

function extractAssistantText(payload: UnoRouterChatPayload): string {
  const msg = payload.choices?.[0]?.message;
  const content = msg?.content;
  if (typeof content === "string" && content.trim().length > 0) {
    return content;
  }
  if (Array.isArray(content)) {
    const joined = content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("")
      .trim();
    if (joined.length > 0) return joined;
  }
  if (typeof msg?.reasoning_content === "string" && msg.reasoning_content.includes("{")) {
    return msg.reasoning_content;
  }
  return "";
}

/**
 * Executes a structured JSON completion on UnoRouter using strictly `:free`
 * models, bounded per-model & total wall-clock deadlines, automatic failover
 * on 429/503/403, and two-tier caching.
 */
export async function runUnoRouterJson<T>(options: {
  task: AiTaskKind;
  cachePayload: unknown;
  systemPrompt: string;
  userPrompt: string;
  schema: z.ZodType<T>;
  bypassCache?: boolean;
  preferredModel?: string;
  deadlineMs?: number;
}): Promise<AiResult<T>> {
  const startMs = Date.now();
  const hardDeadlineAtMs =
    startMs + Math.max(4_000, options.deadlineMs ?? UNOROUTER_DEFAULT_DEADLINE_MS);
  const budget = AI_TASK_BUDGETS[options.task];

  // 1. Check cache first (0 tokens, <1.4s bounded RTDB read).
  if (!options.bypassCache) {
    const cached = await readAiCache<T>(options.task, options.cachePayload);
    if (cached) {
      const zeroLiveUsage: AiUsageStats = {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimated: false,
      };
      void recordAiLedgerEvent({
        task: options.task,
        cached: true,
        usage: zeroLiveUsage,
      });
      return aiOk(cached.data, {
        task: options.task,
        model: cached.model,
        cached: true,
        cacheSource: cached.source,
        usage: cached.usage,
        latencyMs: Math.max(1, Date.now() - startMs),
        generatedAt: cached.generatedAt,
      });
    }
  }

  const apiKey = getApiKey();
  if (!apiKey) {
    return aiFail(
      "not_configured",
      "UnoRouter AI is not configured yet. Add UNOROUTER_API_KEY to .env.local.",
    );
  }

  if (options.preferredModel && !isFreeModelId(options.preferredModel)) {
    return aiFail(
      "non_free_model",
      `Refused "${options.preferredModel}": only UnoRouter models ending in ":free" are permitted.`,
    );
  }

  // 2. Pre-flight input token budget check.
  const estimatedInput =
    estimateTokens(options.systemPrompt) +
    estimateTokens(options.userPrompt) +
    12;
  const ceiling = Math.min(
    budget.maxInputTokens,
    UNOROUTER_FREE_INPUT_CAP_TOKENS,
  );
  if (estimatedInput > ceiling) {
    return aiFail(
      "input_too_large",
      `Prompt (${estimatedInput} est. tokens) exceeds the ${ceiling}-token budget for ${budget.label}.`,
    );
  }

  // 3. Build candidate `:free` chain ordered by readiness & speed.
  const baseChain = getConfiguredFreeModelChain();
  const candidates = options.preferredModel
    ? [
        options.preferredModel.trim(),
        ...baseChain.filter((m) => m !== options.preferredModel?.trim()),
      ]
    : baseChain;

  if (candidates.length === 0) {
    return aiFail(
      "non_free_model",
      "No valid :free models are configured for UnoRouter.",
    );
  }

  return withSingleFlight(async () => {
    const now = Date.now();
    if (hardDeadlineAtMs - now < 1_800) {
      return aiFail(
        "upstream",
        "AI request waited too long in queue; showing fast fallback.",
      );
    }

    const readyModels = candidates.filter(
      (id) => getModelState(id).cooldownUntilMs <= now,
    );

    let ordered = readyModels;
    if (ordered.length === 0) {
      const sortedBySoonest = [...candidates].sort(
        (a, b) =>
          getModelState(a).cooldownUntilMs - getModelState(b).cooldownUntilMs,
      );
      const soonest = sortedBySoonest[0];
      const waitMs = getModelState(soonest).cooldownUntilMs - Date.now();
      const maxWait = Math.min(3_500, hardDeadlineAtMs - Date.now() - 2_500);
      if (waitMs > 0 && waitMs <= maxWait) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        ordered = [soonest];
      } else {
        const retryAfterSec = Math.max(1, Math.ceil(waitMs / 1000));
        return aiFail(
          "rate_limited",
          `All configured free models are cooling down (~1 req/min per model). Try again in ${retryAfterSec}s.`,
          { status: 429, retryAfterSec, attemptedModels: candidates },
        );
      }
    }

    const modelsToTry = ordered.slice(0, UNOROUTER_MAX_ATTEMPTS);
    const attempted: string[] = [];
    let lastErrorMessage = "UnoRouter free models could not complete the request.";
    let lastStatus: number | undefined;
    let sawRateLimit = false;
    let sawBusy = false;
    let minRetrySec: number | undefined;

    for (const modelId of modelsToTry) {
      if (!isFreeModelId(modelId)) continue;

      const remainingMs = hardDeadlineAtMs - Date.now();
      if (remainingMs < 1_800) {
        lastErrorMessage =
          "Free AI response exceeded time budget; showing instant catalogue results.";
        break;
      }

      const attemptTimeoutMs = Math.min(
        UNOROUTER_PER_MODEL_TIMEOUT_MS,
        remainingMs - 250,
      );
      attempted.push(modelId);

      const requestBody: Record<string, unknown> = {
        model: modelId,
        messages: [
          { role: "system", content: options.systemPrompt },
          { role: "user", content: options.userPrompt },
        ],
        max_tokens: budget.maxOutputTokens,
        stream: false,
      };
      if (supportsCustomTemperature(modelId)) {
        requestBody.temperature = budget.temperature;
      }

      let response: Response;
      try {
        response = await fetch(`${getUnoRouterBaseUrl()}/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(requestBody),
          signal: AbortSignal.timeout(attemptTimeoutMs),
          cache: "no-store",
        });
      } catch (error) {
        const isTimeout =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        markModelCooldown(modelId, 45_000, "busy");
        lastErrorMessage = isTimeout
          ? `Model ${modelId} took longer than ${Math.round(attemptTimeoutMs / 1000)}s.`
          : "Could not reach UnoRouter.";
        continue;
      }

      lastStatus = response.status;
      const payload = (await response.json().catch(() => null)) as
        | UnoRouterChatPayload
        | null;

      // Hard auth / key errors: stop immediately — rotating models won't fix a bad key.
      if (response.status === 401) {
        return aiFail(
          "auth_failed",
          "UnoRouter rejected UNOROUTER_API_KEY (401). Verify the key on your UnoRouter Tokens page.",
          { status: 401, attemptedModels: attempted },
        );
      }

      // 403 on `:free` usually means provider privacy consent wasn't enabled on unorouter.com/en/consents.
      if (response.status === 402 || response.status === 403) {
        markModelCooldown(
          modelId,
          UNOROUTER_INVALID_MODEL_COOLDOWN_MS,
          "invalid",
        );
        lastErrorMessage =
          payload?.error?.message ||
          `Model ${modelId} requires provider consent on UnoRouter (${response.status}).`;
        continue;
      }

      if (response.status === 413) {
        return aiFail(
          "input_too_large",
          payload?.error?.message ||
            "Prompt exceeded UnoRouter's free-route request size cap (413).",
          { status: 413, attemptedModels: attempted },
        );
      }

      if (response.status === 429) {
        sawRateLimit = true;
        const cooldownMs = parseRetryAfterMs(response.headers);
        markModelCooldown(modelId, cooldownMs, "rate_limited");
        const sec = Math.max(1, Math.ceil(cooldownMs / 1000));
        minRetrySec = minRetrySec === undefined ? sec : Math.min(minRetrySec, sec);
        lastErrorMessage =
          payload?.error?.message || `${modelId} hit its 1 req/min free cap.`;
        continue;
      }

      if (response.status === 503 || response.status >= 500) {
        const errCode = payload?.error?.code ?? "";
        if (errCode === "model_not_found") {
          markModelCooldown(
            modelId,
            UNOROUTER_INVALID_MODEL_COOLDOWN_MS,
            "invalid",
          );
        } else {
          sawBusy = true;
          markModelCooldown(modelId, UNOROUTER_BUSY_COOLDOWN_MS, "busy");
        }
        lastErrorMessage =
          payload?.error?.message ||
          `Upstream provider for ${modelId} is busy (${response.status}).`;
        continue;
      }

      if (!response.ok || !payload) {
        markModelCooldown(modelId, 45_000, "error");
        lastErrorMessage =
          payload?.error?.message ||
          `UnoRouter returned HTTP ${response.status}.`;
        continue;
      }

      const rawText = extractAssistantText(payload);
      const parsed = parseStructuredAiOutput(rawText, options.schema);
      if (!parsed.ok) {
        markModelCooldown(modelId, 30_000, "error");
        lastErrorMessage = `${modelId}: ${parsed.message}`;
        continue;
      }

      markModelHealthy(modelId);

      const hasUsage =
        typeof payload.usage?.prompt_tokens === "number" &&
        typeof payload.usage?.completion_tokens === "number";
      const promptTokens = hasUsage
        ? (payload.usage?.prompt_tokens ?? estimatedInput)
        : estimatedInput;
      const completionTokens = hasUsage
        ? (payload.usage?.completion_tokens ?? estimateTokens(rawText))
        : estimateTokens(rawText);
      const usage: AiUsageStats = {
        promptTokens,
        completionTokens,
        totalTokens:
          payload.usage?.total_tokens ?? promptTokens + completionTokens,
        estimated: !hasUsage,
      };

      const generatedAt = new Date().toISOString();
      // Memory updates run synchronously; Firebase RTDB writes flush non-blocking.
      void writeAiCache({
        task: options.task,
        payload: options.cachePayload,
        data: parsed.data,
        model: modelId,
        usage,
        ttlSeconds: budget.cacheTtlSeconds,
        generatedAt,
      });
      void recordAiLedgerEvent({
        task: options.task,
        cached: false,
        usage,
      });

      return aiOk(parsed.data, {
        task: options.task,
        model: modelId,
        cached: false,
        cacheSource: "none",
        usage,
        latencyMs: Math.max(1, Date.now() - startMs),
        generatedAt,
      });
    }

    if (sawRateLimit) {
      return aiFail(
        "rate_limited",
        `Free model rate limit reached across ${attempted.length} model(s). Wait ~${minRetrySec ?? 45}s and retry.`,
        {
          status: 429,
          retryAfterSec: minRetrySec ?? 45,
          attemptedModels: attempted,
        },
      );
    }

    if (sawBusy) {
      return aiFail(
        "providers_busy",
        "Free upstream providers are temporarily busy (503). Showing TMDB franchise & catalogue matches.",
        { status: 503, attemptedModels: attempted },
      );
    }

    return aiFail("upstream", lastErrorMessage, {
      status: lastStatus,
      attemptedModels: attempted,
    });
  });
}

/**
 * Queries UnoRouter `/v1/models` and filters strictly to `:free` model IDs.
 * Cached in memory for 15 minutes.
 */
export async function discoverUnoRouterFreeModels(): Promise<string[]> {
  if (
    discoveredModelsCache &&
    discoveredModelsCache.expiresAtMs > Date.now()
  ) {
    return discoveredModelsCache.ids;
  }

  const apiKey = getApiKey();
  if (!apiKey) return [...UNOROUTER_DEFAULT_FREE_MODELS];

  try {
    const response = await fetch(`${getUnoRouterBaseUrl()}/models`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(UNOROUTER_MODELS_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) return [...UNOROUTER_DEFAULT_FREE_MODELS];

    const json = (await response.json().catch(() => null)) as {
      data?: Array<{ id?: string }>;
    } | null;

    const freeIds = (json?.data ?? [])
      .map((entry) => (typeof entry?.id === "string" ? entry.id.trim() : ""))
      .filter((id) => isFreeModelId(id))
      .sort((a, b) => a.localeCompare(b));

    if (freeIds.length > 0) {
      discoveredModelsCache = {
        ids: freeIds,
        expiresAtMs: Date.now() + 15 * 60_000,
      };
      return freeIds;
    }
  } catch {
    // Fall back quietly to built-in curated list.
  }

  return [...UNOROUTER_DEFAULT_FREE_MODELS];
}

export async function getAiStatusSummary(options?: {
  discover?: boolean;
}): Promise<AiStatusSummary> {
  const activeChain = getConfiguredFreeModelChain();
  const now = Date.now();

  const models: AiModelHealth[] = activeChain.map((id) => {
    const state = getModelState(id);
    const remainingMs = Math.max(0, state.cooldownUntilMs - now);
    return {
      id,
      coolingDown: remainingMs > 0,
      cooldownRemainingSec: Math.ceil(remainingMs / 1000),
      lastState:
        remainingMs > 0
          ? state.lastState
          : state.lastState === "rate_limited" || state.lastState === "busy"
            ? "idle"
            : state.lastState,
      lastUsedAt: state.lastUsedAt,
    };
  });

  const [ledger, discoveredFreeModels] = await Promise.all([
    getAiTokenLedger(),
    options?.discover
      ? discoverUnoRouterFreeModels()
      : Promise.resolve(undefined),
  ]);

  return {
    configured: isUnoRouterConfigured(),
    freeOnly: true,
    baseUrl: getUnoRouterBaseUrl(),
    storageMode: getAiCacheStorageMode(),
    preferredModel: activeChain[0] ?? UNOROUTER_DEFAULT_FREE_MODELS[0],
    activeChain,
    models,
    ledger,
    ...(discoveredFreeModels ? { discoveredFreeModels } : {}),
  };
}
