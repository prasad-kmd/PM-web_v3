"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { useCinemaLibrary } from "@/components/admin/cinema/store/LibraryProvider";
import { invalidateCinemaCache } from "@/components/admin/cinema/store/use-cinema-fetch";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AiStatusSummary } from "@/lib/ai/types";
import {
  CINEMA_LANGUAGE_OPTIONS,
  CINEMA_PLAYBACK_PROVIDERS,
  CINEMA_REGION_OPTIONS,
  cinemaLanguageLabel,
  cinemaRegionLabel,
} from "@/lib/cinema/config";
import type { CinemaPrefs } from "@/lib/cinema/types";

const PROVIDER_ITEMS = CINEMA_PLAYBACK_PROVIDERS.map((provider) => ({
  value: provider.id,
  label: provider.label,
}));

const DENSITY_ITEMS: { value: CinemaPrefs["posterDensity"]; label: string }[] =
  [
    { value: "comfortable", label: "Comfortable" },
    { value: "compact", label: "Compact" },
  ];

const REGION_ITEMS = CINEMA_REGION_OPTIONS.map((option) => ({
  value: option.value,
  label: option.label,
}));

const LANGUAGE_ITEMS = CINEMA_LANGUAGE_OPTIONS.map((option) => ({
  value: option.value,
  label: option.label,
}));

const SETTINGS_MODE_COPY = {
  page: "Notion page",
  database: "Library database",
  session: "This session only",
} as const;

/**
 * Settings.
 *
 * Values are written to a Notion **page** (`NOTION_CINEMA_SETTINGS_PAGE_ID`) as
 * one JSON code block; if that page is not configured the studio falls back to
 * the `__cinema_prefs` row in the library database, then to this process. The
 * region and language below are not cosmetic — they change TMDB's language,
 * certification region and "where to watch" feed for every screen.
 */
