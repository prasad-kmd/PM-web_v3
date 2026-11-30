import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireAdminSession } from "@/lib/admin/auth";
import { purgeAiCache } from "@/lib/ai/cache";
import { isFreeModelId, type AiTaskKind } from "@/lib/ai/config";
import {
  getAiStatusSummary,
  setSessionPreferredFreeModel,
} from "@/lib/ai/unorouter";
import { sameOrigin } from "@/lib/comments/request-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

const taskEnum = z.enum([
  "cinema_suggestions",
  "cinema_tonight",
  "og_copy",
  "invoice_scope",
  "insights_brief",
  "cms_audit",
]);

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("purge_cache"),
    task: taskEnum.optional(),
  }),
  z.object({
    action: z.literal("set_preferred_model"),
    model: z.string().trim().max(120).nullable(),
  }),
]);

export async function GET(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;

  const discover = request.nextUrl.searchParams.get("discover") === "1";
  const status = await getAiStatusSummary({ discover });

  return NextResponse.json(status, { headers: HEADERS });
}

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

  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Unsupported AI management action." },
      { status: 400, headers: HEADERS },
    );
  }

  if (parsed.data.action === "purge_cache") {
    const cleared = await purgeAiCache(
      parsed.data.task as AiTaskKind | undefined,
    );
    const status = await getAiStatusSummary();
    return NextResponse.json({ ok: true, cleared, status }, { headers: HEADERS });
  }

  const nextModel = parsed.data.model;
  if (nextModel !== null && nextModel !== "" && !isFreeModelId(nextModel)) {
    return NextResponse.json(
      {
        error:
          'Only UnoRouter models ending with ":free" are allowed in this workspace.',
      },
      { status: 400, headers: HEADERS },
    );
  }

  setSessionPreferredFreeModel(nextModel);
  const status = await getAiStatusSummary({ discover: true });
  return NextResponse.json({ ok: true, status }, { headers: HEADERS });
}
