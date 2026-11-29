import "server-only";
import { z } from "zod";
import { compactList, compactText } from "@/lib/ai/token-budget";
import { isUnoRouterConfigured, runUnoRouterJson } from "@/lib/ai/unorouter";
import { listCinemaLibrary } from "./library";
import {
  fetchCinemaCollection,
  fetchCinemaTitle,
  searchCinema,
} from "./tmdb";
import {
  cinemaFail,
  cinemaOk,
  type CinemaCollectionDetail,
  type CinemaFranchiseBundle,
  type CinemaLibraryEntry,
  type CinemaMediaType,
  type CinemaRelatedBeyondItem,
  type CinemaRelatedBeyondKind,
  type CinemaResult,
  type CinemaSuggestedScreenItem,
  type CinemaSuggestionAngle,
  type CinemaSuggestionsPayload,
  type CinemaTitle,
  type CinemaTitleDetail,
} from "./types";

/* -------------------------------------------------------------------------- */
/* Compact wire schema — short keys save ~40% output tokens on `:free` models */
/* -------------------------------------------------------------------------- */

const WireScreenPickSchema = z.object({
  t: z.string().trim().min(1).max(120),
  y: z.number().int().min(1880).max(2100).nullable().optional(),
  m: z.enum(["movie", "tv"]).optional().default("movie"),
  g: z.string().trim().max(48).optional().default("Related pick"),
  w: z.string().trim().min(4).max(240),
});

const WireBeyondPickSchema = z.object({
  t: z.string().trim().min(1).max(120),
  k: z
    .enum(["book", "comic", "soundtrack", "game", "documentary", "essay"])
    .optional()
    .default("book"),
  c: z.string().trim().max(80).nullable().optional(),
  w: z.string().trim().min(4).max(220),
});

const WireSuggestionsSchema = z.object({
  s: z.string().trim().max(260).optional().default(""),
  f: z
    .object({
      n: z.string().trim().max(120).optional().default(""),
      o: z.string().trim().max(320).optional().default(""),
      u: z.array(WireScreenPickSchema).max(6).optional().default([]),
    })
    .nullable()
    .optional(),
  r: z.array(WireScreenPickSchema).max(8).optional().default([]),
  b: z.array(WireBeyondPickSchema).max(4).optional().default([]),
});

type WireSuggestions = z.infer<typeof WireSuggestionsSchema>;

const ANGLE_DIRECTIVES: Record<CinemaSuggestionAngle, string> = {
  balanced:
    "Mix structural/craft cousins, tonal matches, and 1-2 series/film cross-overs.",
  hidden_gems:
    "Prioritize lesser-known, international, cult, or under-seen gems over obvious blockbusters.",
  same_mood:
    "Match atmosphere, pacing, emotional aftertaste, and cinematography style.",
  franchise_lore:
    "Prioritize franchise installments, TV/anime spin-offs, prequels, spiritual successors, and source lore.",
};

const SYSTEM_PROMPT = [
  "You are a film & TV curator. Reply ONLY with one minified JSON object matching:",
  '{"s":"1-sentence synthesis","f":{"n":"Franchise/universe name or empty","o":"Concise watch-order & continuity note","u":[{"t":"Title","y":2024,"m":"movie|tv","g":"Spin-off|Prequel|Sequel|Companion","w":"1-sentence link"}]},"r":[{"t":"Title","y":2019,"m":"movie|tv","g":"<=3 word tag","w":"Specific 1-sentence reason"}],"b":[{"t":"Title","k":"book|comic|soundtrack|game|documentary|essay","c":"Creator or null","w":"1-sentence connection"}]}',
  "Rules: max 6 items in r, max 4 in f.u, max 3 in b. Use exact canonical English release titles so TMDB lookup succeeds. Set f to null if truly standalone with no spin-offs/sequels. Never repeat Target or Skip titles. Plain direct prose, no hype.",
].join("\n");

function normalizeLookupKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Resolves an AI-named film or series against TMDB multi-search so every card
 * renders a real poster, score, year, and in-studio navigation link.
 */
