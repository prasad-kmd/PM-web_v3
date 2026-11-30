import "server-only";
import { z } from "zod";
import { compactText } from "@/lib/ai/token-budget";
import { isUnoRouterConfigured, runUnoRouterJson } from "@/lib/ai/unorouter";
import { listCinemaLibrary } from "./library";
import { searchCinema } from "./tmdb";
import {
  cinemaOk,
  type CinemaLibraryEntry,
  type CinemaMediaType,
  type CinemaResult,
  type CinemaTitle,
  type CinemaTonightPayload,
  type CinemaTonightPickItem,
} from "./types";

const WireTonightSchema = z.object({
  n: z.string().trim().max(220).optional().default(""),
  p: z
    .array(
      z.object({
        t: z.string().trim().min(1).max(120),
        y: z.number().int().min(1880).max(2100).nullable().optional(),
        m: z.enum(["movie", "tv"]).optional().default("movie"),
        f: z.string().trim().max(40).optional().default("Strong fit"),
        w: z.string().trim().min(4).max(200),
      }),
    )
    .min(1)
    .max(4),
});

const SYSTEM_PROMPT = [
  "You are a concise screening concierge. Output ONLY one raw minified JSON object (no markdown, no explanation):",
  '{"n":"1-sentence note","p":[{"t":"Exact Title","y":2022,"m":"movie|tv","f":"<=3 word fit badge","w":"1-sentence pitch for tonight"}]}',
  "Pick up to 3 titles strictly respecting mood and runtime limit. When Pool=watchlist, choose ONLY from Watchlist candidates provided.",
].join("\n");

function entryToCinemaTitle(entry: CinemaLibraryEntry): CinemaTitle {
  return {
    key: entry.titleKey,
    tmdbId: entry.tmdbId,
    mediaType: entry.mediaType,
    title: entry.title,
    year: entry.year,
    overview: "",
    posterPath: entry.posterPath,
    backdropPath: null,
    rating: entry.rating ?? 0,
    voteCount: 0,
    popularity: 0,
    originalLanguage: null,
  };
}

