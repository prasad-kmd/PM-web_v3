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
 * Curated `:free` fallback pool ordered by structured-JSON reliability and
 * response speed. UnoRouter enforces ~1 request/minute per `:free` model per
 * account; rotating across distinct `:free` models avoids 60-second stalls when
 * one model cools down or its upstream free pool is busy (`503`).
 */
export const UNOROUTER_DEFAULT_FREE_MODELS: readonly string[] = [
  "glm-5.3-flash:free",
  "minimax-m3.1-flash:free",
  "mimo-v2.6-flash:free",
  "flint-v1.0:free",
  "axon-1.8-flash:free",
] as const;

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
  /** Hard `max_tokens` completion cap sent to UnoRouter. */
  maxOutputTokens: number;
  /** Sampling temperature tuned per task (lower = stricter JSON). */
  temperature: number;
  /** Server cache retention window in seconds. */
  cacheTtlSeconds: number;
  /** Short human label shown in the admin quota ledger. */
  label: string;
};

export const AI_TASK_BUDGETS: Record<AiTaskKind, AiTaskBudget> = {
  cinema_suggestions: {
    maxInputTokens: 700,
    maxOutputTokens: 560,
    temperature: 0.35,
    cacheTtlSeconds: 14 * 86_400,
    label: "Cinema suggestions",
  },
  cinema_tonight: {
    maxInputTokens: 600,
    maxOutputTokens: 380,
    temperature: 0.45,
    cacheTtlSeconds: 6 * 3_600,
    label: "Cinema watchlist pick",
  },
  og_copy: {
    maxInputTokens: 480,
    maxOutputTokens: 300,
    temperature: 0.45,
    cacheTtlSeconds: 7 * 86_400,
    label: "OG Studio social copy",
  },
  invoice_scope: {
    maxInputTokens: 580,
    maxOutputTokens: 380,
    temperature: 0.25,
    cacheTtlSeconds: 24 * 3_600,
    label: "Invoice line-item parser",
  },
  insights_brief: {
    maxInputTokens: 700,
    maxOutputTokens: 440,
    temperature: 0.3,
    cacheTtlSeconds: 12 * 3_600,
    label: "Content Insights brief",
  },
  cms_audit: {
    maxInputTokens: 850,
    maxOutputTokens: 480,
    temperature: 0.3,
    cacheTtlSeconds: 7 * 86_400,
    label: "CMS SEO & glossary audit",
  },
};

/** Well below UnoRouter's ~8,000-token trial size cap (`HTTP 413`). */
export const UNOROUTER_FREE_INPUT_CAP_TOKENS = 4_000;

export const UNOROUTER_TIMEOUT_MS = 24_000;
export const UNOROUTER_MODELS_TIMEOUT_MS = 8_000;

/** Default per-model cooldown when `Retry-After` is absent on HTTP 429. */
export const UNOROUTER_DEFAULT_COOLDOWN_MS = 62_000;
/** Cooldown applied when all free upstream channels for a model are busy (`503`). */
export const UNOROUTER_BUSY_COOLDOWN_MS = 90_000;
/** Cooldown applied when a model id is rejected as unknown (`model_not_found`). */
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
