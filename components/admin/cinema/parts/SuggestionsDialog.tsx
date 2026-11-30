"use client";

import {
  BookOpen01Icon,
  Bookmark01Icon,
  BookmarkCheck01Icon,
  Film02Icon,
  InformationCircleIcon,
  Layers01Icon,
  LinkSquare02Icon,
  RefreshIcon,
  SparklesIcon,
  StarIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useState } from "react";

import { useCinemaLibrary } from "@/components/admin/cinema/store/LibraryProvider";
import {
  readCinemaCache,
  writeCinemaCache,
} from "@/components/admin/cinema/store/use-cinema-fetch";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { tmdbPosterUrl } from "@/lib/cinema/images";
import type {
  CinemaRelatedBeyondKind,
  CinemaSuggestedScreenItem,
  CinemaSuggestionAngle,
  CinemaSuggestionsPayload,
  CinemaTitle,
  CinemaTitleDetail,
} from "@/lib/cinema/types";

const ANGLE_OPTIONS: readonly {
  id: CinemaSuggestionAngle;
  label: string;
}[] = [
  { id: "balanced", label: "Balanced" },
  { id: "hidden_gems", label: "Hidden gems" },
  { id: "same_mood", label: "Same mood" },
  { id: "franchise_lore", label: "Franchise & lore" },
] as const;

const BEYOND_LABELS: Record<CinemaRelatedBeyondKind, string> = {
  book: "Book",
  comic: "Comic / Manga",
  soundtrack: "Score & Music",
  game: "Game",
  documentary: "Documentary",
  essay: "Essay / Making-of",
};

type FetchStatus =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; data: CinemaSuggestionsPayload }
  | { kind: "error"; message: string };

function buildSuggestionsUrl(
  mediaType: CinemaTitleDetail["mediaType"],
  tmdbId: number,
  angle: CinemaSuggestionAngle,
  refresh = false,
): string {
  const params = new URLSearchParams({
    type: mediaType,
    id: String(tmdbId),
    angle,
  });
  if (refresh) params.set("refresh", "1");
  return `/api/cinema/suggestions?${params.toString()}`;
}