export async function buildCinemaTonightPicks(options: {
  mood?: string;
  maxMinutes?: number | null;
  sourcePool?: "watchlist" | "discover";
  bypassCache?: boolean;
}): Promise<CinemaResult<CinemaTonightPayload>> {
  const mood = compactText(options.mood || "sharp & engaging", 60);
  const maxMinutes =
    options.maxMinutes && options.maxMinutes > 20 ? options.maxMinutes : null;

  const { entries } = await listCinemaLibrary();

  const watchlistPool = entries.filter((e) => {
    if (e.status !== "Watchlist" && e.status !== "Watching") return false;
    if (
      maxMinutes &&
      e.mediaType === "movie" &&
      e.runtimeMinutes &&
      e.runtimeMinutes > maxMinutes
    ) {
      return false;
    }
    return true;
  });

  const effectivePool: "watchlist" | "discover" =
    options.sourcePool === "watchlist" && watchlistPool.length > 0
      ? "watchlist"
      : options.sourcePool === "discover"
        ? "discover"
        : watchlistPool.length >= 2
          ? "watchlist"
          : "discover";

  const byNormTitle = new Map<string, CinemaLibraryEntry>();
  for (const entry of entries) {
    byNormTitle.set(entry.title.toLowerCase().trim(), entry);
  }

  const aiConfigured = isUnoRouterConfigured();
  if (!aiConfigured) {
    const fallbackPicks: CinemaTonightPickItem[] = watchlistPool
      .slice(0, 3)
      .map((entry) => ({
        title: entry.title,
        year: entry.year,
        mediaType: entry.mediaType,
        fitTag: entry.status === "Watching" ? "Resume watching" : "In Watchlist",
        pitch: [
          entry.genres.slice(0, 3).join(", "),
          entry.runtimeMinutes ? `${entry.runtimeMinutes}m` : null,
          entry.progress ? `at ${entry.progress}` : null,
        ]
          .filter(Boolean)
          .join(" · ") || "Saved in your Cinema Studio library.",
        fromWatchlist: true,
        resolved: entryToCinemaTitle(entry),
      }));

    return cinemaOk({
      mood,
      maxMinutes,
      sourcePool: effectivePool,
      picks: fallbackPicks,
      note:
        fallbackPicks.length > 0
          ? "Showing top matches from your saved Watchlist."
          : "Save titles to your Watchlist or configure UNOROUTER_API_KEY for AI discovery.",
      aiConfigured: false,
      aiDegradedReason:
        "Add UNOROUTER_API_KEY in .env.local to enable mood-matched free AI curation.",
      meta: null,
    });
  }

  const candidateLines =
    effectivePool === "watchlist"
      ? watchlistPool
          .slice(0, 16)
          .map((e) =>
            [
              `${e.title}${e.year ? `(${e.year})` : ""}`,
              e.mediaType,
              e.runtimeMinutes ? `${e.runtimeMinutes}m` : "",
              e.genres.slice(0, 2).join("/"),
            ]
              .filter(Boolean)
              .join("|"),
          )
          .join("; ")
      : "";

  const topSeeds = entries
    .filter((e) => (e.rating ?? 0) >= 8 || e.status === "Favorite")
    .slice(0, 4)
    .map((e) => e.title)
    .join(", ");

  const watchedSkip = entries
    .filter((e) => e.status === "Watched" || e.status === "Dropped")
    .slice(0, 8)
    .map((e) => e.title)
    .join(", ");

  const userPrompt = [
    `Pool: ${effectivePool}`,
    `Mood: ${mood}`,
    maxMinutes ? `Max movie runtime: ${maxMinutes} min` : "Max runtime: any",
    candidateLines ? `Watchlist candidates: ${candidateLines}` : null,
    topSeeds ? `Viewer favorites: ${topSeeds}` : null,
    watchedSkip && effectivePool === "discover"
      ? `Skip watched: ${watchedSkip}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  const aiRes = await runUnoRouterJson({
    task: "cinema_tonight",
    cachePayload: {
      mood,
      maxMinutes,
      effectivePool,
      candidates: candidateLines,
      seeds: topSeeds,
    },
    systemPrompt: SYSTEM_PROMPT,
    userPrompt,
    schema: WireTonightSchema,
    bypassCache: options.bypassCache,
    deadlineMs: 18_000,
  });

  if (!aiRes.ok) {
    return cinemaOk({
      mood,
      maxMinutes,
      sourcePool: effectivePool,
      picks: watchlistPool.slice(0, 3).map((entry) => ({
        title: entry.title,
        year: entry.year,
        mediaType: entry.mediaType,
        fitTag: "Watchlist fallback",
        pitch: entry.genres.slice(0, 3).join(", ") || "Saved in your Watchlist.",
        fromWatchlist: true,
        resolved: entryToCinemaTitle(entry),
      })),
      note: null,
      aiConfigured: true,
      aiDegradedReason: aiRes.error.message,
      meta: null,
    });
  }

  const picks: CinemaTonightPickItem[] = await Promise.all(
    aiRes.data.p.slice(0, 3).map(async (item): Promise<CinemaTonightPickItem> => {
      const savedMatch = byNormTitle.get(item.t.toLowerCase().trim());
      if (savedMatch) {
        return {
          title: savedMatch.title,
          year: savedMatch.year,
          mediaType: savedMatch.mediaType,
          fitTag: item.f || "From Watchlist",
          pitch: item.w,
          fromWatchlist: true,
          resolved: entryToCinemaTitle(savedMatch),
        };
      }

      const searched = await Promise.race([
        searchCinema(item.t, 1),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_800)),
      ]);
      const hit =
        searched && searched.ok
          ? (searched.data.titles.find(
              (c) => c.mediaType === (item.m as CinemaMediaType),
            ) ??
            searched.data.titles[0] ??
            null)
          : null;

      return {
        title: hit?.title ?? item.t,
        year: hit?.year ?? item.y ?? null,
        mediaType: hit?.mediaType ?? item.m,
        fitTag: item.f || "Tonight's pick",
        pitch: item.w,
        fromWatchlist: hit
          ? Boolean(byNormTitle.get(hit.title.toLowerCase().trim()))
          : false,
        resolved: hit,
      };
    }),
  );

  return cinemaOk({
    mood,
    maxMinutes,
    sourcePool: effectivePool,
    picks,
    note: aiRes.data.n || null,
    aiConfigured: true,
    aiDegradedReason: null,
    meta: aiRes.meta,
  });
}
