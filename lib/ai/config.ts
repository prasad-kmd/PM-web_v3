/**
 * Admin AI (UnoRouter `:free` tier) — client-safe constants & token budgets.
 *
 * Every secret and environment read stays in `lib/ai/unorouter.ts` (`server-only`).
 * Every model configured or accepted by this workspace MUST carry the `:free`
 * suffix so owner utilities never incur paid token charges.
 */

export const UNOROUTER_DEFAULT_BASE_URL = "https://api.unorouter.com/v1";

/** Hard suffix required on every model id used by the admin AI router. */
export const UNOROUTER_FREE_SUFFIX = ":free" as const;

/**
 * Curated `:free` fallback pool ordered by live UnoRouter production latency,
 * 24h uptime (100%), and zero-provider-consent availability:
 *
 * 1. `mercury-3:free` — ~170ms TTFT / ~2.9s E2E diffusion LLM, 100% uptime, no consent needed
 * 2. `nemotron-3.5-bolt-e4b:free` — ~510ms TTFT / 82 TPS, 100% uptime, no consent needed
 * 3. `gpt-6:free` — 81 TPS OpenAI GPT-6 Luna, 100% uptime, no consent needed
 * 4. `nemotron-3.5-lightning-30b-a3b:free` — ~750ms TTFT / 95.7% success (when consented)
 * 5. `k2-horizon:free` — ~160ms TTFT / 375 TPS / 90.8% success (when consented)
 */
export const UNOROUTER_DEFAULT_FREE_MODELS: readonly string[] = [
  "mercury-3:free",
  "nemotron-3.5-bolt-e4b:free",
  "gpt-6:free",
  "nemotron-3.5-lightning-30b-a3b:free",
  "k2-horizon:free",
] as const;

/**
 * Free models whose shared queues exhibit >12s–45s average end-to-end latency
 * or <25% completion rates on UnoRouter. If these appear in legacy env vars
 * (`UNOROUTER_DEFAULT_MODEL` / `UNOROUTER_FALLBACK_MODELS`), the router places
 * sub-7s `:free` models ahead of them automatically so serverless routes never
 * hit HTTP 504 timeouts unless explicitly selected in the live Settings UI.
 */
export const UNOROUTER_SLOW_FREE_MODELS: ReadonlySet<string> = new Set([
  "glm-5.3-flash:free",
  "glm-5.3:free",
  "minimax-m3.1-flash:free",
  "mimo-v2.6-flash:free",
  "flint-v1.0:free",
  "deepseek-v4.1-flash-1017:free",
  "qwen3.8-max:free",
  "qwen-sea-lion-v4.5-27b-it:free",
  "qwen3.8-flash-next:free",
  "gemma-4-26b:free",
  "tagflow-code-27b:free",
]);

export type AiTaskKind =
  | "cinema_suggestions"
  | "cinema_tonight"
  | "og_copy"
  | "invoice_scope"
  | "insights_brief"
  | "cms_audit";

export type AiTaskBudget = {
  /** Pre-flight prompt ceiling to prevent HTTP 413 trial-cap errors & waste. */
  maxInputTokens: number;
  /**
   * Hard `max_tokens` completion cap sent to UnoRouter. Sized with slight
   * headroom so adaptive-reasoning `:free` models can close JSON braces cleanly
   * while compact system prompts keep actual emitted JSON to ~180–280 tokens.
   */
  maxOutputTokens: number;
  /** Sampling temperature tuned per task (omitted on models that fix temp=1). */
  temperature: number;
  /** Server cache retention window in seconds. */
  cacheTtlSeconds: number;
  /** Short human label shown in the admin quota ledger. */
  label: string;
};

export const AI_TASK_BUDGETS: Record<AiTaskKind, AiTaskBudget> = {
  cinema_suggestions: {
    maxInputTokens: 750,
    maxOutputTokens: 900,
    temperature: 0.35,
    cacheTtlSeconds: 14 * 86_400,
    label: "Cinema suggestions",
  },
  cinema_tonight: {
    maxInputTokens: 650,
    maxOutputTokens: 650,
    temperature: 0.45,
    cacheTtlSeconds: 6 * 3_600,
    label: "Cinema watchlist pick",
  },
  og_copy: {
    maxInputTokens: 500,
    maxOutputTokens: 550,
    temperature: 0.45,
    cacheTtlSeconds: 7 * 86_400,
    label: "OG Studio social copy",
  },
  invoice_scope: {
    maxInputTokens: 620,
    maxOutputTokens: 650,
    temperature: 0.25,
    cacheTtlSeconds: 24 * 3_600,
    label: "Invoice line-item parser",
  },
  insights_brief: {
    maxInputTokens: 750,
    maxOutputTokens: 700,
    temperature: 0.3,
    cacheTtlSeconds: 12 * 3_600,
    label: "Content Insights brief",
  },
  cms_audit: {
    maxInputTokens: 900,
    maxOutputTokens: 780,
    temperature: 0.3,
    cacheTtlSeconds: 7 * 86_400,
    label: "CMS SEO & glossary audit",
  },
};

/** Well below UnoRouter's ~8,000-token trial size cap (`HTTP 413`). */
export const UNOROUTER_FREE_INPUT_CAP_TOKENS = 4_000;

/** Fast per-model timeout so a stalled upstream channel fails over quickly. */
export const UNOROUTER_PER_MODEL_TIMEOUT_MS = 8_000;
/** Overall wall-clock budget across model retries so routes never 504. */
export const UNOROUTER_DEFAULT_DEADLINE_MS = 20_000;
/** Max distinct `:free` models tried in a single invocation before graceful fallback. */
export const UNOROUTER_MAX_ATTEMPTS = 3;
export const UNOROUTER_MODELS_TIMEOUT_MS = 5_000;

/** Default per-model cooldown when `Retry-After` is absent on HTTP 429. */
export const UNOROUTER_DEFAULT_COOLDOWN_MS = 62_000;
/** Cooldown applied when all free upstream channels for a model are busy (`503`). */
export const UNOROUTER_BUSY_COOLDOWN_MS = 90_000;
/** Cooldown applied when a model id is unknown or lacks provider consent (`403`). */
export const UNOROUTER_INVALID_MODEL_COOLDOWN_MS = 30 * 60_000;

export function isFreeModelId(modelId: string | null | undefined): boolean {
  if (!modelId) return false;
  const trimmed = modelId.trim();
  return (
    trimmed.length > UNOROUTER_FREE_SUFFIX.length &&
    trimmed.toLowerCase().endsWith(UNOROUTER_FREE_SUFFIX) &&
    !/\s/.test(trimmed)
  );
}