async function resolveSuggestedTitle(
  candidate: {
    title: string;
    year: number | null;
    mediaType: CinemaMediaType;
  },
  excludeKeys: ReadonlySet<string>,
): Promise<CinemaTitle | null> {
  const res = await searchCinema(candidate.title, 1);
  if (!res.ok || res.data.titles.length === 0) return null;

  const targetNorm = normalizeLookupKey(candidate.title);
  let best: { item: CinemaTitle; score: number } | null = null;

  for (const item of res.data.titles) {
    if (excludeKeys.has(item.key)) continue;
    const norm = normalizeLookupKey(item.title);
    let score = 0;

    if (norm === targetNorm) score += 60;
    else if (norm.startsWith(targetNorm) || targetNorm.startsWith(norm)) {
      score += 36;
    } else if (norm.includes(targetNorm) || targetNorm.includes(norm)) {
      score += 20;
    }

    if (item.mediaType === candidate.mediaType) score += 22;

    if (candidate.year && item.year) {
      const diff = Math.abs(item.year - candidate.year);
      if (diff === 0) score += 24;
      else if (diff === 1) score += 16;
      else if (diff <= 3) score += 6;
      else score -= 12;
    }

    if (item.voteCount >= 100) score += 6;
    if (item.posterPath) score += 4;

    if (!best || score > best.score) {
      best = { item, score };
    }
  }

  return best && best.score >= 28 ? best.item : null;
}

function buildCompactUserPrompt(
  detail: CinemaTitleDetail,
  collection: CinemaCollectionDetail | null,
  libraryEntries: readonly CinemaLibraryEntry[],
  angle: CinemaSuggestionAngle,
): string {
  const creatorsOrDirs =
    detail.mediaType === "tv"
      ? detail.createdBy.map((c) => c.name)
      : detail.directors;

  const topSeeds = [...libraryEntries]
    .filter(
      (e) =>
        e.titleKey !== detail.key &&
        ((e.rating ?? 0) >= 8 || e.status === "Favorite"),
    )
    .sort((a, b) => (b.rating ?? 8) - (a.rating ?? 8))
    .slice(0, 4)
    .map((e) => (e.rating ? `${e.title}(${e.rating})` : e.title));

  const watchedSkip = libraryEntries
    .filter(
      (e) =>
        e.titleKey !== detail.key &&
        (e.status === "Watched" || e.status === "Dropped"),
    )
    .slice(0, 8)
    .map((e) => e.title);

  const lines = [
    `Target: ${detail.title}${detail.year ? ` (${detail.year})` : ""} [${detail.mediaType}]`,
    creatorsOrDirs.length
      ? `By: ${compactList(creatorsOrDirs, 3, 32)}`
      : null,
    detail.genres.length ? `Genres: ${compactList(detail.genres, 4, 24)}` : null,
    detail.keywords.length
      ? `Themes: ${compactList(detail.keywords, 6, 26)}`
      : null,
    collection
      ? `TMDB Collection: ${collection.name} (${compactList(
          collection.parts.map((p) => p.title),
          6,
          32,
        )}) — list ONLY missing TV spin-offs, prequels, anime/specials, or companion series in f.u`
      : detail.collection
        ? `TMDB Collection: ${detail.collection.name}`
        : null,
    detail.overview ? `Plot: ${compactText(detail.overview, 210)}` : null,
    topSeeds.length ? `Viewer favorites: ${topSeeds.join(", ")}` : null,
    watchedSkip.length ? `Skip watched: ${watchedSkip.join(", ")}` : null,
    `Angle: ${angle} — ${ANGLE_DIRECTIVES[angle]}`,
  ].filter((line): line is string => Boolean(line));

  return lines.join("\n");
}

function fallbackRelatedFromTmdb(
  detail: CinemaTitleDetail,
  collectionPartKeys: ReadonlySet<string>,
): CinemaSuggestedScreenItem[] {
  return detail.recommendations
    .filter((rec) => rec.key !== detail.key && !collectionPartKeys.has(rec.key))
    .slice(0, 6)
    .map((rec) => ({
      title: rec.title,
      year: rec.year,
      mediaType: rec.mediaType,
      connectionTag: rec.mediaType === "tv" ? "Related series" : "Viewer overlap",
      reason: rec.overview
        ? compactText(rec.overview, 140)
        : `Recommended alongside ${detail.title} on TMDB.`,
      resolved: rec,
    }));
}