export function SettingsView() {
  const {
    prefs,
    setPrefs,
    storageMode,
    settingsMode,
    settingsNotice,
    entries,
    saving,
    reload,
  } = useCinemaLibrary();

  const [aiStatus, setAiStatus] = useState<AiStatusSummary | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

  const loadAiStatus = useCallback(async (discover = false) => {
    try {
      const res = await fetch(
        `/api/admin/ai/status${discover ? "?discover=1" : ""}`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const json = (await res.json()) as AiStatusSummary;
      setAiStatus(json);
    } catch {
      // Quietly omit if offline.
    }
  }, []);

  useEffect(() => {
    void loadAiStatus(true);
  }, [loadAiStatus]);

  const freeModelItems = useMemo(() => {
    const ids = new Set<string>(aiStatus?.activeChain ?? []);
    for (const id of aiStatus?.discoveredFreeModels ?? []) {
      ids.add(id);
    }
    return [...ids].map((id) => ({ value: id, label: id }));
  }, [aiStatus?.activeChain, aiStatus?.discoveredFreeModels]);

  const handleSelectAiModel = async (model: string) => {
    setAiBusy(true);
    try {
      const res = await fetch("/api/admin/ai/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_preferred_model", model }),
      });
      const json = (await res.json().catch(() => null)) as {
        status?: AiStatusSummary;
        error?: string;
      } | null;
      if (!res.ok || !json?.status) {
        toast.error(json?.error ?? "Could not switch preferred free model.");
        return;
      }
      setAiStatus(json.status);
      toast.success(`Preferred free model set to ${model}`);
    } catch {
      toast.error("Could not update AI model preference.");
    } finally {
      setAiBusy(false);
    }
  };

  const handlePurgeAiCache = async () => {
    setAiBusy(true);
    try {
      const res = await fetch("/api/admin/ai/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "purge_cache" }),
      });
      const json = (await res.json().catch(() => null)) as {
        status?: AiStatusSummary;
        error?: string;
      } | null;
      if (!res.ok) {
        toast.error(json?.error ?? "Could not purge AI cache.");
        return;
      }
      invalidateCinemaCache("/api/cinema/suggestions");
      if (json?.status) setAiStatus(json.status);
      toast.success("AI response cache cleared.");
    } catch {
      toast.error("Could not purge AI cache.");
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className="cinema-scroll">
      <header className="cinema-library-head">
        <div>
          <h2 className="cinema-page-title">Settings</h2>
          <p className="cinema-page-sub">
            {entries.length} library rows · settings in{" "}
            {SETTINGS_MODE_COPY[settingsMode]}
          </p>
        </div>
        <Button size="xs" variant="outline" onClick={reload} disabled={saving}>
          Reload library
        </Button>
      </header>

      {settingsNotice ? (
        <p className="cinema-panel-hint">{settingsNotice}</p>
      ) : null}

      <section
        className="cinema-settings-group"
        aria-label="Region and language"
      >
        <h3 className="cinema-rail-title">Region &amp; language</h3>

        <div className="cinema-setting-row">
          <div className="cinema-setting-copy">
            <p className="cinema-setting-title">Region</p>
            <p className="cinema-setting-body">
              Sets the release-date region, the certificate (MPAA, BBFC, CBFC…)
              and the “where to watch” feed. Currently{" "}
              {cinemaRegionLabel(prefs.region)}.
            </p>
          </div>
          <Select
            items={REGION_ITEMS}
            value={prefs.region}
            onValueChange={(value) => {
              if (typeof value !== "string") return;
              void setPrefs({ ...prefs, region: value });
            }}
          >
            <SelectTrigger className="min-w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {REGION_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>

        <div className="cinema-setting-row">
          <div className="cinema-setting-copy">
            <p className="cinema-setting-title">Language</p>
            <p className="cinema-setting-body">
              Passed to TMDB as the `language` parameter, so titles, synopses
              and posters come back translated when a translation exists.
              Currently {cinemaLanguageLabel(prefs.language)}.
            </p>
          </div>
          <Select
            items={LANGUAGE_ITEMS}
            value={prefs.language}
            onValueChange={(value) => {
              if (typeof value !== "string") return;
              void setPrefs({ ...prefs, language: value });
            }}
          >
            <SelectTrigger className="min-w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {LANGUAGE_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>

        <p className="cinema-panel-hint">
          Changing either clears this tab&apos;s cached responses, so the next
          screen is fetched in the new locale.
        </p>
      </section>

      <section className="cinema-settings-group" aria-label="Playback">
        <h3 className="cinema-rail-title">Playback</h3>
        <div className="cinema-setting-row">
          <div className="cinema-setting-copy">
            <p className="cinema-setting-title">Starting provider</p>
            <p className="cinema-setting-body">
              The player always tries this one first. Reachability is probed
              server-side and cached for five minutes; the rest of the chain
              stays behind it.
            </p>
          </div>
          <Select
            items={PROVIDER_ITEMS}
            value={prefs.defaultProviderId}
            onValueChange={(value) => {
              if (typeof value !== "string") return;
              void setPrefs({ ...prefs, defaultProviderId: value });
            }}
          >
            <SelectTrigger className="min-w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {PROVIDER_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      </section>

      <section className="cinema-settings-group" aria-label="Appearance">
        <h3 className="cinema-rail-title">Appearance</h3>
        <div className="cinema-setting-row">
          <div className="cinema-setting-copy">
            <p className="cinema-setting-title">Poster density</p>
            <p className="cinema-setting-body">
              Compact shrinks rail tiles so more of a shelf fits in one window.
            </p>
          </div>
          <div
            className="cinema-filter-chips"
            role="group"
            aria-label="Poster density"
          >
            {DENSITY_ITEMS.map((item) => (
              <button
                key={item.value}
                type="button"
                onClick={() =>
                  void setPrefs({ ...prefs, posterDensity: item.value })
                }
                className={`cinema-filter-chip${
                  prefs.posterDensity === item.value ? " is-active" : ""
                }`}
                aria-pressed={prefs.posterDensity === item.value}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="cinema-settings-group" aria-label="Storage">
        <h3 className="cinema-rail-title">Storage</h3>
        <div className="cinema-stage-facts">
          <div>
            <dt>Settings</dt>
            <dd>{SETTINGS_MODE_COPY[settingsMode]}</dd>
          </div>
          <div>
            <dt>Library</dt>
            <dd>
              {storageMode === "cloud" ? "Notion database" : "Session only"}
            </dd>
          </div>
          <div>
            <dt>Integration</dt>
            <dd>Shared NOTION_API_KEY</dd>
          </div>
          <div>
            <dt>Variables</dt>
            <dd>NOTION_CINEMA_SETTINGS_PAGE_ID · NOTION_CINEMA_FAVORITES_ID</dd>
          </div>
        </div>
        <p className="cinema-panel-hint">
          Settings are one JSON block on the settings page, rewritten in place.
          Library rows use a lossless JSON payload plus visible columns, so the
          databases stay readable inside Notion without the app.
        </p>
      </section>

      <section
        className="cinema-settings-group"
        aria-label="AI Copilot and free token quota"
      >
        <h3 className="cinema-rail-title">AI Copilot (UnoRouter :free)</h3>

        <div className="cinema-setting-row">
          <div className="cinema-setting-copy">
            <p className="cinema-setting-title">Preferred free model</p>
            <p className="cinema-setting-body">
              Only `:free` models are accepted so owner tools never spend paid
              credits. If the primary model hits its ~1 req/min cap, the router
              fails over across the `:free` fallback chain automatically.
            </p>
          </div>

          {aiStatus && freeModelItems.length > 0 ? (
            <Select
              items={freeModelItems}
              value={aiStatus.preferredModel}
              onValueChange={(value) => {
                if (typeof value === "string") {
                  void handleSelectAiModel(value);
                }
              }}
            >
              <SelectTrigger className="min-w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {freeModelItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
        </div>

        {aiStatus ? (
          <>
            <div className="cinema-ai-ledger-grid tabular-nums">
              <div className="cinema-ai-stat-box">
                <span>AI status</span>
                <strong>
                  {aiStatus.configured ? "Ready (:free)" : "Unconfigured"}
                </strong>
              </div>
              <div className="cinema-ai-stat-box">
                <span>Cache hits / requests</span>
                <strong>
                  {aiStatus.ledger.cacheHits} / {aiStatus.ledger.totalRequests}
                </strong>
              </div>
              <div className="cinema-ai-stat-box">
                <span>Live tokens used</span>
                <strong>
                  {aiStatus.ledger.totalTokens.toLocaleString("en-US")}
                </strong>
              </div>
            </div>

            <div className="cinema-stage-facts">
              <div>
                <dt>Cache backend</dt>
                <dd>
                  {aiStatus.storageMode === "rtdb"
                    ? "Firebase RTDB + memory LRU"
                    : "Session memory LRU"}
                </dd>
              </div>
              <div>
                <dt>Prompt / completion</dt>
                <dd className="cinema-mono">
                  {aiStatus.ledger.promptTokens.toLocaleString("en-US")} in ·{" "}
                  {aiStatus.ledger.completionTokens.toLocaleString("en-US")} out
                </dd>
              </div>
              <div>
                <dt>Fallback chain</dt>
                <dd className="cinema-mono">
                  {aiStatus.models
                    .map((m) =>
                      m.coolingDown
                        ? `${m.id} (${m.cooldownRemainingSec}s)`
                        : m.id,
                    )
                    .join(" → ")}
                </dd>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={aiBusy}
                onClick={() => void handlePurgeAiCache()}
              >
                Clear AI cache
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={aiBusy}
                onClick={() => void loadAiStatus(true)}
              >
                Refresh quota
              </Button>
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