export function SuggestionsDialog({
  open,
  onOpenChange,
  title,
  initialAngle = "balanced",
  onSelectTitle,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  title: CinemaTitleDetail;
  initialAngle?: CinemaSuggestionAngle;
  onSelectTitle: (target: CinemaTitle) => void;
}) {
  const [angle, setAngle] = useState<CinemaSuggestionAngle>(initialAngle);
  const [status, setStatus] = useState<FetchStatus>({ kind: "idle" });
  const { byTitleKey, save, saving } = useCinemaLibrary();

  useEffect(() => {
    if (open) {
      setAngle(initialAngle);
    }
  }, [initialAngle, open, title.key]);

  const loadSuggestions = useCallback(
    async (
      targetAngle: CinemaSuggestionAngle,
      bypassCache: boolean,
      signal?: AbortSignal,
    ) => {
      const cacheKey = buildSuggestionsUrl(
        title.mediaType,
        title.tmdbId,
        targetAngle,
        false,
      );

      if (!bypassCache) {
        const hit = readCinemaCache<CinemaSuggestionsPayload>(cacheKey);
        if (hit) {
          setStatus({ kind: "ready", data: hit });
          return;
        }
      }

      setStatus({ kind: "loading" });
      try {
        const response = await fetch(
          buildSuggestionsUrl(
            title.mediaType,
            title.tmdbId,
            targetAngle,
            bypassCache,
          ),
          {
            cache: "no-store",
            signal,
          },
        );
        const payload = (await response.json().catch(() => null)) as
          | (CinemaSuggestionsPayload & { error?: string })
          | null;

        if (!response.ok || !payload) {
          setStatus({
            kind: "error",
            message:
              payload?.error ??
              (response.status === 504
                ? "Free AI provider timed out on cold start (504). Click Retry - TMDB cache is now warmed."
                : `Suggestions request failed (${response.status}).`),
          });
          return;
        }

        writeCinemaCache(cacheKey, payload);
        setStatus({ kind: "ready", data: payload });
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
        setStatus({
          kind: "error",
          message: "Could not reach the studio suggestions endpoint.",
        });
      }
    },
    [title.mediaType, title.tmdbId],
  );

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void loadSuggestions(angle, false, controller.signal);
    return () => controller.abort();
  }, [angle, loadSuggestions, open]);

  const handleOpenResolved = (target: CinemaTitle) => {
    onOpenChange(false);
    onSelectTitle(target);
  };

  const handleQuickWatchlist = async (target: CinemaTitle) => {
    if (byTitleKey.has(target.key)) return;
    await save({
      titleKey: target.key,
      tmdbId: target.tmdbId,
      mediaType: target.mediaType,
      title: target.title,
      year: target.year,
      status: "Watchlist",
      posterPath: target.posterPath,
    });
  };

  const renderScreenSuggestionCard = (
    item: CinemaSuggestedScreenItem,
    index: number,
  ) => {
    const resolved = item.resolved;
    const poster = resolved ? tmdbPosterUrl(resolved.posterPath, "w185") : null;
    const savedEntry = resolved ? byTitleKey.get(resolved.key) : undefined;
    const typeLabel = item.mediaType === "tv" ? "Series" : "Film";

    return (
      <article
        key={`${item.title}-${item.year ?? index}`}
        className="cinema-sugg-card"
      >
        <div className="cinema-sugg-poster">
          {poster ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={poster}
              alt=""
              width={92}
              height={138}
              loading="lazy"
              decoding="async"
            />
          ) : (
            <span className="cinema-card-blank" aria-hidden>
              {item.title.slice(0, 1).toUpperCase()}
            </span>
          )}
        </div>

        <div className="cinema-sugg-copy">
          <div className="cinema-sugg-top">
            <span className="cinema-sugg-tag">{item.connectionTag}</span>
            {resolved && resolved.rating > 0 ? (
              <span className="cinema-sugg-rating tabular-nums">
                <HugeiconsIcon icon={StarIcon} strokeWidth={2} size={10} />
                {resolved.rating.toFixed(1)}
              </span>
            ) : null}
          </div>

          {resolved ? (
            <button
              type="button"
              className="cinema-sugg-title-btn"
              onClick={() => handleOpenResolved(resolved)}
            >
              {resolved.title}
            </button>
          ) : (
            <h4 className="cinema-sugg-title-plain">{item.title}</h4>
          )}

          <p className="cinema-sugg-meta tabular-nums">
            {[typeLabel, item.year ? String(item.year) : null]
              .filter(Boolean)
              .join(" · ")}
          </p>

          <p className="cinema-sugg-reason">{item.reason}</p>

          <div className="cinema-sugg-actions">
            {resolved ? (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => handleOpenResolved(resolved)}
                >
                  Open
                </Button>
                {savedEntry ? (
                  <span className="cinema-sugg-saved-pill">
                    <HugeiconsIcon
                      icon={BookmarkCheck01Icon}
                      strokeWidth={2}
                      size={11}
                    />
                    {savedEntry.status}
                  </span>
                ) : (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => void handleQuickWatchlist(resolved)}
                  >
                    <HugeiconsIcon
                      icon={Bookmark01Icon}
                      strokeWidth={2}
                      size={11}
                    />
                    Watchlist
                  </Button>
                )}
              </>
            ) : (
              <a
                href={`https://www.themoviedb.org/search?query=${encodeURIComponent(item.title)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="cinema-link-btn"
              >
                Search TMDB
                <HugeiconsIcon
                  icon={LinkSquare02Icon}
                  strokeWidth={2}
                  size={11}
                />
              </a>
            )}
          </div>
        </div>
      </article>
    );
  };

  const payload = status.kind === "ready" ? status.data : null;
  const meta = payload?.meta ?? null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-3xl rounded-[10px]">
        <DialogHeader className="pb-3">
          <div className="cinema-sugg-head-row">
            <span className="cinema-sugg-head-glyph" aria-hidden>
              <HugeiconsIcon icon={SparklesIcon} strokeWidth={1.9} size={15} />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate font-medium text-[15px] leading-snug">
                Suggestions for {title.title}
                {title.year ? ` (${title.year})` : ""}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Franchise continuity, taste-aware films &amp; series, and
                source-material connections.
              </DialogDescription>
            </div>
          </div>

          <div className="cinema-sugg-toolbar">
            <div
              className="cinema-filter-chips"
              role="group"
              aria-label="Suggestion angle"
            >
              {ANGLE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`cinema-filter-chip${angle === opt.id ? " is-active" : ""}`}
                  aria-pressed={angle === opt.id}
                  disabled={status.kind === "loading"}
                  onClick={() => setAngle(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <Button
              size="xs"
              variant="ghost"
              disabled={status.kind === "loading"}
              onClick={() => void loadSuggestions(angle, true)}
              title="Bypass cache and generate fresh picks"
            >
              <HugeiconsIcon
                icon={RefreshIcon}
                strokeWidth={2}
                size={12}
                className={
                  status.kind === "loading" ? "animate-spin" : undefined
                }
              />
              Regenerate
            </Button>
          </div>
        </DialogHeader>

        <DialogPanel className="max-h-[68vh] pt-1 pb-4">
          {status.kind === "loading" || status.kind === "idle" ? (
            <div className="cinema-sugg-stack">
              <Skeleton className="h-14 w-full rounded-[10px]" />
              <div className="cinema-sugg-grid">
                {Array.from({ length: 4 }, (_, idx) => (
                  <Skeleton
                    key={idx}
                    className="h-36 w-full rounded-[10px]"
                  />
                ))}
              </div>
            </div>
          ) : status.kind === "error" ? (
            <div className="cinema-sugg-banner is-warn" role="alert">
              <HugeiconsIcon
                icon={InformationCircleIcon}
                strokeWidth={2}
                size={15}
              />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground text-xs">
                  Could not load suggestions
                </p>
                <p className="text-muted-foreground text-xs">{status.message}</p>
              </div>
              <Button
                size="xs"
                variant="outline"
                onClick={() => void loadSuggestions(angle, false)}
              >
                Retry
              </Button>
            </div>
          ) : payload ? (
            <div className="cinema-sugg-stack">
              {payload.aiDegradedReason ? (
                <div className="cinema-sugg-banner" role="status">
                  <HugeiconsIcon
                    icon={InformationCircleIcon}
                    strokeWidth={1.9}
                    size={14}
                  />
                  <p>{payload.aiDegradedReason}</p>
                </div>
              ) : null}

              {payload.summary ? (
                <p className="cinema-sugg-lead">{payload.summary}</p>
              ) : null}

              {/* 1. Franchise & Universe Section */}
              {payload.franchise ? (
                <section
                  className="cinema-sugg-section"
                  aria-label="Franchise and shared universe"
                >
                  <header className="cinema-sugg-sec-head">
                    <HugeiconsIcon
                      icon={Layers01Icon}
                      strokeWidth={1.9}
                      size={14}
                    />
                    <h3>{payload.franchise.name}</h3>
                    {payload.franchise.parts.length > 0 ? (
                      <span className="cinema-sugg-count tabular-nums">
                        {payload.franchise.parts.length} film
                        {payload.franchise.parts.length === 1 ? "" : "s"}
                      </span>
                    ) : null}
                  </header>

                  {payload.franchise.aiUniverseNote ? (
                    <p className="cinema-sugg-note">
                      {payload.franchise.aiUniverseNote}
                    </p>
                  ) : payload.franchise.overview ? (
                    <p className="cinema-sugg-note">
                      {payload.franchise.overview}
                    </p>
                  ) : null}

                  {payload.franchise.parts.length > 0 ? (
                    <div className="cinema-sugg-franchise-list">
                      {payload.franchise.parts.map((part, idx) => {
                        const isCurrent = part.key === title.key;
                        const saved = byTitleKey.get(part.key);
                        const partPoster = tmdbPosterUrl(
                          part.posterPath,
                          "w185",
                        );

                        return (
                          <div
                            key={part.key}
                            className={`cinema-sugg-part${isCurrent ? " is-current" : ""}`}
                          >
                            <span className="cinema-sugg-part-index tabular-nums">
                              {String(idx + 1).padStart(2, "0")}
                            </span>

                            <div className="cinema-sugg-part-thumb">
                              {partPoster ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={partPoster}
                                  alt=""
                                  width={40}
                                  height={60}
                                  loading="lazy"
                                  decoding="async"
                                />
                              ) : (
                                <span aria-hidden>
                                  {part.title.slice(0, 1)}
                                </span>
                              )}
                            </div>

                            <div className="min-w-0 flex-1">
                              {isCurrent ? (
                                <p className="cinema-sugg-part-title">
                                  {part.title}
                                  <span className="cinema-sugg-current-chip">
                                    Viewing now
                                  </span>
                                </p>
                              ) : (
                                <button
                                  type="button"
                                  className="cinema-sugg-part-link"
                                  onClick={() => handleOpenResolved(part)}
                                >
                                  {part.title}
                                </button>
                              )}
                              <p className="cinema-sugg-meta tabular-nums">
                                {[
                                  part.year ? String(part.year) : "TBA",
                                  part.rating > 0
                                    ? `TMDB ${part.rating.toFixed(1)}`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            </div>

                            <div className="cinema-sugg-part-end">
                              {saved ? (
                                <span className="cinema-sugg-saved-pill">
                                  <HugeiconsIcon
                                    icon={Tick02Icon}
                                    strokeWidth={2.2}
                                    size={10}
                                  />
                                  {saved.status}
                                </span>
                              ) : !isCurrent ? (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  disabled={saving}
                                  onClick={() =>
                                    void handleQuickWatchlist(part)
                                  }
                                >
                                  + Watchlist
                                </Button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}

                  {payload.franchise.aiSpinOffs.length > 0 ? (
                    <div className="cinema-sugg-subblock">
                      <p className="cinema-sugg-sublabel">
                        Spin-offs, prequels &amp; companion entries
                      </p>
                      <div className="cinema-sugg-grid">
                        {payload.franchise.aiSpinOffs.map((item, idx) =>
                          renderScreenSuggestionCard(item, idx),
                        )}
                      </div>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* 2. Curated Related Movies & Series */}
              {payload.relatedScreen.length > 0 ? (
                <section
                  className="cinema-sugg-section"
                  aria-label="Related movies and series"
                >
                  <header className="cinema-sugg-sec-head">
                    <HugeiconsIcon
                      icon={Film02Icon}
                      strokeWidth={1.9}
                      size={14}
                    />
                    <h3>Related films &amp; series</h3>
                    <span className="cinema-sugg-count tabular-nums">
                      {payload.relatedScreen.length}
                    </span>
                  </header>

                  <div className="cinema-sugg-grid">
                    {payload.relatedScreen.map((item, idx) =>
                      renderScreenSuggestionCard(item, idx),
                    )}
                  </div>
                </section>
              ) : null}

              {/* 3. Beyond Screen (Source material, score, documentaries, games) */}
              {payload.beyondScreen.length > 0 ? (
                <section
                  className="cinema-sugg-section"
                  aria-label="Source material and related works"
                >
                  <header className="cinema-sugg-sec-head">
                    <HugeiconsIcon
                      icon={BookOpen01Icon}
                      strokeWidth={1.9}
                      size={14}
                    />
                    <h3>Source material &amp; beyond screen</h3>
                  </header>

                  <div className="cinema-sugg-beyond-list">
                    {payload.beyondScreen.map((item, idx) => (
                      <div
                        key={`${item.title}-${idx}`}
                        className="cinema-sugg-beyond-item"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="cinema-sugg-top">
                            <span className="cinema-sugg-tag">
                              {BEYOND_LABELS[item.kind] ?? item.kind}
                            </span>
                            {item.creator ? (
                              <span className="cinema-sugg-creator">
                                {item.creator}
                              </span>
                            ) : null}
                          </div>
                          <p className="cinema-sugg-beyond-title">
                            {item.title}
                          </p>
                          <p className="cinema-sugg-reason">{item.reason}</p>
                        </div>

                        <a
                          href={`https://duckduckgo.com/?q=${encodeURIComponent(item.searchQuery)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="cinema-link-btn shrink-0"
                        >
                          Look up
                          <HugeiconsIcon
                            icon={LinkSquare02Icon}
                            strokeWidth={2}
                            size={11}
                          />
                        </a>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}
        </DialogPanel>

        <DialogFooter className="items-center justify-between gap-3 py-3 sm:justify-between">
          <span className="cinema-sugg-token-pill cinema-mono tabular-nums">
            {meta
              ? meta.cached
                ? `Cached (${meta.cacheSource}) · 0 live tok · ${meta.model}`
                : `${meta.usage.promptTokens} in · ${meta.usage.completionTokens} out · ${meta.usage.totalTokens} tok · ${meta.model}`
              : payload && !payload.aiConfigured
                ? "TMDB mode · 0 AI tokens"
                : "UnoRouter :free"}
          </span>
          <DialogClose render={<Button size="xs" variant="outline" />}>
            Close
          </DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
