import { NextResponse, type NextRequest } from "next/server";
import { requireAdminSession } from "@/lib/admin/auth";
import { buildCinemaTonightPicks } from "@/lib/cinema/tonight-ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

export async function GET(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = request.nextUrl;
  const mood = searchParams.get("mood") ?? "sharp & engaging";
  const maxRaw = Number.parseInt(searchParams.get("maxMinutes") ?? "", 10);
  const maxMinutes =
    Number.isFinite(maxRaw) && maxRaw >= 30 && maxRaw <= 300 ? maxRaw : null;
  const poolParam = searchParams.get("pool");
  const sourcePool =
    poolParam === "watchlist" || poolParam === "discover"
      ? poolParam
      : undefined;
  const bypassCache = searchParams.get("refresh") === "1";

  const result = await buildCinemaTonightPicks({
    mood,
    maxMinutes,
    sourcePool,
    bypassCache,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error.message },
      { status: 502, headers: HEADERS },
    );
  }

  return NextResponse.json(result.data, { headers: HEADERS });
}
