import { NextResponse, type NextRequest } from "next/server";
import { requireAdminSession } from "@/lib/admin/auth";
import { buildCinemaSuggestions } from "@/lib/cinema/suggestions-ai";
import type {
  CinemaMediaType,
  CinemaSuggestionAngle,
} from "@/lib/cinema/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

const VALID_ANGLES: readonly CinemaSuggestionAngle[] = [
  "balanced",
  "hidden_gems",
  "same_mood",
  "franchise_lore",
];

function parseAngle(raw: string | null): CinemaSuggestionAngle {
  if (raw && (VALID_ANGLES as readonly string[]).includes(raw)) {
    return raw as CinemaSuggestionAngle;
  }
  return "balanced";
}

export async function GET(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = request.nextUrl;
  const type = searchParams.get("type");
  if (type !== "movie" && type !== "tv") {
    return NextResponse.json(
      { error: "Media type must be movie or tv." },
      { status: 400, headers: HEADERS },
    );
  }

  const tmdbId = Number.parseInt(searchParams.get("id") ?? "", 10);
  if (!Number.isFinite(tmdbId) || tmdbId <= 0) {
    return NextResponse.json(
      { error: "Valid TMDB id is required." },
      { status: 400, headers: HEADERS },
    );
  }

  const angle = parseAngle(searchParams.get("angle"));
  const bypassCache = searchParams.get("refresh") === "1";

  const result = await buildCinemaSuggestions({
    mediaType: type as CinemaMediaType,
    tmdbId,
    angle,
    bypassCache,
  });

  if (!result.ok) {
    const status = result.error.code === "not_found" ? 404 : 502;
    return NextResponse.json(
      { error: result.error.message, code: result.error.code },
      { status, headers: HEADERS },
    );
  }

  return NextResponse.json(result.data, { headers: HEADERS });
}
