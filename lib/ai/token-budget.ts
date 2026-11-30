import type { z } from "zod";

/**
 * Lightweight, zero-dependency token estimation & text compression helpers.
 *
 * Keeping prompts compact protects UnoRouter `:free` requests from HTTP 413
 * trial-cap rejections, reduces latency on flash models, and conserves daily
 * free-pool token budgets.
 */

/**
 * Conservative token estimate (~3.6 UTF-8 bytes per token for English + JSON
 * punctuation). Slightly overestimates on purpose so pre-flight checks stay
 * safely below upstream caps.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const bytes =
    typeof Buffer !== "undefined"
      ? Buffer.byteLength(text, "utf8")
      : text.length;
  return Math.max(1, Math.ceil(bytes / 3.6));
}

/**
 * Collapses whitespace and trims `text` cleanly at a word boundary within
 * `maxChars` characters.
 */
export function compactText(
  text: string | null | undefined,
  maxChars: number,
): string {
  if (!text || maxChars <= 0) return "";
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  const slice = normalized.slice(0, Math.max(1, maxChars - 1));
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > maxChars * 0.6 ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[,:;.\s]+$/, "")}…`;
}

/**
 * Formats a compact list of strings with a strict item count and per-item
 * character cap so arrays (keywords, cast, tags) never bloat a prompt.
 */
export function compactList(
  items: readonly (string | null | undefined)[],
  maxItems: number,
  maxItemChars = 36,
): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    if (!raw) continue;
    const cleaned = compactText(raw, maxItemChars);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out.join(", ");
}

/**
 * Strips `<think>...</think>` blocks (emitted by some reasoning-capable free
 * models), Markdown code fences, and surrounding prose, then parses the first
 * balanced JSON object or array.
 */
export function extractJsonValue(raw: string): unknown {
  const withoutClosedThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, "");
  // If an unclosed `<think>` precedes a JSON object, strip up to the first `{` or `[`.
  const withoutUnclosedThink = withoutClosedThink.replace(
    /<think>[\s\S]*?(?=[{[""])/i,
    "",
  );
  const withoutThink = withoutUnclosedThink
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .trim();

  if (!withoutThink) {
    throw new Error("Empty model response.");
  }

  try {
    return JSON.parse(withoutThink);
  } catch {
    // Fall through to balanced delimiter scan when a free model adds a preamble.
  }

  const firstBrace = withoutThink.indexOf("{");
  const firstBracket = withoutThink.indexOf("[");
  let start = -1;
  let openChar = "{";
  let closeChar = "}";

  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
    start = firstBrace;
  } else if (firstBracket !== -1) {
    start = firstBracket;
    openChar = "[";
    closeChar = "]";
  }

  if (start === -1) {
    throw new Error("No JSON object found in model output.");
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;

  for (let i = start; i < withoutThink.length; i += 1) {
    const ch = withoutThink[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }

  const candidate =
    end !== -1 ? withoutThink.slice(start, end + 1) : withoutThink.slice(start);
  const repaired = candidate.replace(/,\s*([}\]])/g, "$1");
  return JSON.parse(repaired);
}

export function parseStructuredAiOutput<T>(
  raw: string,
  schema: z.ZodType<T>,
): { ok: true; data: T } | { ok: false; message: string } {
  let extracted: unknown;
  try {
    extracted = extractJsonValue(raw);
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "Model output was not valid JSON.",
    };
  }

  const parsed = schema.safeParse(extracted);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const path = firstIssue?.path?.join(".") || "root";
    return {
      ok: false,
      message: `Structured AI output failed validation at ${path}.`,
    };
  }

  return { ok: true, data: parsed.data };
}
