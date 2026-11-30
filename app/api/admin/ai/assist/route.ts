import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  auditCmsEntryAssist,
  generateInsightsBriefAssist,
  generateOgCopyAssist,
  parseInvoiceScopeAssist,
} from "@/lib/admin/ai-tools";
import { requireAdminSession } from "@/lib/admin/auth";
import { sameOrigin } from "@/lib/comments/request-context";
import { CONTENT_TYPES } from "@/lib/content-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

const contentTypeSchema = z.enum(CONTENT_TYPES);
const rangeSchema = z.enum(["7d", "30d", "90d", "all"]);
const collectionFilterSchema = z.union([z.literal("all"), contentTypeSchema]);

const assistRequestSchema = z.discriminatedUnion("tool", [
  z.object({
    tool: z.literal("og_copy"),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(400).optional(),
    category: z.string().trim().max(60).optional(),
    entryType: z.string().trim().max(32).optional(),
    bypassCache: z.boolean().optional(),
  }),
  z.object({
    tool: z.literal("invoice_scope"),
    scopeNotes: z.string().trim().min(3).max(1200),
    currency: z.string().trim().min(2).max(8),
    clientName: z.string().trim().max(100).optional(),
    bypassCache: z.boolean().optional(),
  }),
  z.object({
    tool: z.literal("insights_brief"),
    range: rangeSchema,
    collection: collectionFilterSchema,
    sendToTelegram: z.boolean().optional(),
    bypassCache: z.boolean().optional(),
  }),
  z.object({
    tool: z.literal("cms_audit"),
    type: contentTypeSchema,
    slug: z.string().trim().min(1).max(160),
    bypassCache: z.boolean().optional(),
  }),
]);

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) {
    return NextResponse.json(
      { error: "Cross-origin requests are not permitted." },
      { status: 403, headers: HEADERS },
    );
  }

  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Malformed request payload." },
      { status: 400, headers: HEADERS },
    );
  }

  const parsed = assistRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid AI assist request parameters." },
      { status: 400, headers: HEADERS },
    );
  }

  const input = parsed.data;

  const result =
    input.tool === "og_copy"
      ? await generateOgCopyAssist(input)
      : input.tool === "invoice_scope"
        ? await parseInvoiceScopeAssist(input)
        : input.tool === "insights_brief"
          ? await generateInsightsBriefAssist(input)
          : await auditCmsEntryAssist(input);

  if (!result.ok) {
    const status =
      result.error.code === "not_configured"
        ? 503
        : result.error.code === "rate_limited"
          ? 429
          : result.error.code === "input_too_large"
            ? 400
            : 502;
    return NextResponse.json(
      {
        error: result.error.message,
        code: result.error.code,
        retryAfterSec: result.error.retryAfterSec,
      },
      { status, headers: HEADERS },
    );
  }

  return NextResponse.json(result.data, { headers: HEADERS });
}
