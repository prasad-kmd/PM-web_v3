"use client";

import {
  Bookmark01Icon,
  BookmarkCheck01Icon,
  InformationCircleIcon,
  RefreshIcon,
  SparklesIcon,
  StarIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useState } from "react";

import { useCinemaLibrary } from "@/components/admin/cinema/store/LibraryProvider";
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
import type { CinemaTitle, CinemaTonightPayload } from "@/lib/cinema/types";

const MOOD_PRESETS = [
  { id: "sharp & gripping", label: "Sharp & gripping" },
  { id: "calm & atmospheric", label: "Calm & atmospheric" },
  { id: "light & effortless", label: "Light & effortless" },
  { id: "mind-bending sci-fi", label: "Mind-bending" },
] as const;

const RUNTIME_PRESETS: readonly { value: number | null; label: string }[] = [
  { value: null, label: "Any length" },
  { value: 105, label: "Under 1h 45m" },
  { value: 135, label: "Under 2h 15m" },
] as const;

export function TonightPickDialog({
  open,
  onOpenChange,
  onSelectTitle,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  onSelectTitle: (target: CinemaTitle) => void;
}) {
  const { byTitleKey, save, saving } = useCinemaLibrary();
  const [mood, setMood] = useState<string>(MOOD_PRESETS[0].id);
  const [maxMinutes, setMaxMinutes] = useState<number | null>(null);
  const [pool, setPool] = useState<"watchlist" | "discover">("watchlist");
  const [loading, setLoading] = useState(false);
  const [payload, setPayload] = useState<CinemaTonightPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchPicks = useCallback(
    async (refresh = false, signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ mood, pool });
        if (maxMinutes) params.set("maxMinutes", String(maxMinutes));
        if (refresh) params.set("refresh", "1");

        const res = await fetch(`/api/cinema/tonight?${params.toString()}`, {
          cache: "no-store",
          signal,
        });
        const json = (await res.json().catch(() => null)) as
          | (CinemaTonightPayload & { error?: string })
          | null;
        if (!res.ok || !json) {
          setError(json?.error ?? `Request failed (${res.status}).`);
          return;
        }
        setPayload(json);
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        setError("Could not reach the studio concierge.");
      } finally {
        setLoading(false);
      }
    },
    [maxMinutes, mood, pool],
  );

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void fetchPicks(false, controller.signal);
    return () => controller.abort();
  }, [fetchPicks, open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-2xl rounded-[10px]">
        <DialogHeader className="pb-3">
          <div className="cinema-sugg-head-row">
            <span className="cinema-sugg-head-glyph" aria-hidden>
              <HugeiconsIcon icon={SparklesIcon} strokeWidth={1.9} size={15} />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle className="font-medium text-[15px] leading-snug">
                Tonight&apos;s pick
              </DialogTitle>
              <DialogDescription className="text-xs">
                Shortlist 3 contenders from your Notion Watchlist or discover
                something fresh.
              </DialogDescription>
            </div>
          </div>

          <div className="cinema-sugg-stack mt-2 gap-2">
            <div className="cinema-sugg-toolbar">
              <div
                className="cinema-filter-chips"
                role="group"
                aria-label="Source pool"
              >
                <button
                  type="button"
                  className={`cinema-filter-chip${pool === "watchlist" ? " is-active" : ""}`}
                  onClick={() => setPool("watchlist")}
                  disabled={loading}
                >
                  From Watchlist
                </button>
                <button
                  type="button"
                  className={`cinema-filter-chip${pool === "discover" ? " is-active" : ""}`}
                  onClick={() => setPool("discover")}
                  disabled={loading}
                >
                  Discover new
                </button>
              </div>

              <div
                className="cinema-filter-chips"
                role="group"
                aria-label="Max runtime"
              >
                {RUNTIME_PRESETS.map((rt) => (
                  <button
                    key={String(rt.value)}
                    type="button"
                    className={`cinema-filter-chip${maxMinutes === rt.value ? " is-active" : ""}`}
                    onClick={() => setMaxMinutes(rt.value)}
                    disabled={loading}
                  >
                    {rt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="cinema-sugg-toolbar mt-0">
              <div
                className="cinema-filter-chips"
                role="group"
                aria-label="Mood"
              >
                {MOOD_PRESETS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`cinema-filter-chip${mood === item.id ? " is-active" : ""}`}
                    onClick={() => setMood(item.id)}
                    disabled={loading}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <Button
                size="xs"
                variant="ghost"
                disabled={loading}
                onClick={() => void fetchPicks(true)}
              >
                <HugeiconsIcon
                  icon={RefreshIcon}
                  strokeWidth={2}
                  size={12}
                  className={loading ? "animate-spin" : undefined}
                />
                Shuffle
              </Button>
            </div>
          </div>
        </DialogHeader>

        <DialogPanel className="max-h-[60vh] pt-1 pb-4">
          {loading ? (
            <div className="cinema-sugg-stack">
              {Array.from({ length: 3 }, (_, idx) => (
                <Skeleton key={idx} className="h-28 w-full rounded-[10px]" />
              ))}
            </div>
          ) : error ? (
            <div className="cinema-sugg-banner" role="alert">
              <HugeiconsIcon
                icon={InformationCircleIcon}
                strokeWidth={2}
                size={15}
              />
              <p className="flex-1">{error}</p>
              <Button
                size="xs"
                variant="outline"
                onClick={() => void fetchPicks(false)}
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

              {payload.note ? (
                <p className="cinema-sugg-lead">{payload.note}</p>
              ) : null}

              <div className="cinema-sugg-beyond-list">
                {payload.picks.map((pick, idx) => {
                  const resolved = pick.resolved;
                  const poster = resolved
                    ? tmdbPosterUrl(resolved.posterPath, "w185")
                    : null;
                  const saved = resolved
                    ? byTitleKey.get(resolved.key)
                    : undefined;

                  return (
                    <article
                      key={`${pick.title}-${idx}`}
                      className="cinema-sugg-card"
                    >
                      <div className="cinema-sugg-poster">
                        {poster ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={poster}
                            alt=""
                            width={72}
                            height={108}
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <span className="cinema-card-blank" aria-hidden>
                            {pick.title.slice(0, 1)}
                          </span>
                        )}
                      </div>

                      <div className="cinema-sugg-copy">
                        <div className="cinema-sugg-top">
                          <span className="cinema-sugg-tag">{pick.fitTag}</span>
                          {resolved && resolved.rating > 0 ? (
                            <span className="cinema-sugg-rating tabular-nums">
                              <HugeiconsIcon
                                icon={StarIcon}
                                strokeWidth={2}
                                size={10}
                              />
                              {resolved.rating.toFixed(1)}
                            </span>
                          ) : null}
                        </div>

                        {resolved ? (
                          <button
                            type="button"
                            className="cinema-sugg-title-btn"
                            onClick={() => {
                              onOpenChange(false);
                              onSelectTitle(resolved);
                            }}
                          >
                            {resolved.title}
                          </button>
                        ) : (
                          <h4 className="cinema-sugg-title-plain">
                            {pick.title}
                          </h4>
                        )}

                        <p className="cinema-sugg-meta tabular-nums">
                          {[
                            pick.mediaType === "tv" ? "Series" : "Film",
                            pick.year ? String(pick.year) : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <p className="cinema-sugg-reason">{pick.pitch}</p>

                        {resolved ? (
                          <div className="cinema-sugg-actions">
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => {
                                onOpenChange(false);
                                onSelectTitle(resolved);
                              }}
                            >
                              Watch now
                            </Button>
                            {saved ? (
                              <span className="cinema-sugg-saved-pill">
                                <HugeiconsIcon
                                  icon={BookmarkCheck01Icon}
                                  strokeWidth={2}
                                  size={11}
                                />
                                {saved.status}
                              </span>
                            ) : (
                              <Button
                                size="xs"
                                variant="ghost"
                                disabled={saving}
                                onClick={() =>
                                  void save({
                                    titleKey: resolved.key,
                                    tmdbId: resolved.tmdbId,
                                    mediaType: resolved.mediaType,
                                    title: resolved.title,
                                    year: resolved.year,
                                    status: "Watchlist",
                                    posterPath: resolved.posterPath,
                                  })
                                }
                              >
                                <HugeiconsIcon
                                  icon={Bookmark01Icon}
                                  strokeWidth={2}
                                  size={11}
                                />
                                Watchlist
                              </Button>
                            )}
                          </div>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          ) : null}
        </DialogPanel>

        <DialogFooter className="items-center justify-between gap-3 py-3 sm:justify-between">
          <span className="cinema-sugg-token-pill cinema-mono tabular-nums">
            {payload?.meta
              ? payload.meta.cached
                ? `Cached (${payload.meta.cacheSource}) · 0 live tok`
                : `${payload.meta.usage.totalTokens} tok · ${payload.meta.model}`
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