export async function buildCinemaSuggestions(options: {
  mediaType: CinemaMediaType;
  tmdbId: number;
  angle?: CinemaSuggestionAngle;
  bypassCache?: boolean;
}): Promise<CinemaResult<CinemaSuggestionsPayload>> {
  const angle: CinemaSuggestionAngle = options.angle ?? "balanced";

  // 1. Fetch title detail + library in parallel (`async-parallel`).
  const [detailRes, libraryRes] = await Promise.all([
    fetchCinemaTitle(options.mediaType, options.tmdbId),
    listCinemaLibrary(),
  ]);

  if (!detailRes.ok) return detailRes;
  const detail = detailRes.data;

  // 2. If the film belongs to an official TMDB collection, load all parts (0 AI tokens).
  let tmdbCollection: CinemaCollectionDetail | null = null;
  if (detail.collection?.id) {
    const colRes = await fetchCinemaCollection(detail.collection.id);
    if (colRes.ok) tmdbCollection = colRes.data;
  }

  const collectionPartKeys = new Set<string>(
    (tmdbCollection?.parts ?? []).map((p) => p.key),
  );

  const aiConfigured = isUnoRouterConfigured();
  if (!aiConfigured) {
    const franchise: CinemaFranchiseBundle | null = tmdbCollection
      ? {
          collectionId: tmdbCollection.id,
          name: tmdbCollection.name,
          overview: tmdbCollection.overview,
          parts: tmdbCollection.parts,
          aiUniverseNote: null,
          aiSpinOffs: [],
        }
      : null;

    return cinemaOk({
      subject: {
        key: detail.key,
        tmdbId: detail.tmdbId,
        mediaType: detail.mediaType,
        title: detail.title,
        year: detail.year,
      },
      angle,
      aiConfigured: false,
      aiDegradedReason:
        "Add UNOROUTER_API_KEY in .env.local to unlock free AI franchise spin-offs, viewing order, taste-aware picks, and source-material links. Showing TMDB franchise & catalogue matches below.",
      summary: null,
      franchise,
      relatedScreen: fallbackRelatedFromTmdb(detail, collectionPartKeys),
      beyondScreen: [],
      meta: null,
    });
  }

  // 3. Build compact micro-prompt (~170–220 tokens) and query UnoRouter `:free`.
  const userPrompt = buildCompactUserPrompt(
    detail,
    tmdbCollection,
    libraryRes.entries,
    angle,
  );

  // Cache key depends on title identity, angle, and top library seed fingerprint.
  const seedFingerprint = libraryRes.entries
    .filter((e) => (e.rating ?? 0) >= 8 || e.status === "Favorite")
    .slice(0, 4)
    .map((e) => `${e.titleKey}:${e.rating ?? "F"}`)
    .join("|");

  const aiRes = await runUnoRouterJson<WireSuggestions>({
    task: "cinema_suggestions",
    cachePayload: {
      key: detail.key,
      angle,
      collectionId: detail.collection?.id ?? null,
      seeds: seedFingerprint,
    },
    systemPrompt: SYSTEM_PROMPT,
    userPrompt,
    schema: WireSuggestionsSchema,
    bypassCache: options.bypassCache,
  });

  if (!aiRes.ok) {
    const franchise: CinemaFranchiseBundle | null = tmdbCollection
      ? {
          collectionId: tmdbCollection.id,
          name: tmdbCollection.name,
          overview: tmdbCollection.overview,
          parts: tmdbCollection.parts,
          aiUniverseNote: null,
          aiSpinOffs: [],
        }
      : null;

    return cinemaOk({
      subject: {
        key: detail.key,
        tmdbId: detail.tmdbId,
        mediaType: detail.mediaType,
        title: detail.title,
        year: detail.year,
      },
      angle,
      aiConfigured: true,
      aiDegradedReason: aiRes.error.message,
      summary: null,
      franchise,
      relatedScreen: fallbackRelatedFromTmdb(detail, collectionPartKeys),
      beyondScreen: [],
      meta: null,
    });
  }

  const wire = aiRes.data;
  const excludeForSpinOffs = new Set<string>([
    detail.key,
    ...collectionPartKeys,
  ]);

  // 4. Resolve AI spin-offs and related picks against TMDB in parallel.
  const rawSpinOffs = wire.f?.u ?? [];
  const rawRelated = wire.r ?? [];

  const [resolvedSpinOffs, resolvedRelated] = await Promise.all([
    Promise.all(
      rawSpinOffs.map(async (item): Promise<CinemaSuggestedScreenItem> => {
        const resolved = await resolveSuggestedTitle(
          {
            title: item.t,
            year: item.y ?? null,
            mediaType: item.m,
          },
          excludeForSpinOffs,
        );
        return {
          title: resolved?.title ?? item.t,
          year: resolved?.year ?? item.y ?? null,
          mediaType: resolved?.mediaType ?? item.m,
          connectionTag: item.g || "Universe entry",
          reason: item.w,
          resolved,
        };
      }),
    ),
    Promise.all(
      rawRelated.map(async (item): Promise<CinemaSuggestedScreenItem> => {
        const resolved = await resolveSuggestedTitle(
          {
            title: item.t,
            year: item.y ?? null,
            mediaType: item.m,
          },
          excludeForSpinOffs,
        );
        return {
          title: resolved?.title ?? item.t,
          year: resolved?.year ?? item.y ?? null,
          mediaType: resolved?.mediaType ?? item.m,
          connectionTag: item.g || "Curated match",
          reason: item.w,
          resolved,
        };
      }),
    ),
  ]);

  // Deduplicate across spin-offs and related cards.
  const seenCardKeys = new Set<string>([detail.key, ...collectionPartKeys]);
  const dedupedSpinOffs: CinemaSuggestedScreenItem[] = [];
  for (const item of resolvedSpinOffs) {
    const idKey =
      item.resolved?.key ?? `raw:${normalizeLookupKey(item.title)}`;
    if (seenCardKeys.has(idKey)) continue;
    seenCardKeys.add(idKey);
    dedupedSpinOffs.push(item);
  }

  const dedupedRelated: CinemaSuggestedScreenItem[] = [];
  for (const item of resolvedRelated) {
    const idKey =
      item.resolved?.key ?? `raw:${normalizeLookupKey(item.title)}`;
    if (seenCardKeys.has(idKey)) continue;
    seenCardKeys.add(idKey);
    dedupedRelated.push(item);
  }

  const hasAiFranchise =
    Boolean(wire.f?.n?.trim()) ||
    Boolean(wire.f?.o?.trim()) ||
    dedupedSpinOffs.length > 0;

  const franchise: CinemaFranchiseBundle | null =
    tmdbCollection || hasAiFranchise
      ? {
          collectionId: tmdbCollection?.id ?? null,
          name:
            tmdbCollection?.name ||
            wire.f?.n?.trim() ||
            `${detail.title} Universe`,
          overview: tmdbCollection?.overview ?? "",
          parts: tmdbCollection?.parts ?? [],
          aiUniverseNote: wire.f?.o?.trim() || null,
          aiSpinOffs: dedupedSpinOffs,
        }
      : null;

  const beyondScreen: CinemaRelatedBeyondItem[] = (wire.b ?? []).map(
    (item) => ({
      title: item.t,
      kind: item.k as CinemaRelatedBeyondKind,
      creator: item.c?.trim() || null,
      reason: item.w,
      searchQuery: [item.t, item.c, item.k].filter(Boolean).join(" "),
    }),
  );

  return cinemaOk({
    subject: {
      key: detail.key,
      tmdbId: detail.tmdbId,
      mediaType: detail.mediaType,
      title: detail.title,
      year: detail.year,
    },
    angle,
    aiConfigured: true,
    aiDegradedReason: null,
    summary: wire.s?.trim() || null,
    franchise,
    relatedScreen:
      dedupedRelated.length > 0
        ? dedupedRelated
        : fallbackRelatedFromTmdb(detail, collectionPartKeys),
    beyondScreen,
    meta: aiRes.meta,
  });
}
