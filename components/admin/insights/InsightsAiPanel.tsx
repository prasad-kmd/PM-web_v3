"use client";

import {
  BookOpen01Icon,
  Copy01Icon,
  DocumentValidationIcon,
  InformationCircleIcon,
  Mail01Icon,
  RefreshIcon,
  Settings02Icon,
  SparklesIcon,
  Tag01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  CmsEntryAuditResult,
  InsightsBriefResult,
} from "@/lib/admin/ai-tools";
import type { AiStatusSummary } from "@/lib/ai/types";
import { CONTENT_META, type ContentType } from "@/lib/content-types";
import type {
  InsightsCollectionFilter,
  InsightsRange,
} from "@/lib/engagement/types";
import type { SearchEntry, SearchIndexResponse } from "@/lib/search-score";

export function InsightsAiPanel({
  range,
  collection,
  readershipConfigured,
}: {
  range: InsightsRange;
  collection: InsightsCollectionFilter;
  readershipConfigured: boolean;
}) {
  const [aiStatus, setAiStatus] = useState<AiStatusSummary | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);

  // 1. Readership Brief state
  const [briefBusy, setBriefBusy] = useState(false);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [brief, setBrief] = useState<InsightsBriefResult | null>(null);

  // 2. CMS Entry Auditor state
  const [entries, setEntries] = useState<SearchEntry[]>([]);
  const [selectedEntryKey, setSelectedEntryKey] = useState<string>("");
  const [auditBusy, setAuditBusy] = useState(false);
  const [auditResult, setAuditResult] = useState<CmsEntryAuditResult | null>(
    null,
  );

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
      // Ignore transient network hiccups.
    }
  }, []);

  useEffect(() => {
    void loadAiStatus(true);
    fetch("/api/search-index")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: SearchIndexResponse | null) => {
        if (data && Array.isArray(data.entries) && data.entries.length > 0) {
          setEntries(data.entries);
          setSelectedEntryKey(
            (prev) => prev || `${data.entries[0].type}:${data.entries[0].slug}`,
          );
        }
      })
      .catch(() => {});
  }, [loadAiStatus]);

  const entrySelectItems = useMemo(
    () =>
      entries.map((entry) => ({
        value: `${entry.type}:${entry.slug}`,
        label: `${CONTENT_META[entry.type].label} · ${entry.title}`,
      })),
    [entries],
  );

  const freeModelItems = useMemo(() => {
    const ids = new Set<string>(aiStatus?.activeChain ?? []);
    for (const id of aiStatus?.discoveredFreeModels ?? []) {
      ids.add(id);
    }
    return [...ids].map((id) => ({ value: id, label: id }));
  }, [aiStatus?.activeChain, aiStatus?.discoveredFreeModels]);

  const copyText = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied.`);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  };

  const handleRunBrief = async (options: {
    sendToTelegram?: boolean;
    bypassCache?: boolean;
  }) => {
    if (options.sendToTelegram) setTelegramBusy(true);
    else setBriefBusy(true);

    try {
      const res = await fetch("/api/admin/ai/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tool: "insights_brief",
          range,
          collection,
          sendToTelegram: options.sendToTelegram,
          bypassCache: options.bypassCache,
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | (InsightsBriefResult & { error?: string })
        | null;
      if (!res.ok || !json || typeof json.summary !== "string") {
        toast.error(json?.error ?? "Could not generate readership brief.");
        return;
      }
      setBrief(json);
      void loadAiStatus(false);
      if (options.sendToTelegram) {
        if (json.telegramSent) {
          toast.success("Readership brief dispatched to Telegram.");
        } else {
          toast.error(
            json.telegramConfigured
              ? "Telegram rejected the message."
              : "TELEGRAM_TOKEN / TELEGRAM_CHAT_ID is not configured.",
          );
        }
      }
    } catch {
      toast.error("Could not reach the AI brief endpoint.");
    } finally {
      setBriefBusy(false);
      setTelegramBusy(false);
    }
  };

  const handleRunAudit = async (bypassCache = false) => {
    if (!selectedEntryKey.includes(":")) {
      toast.error("Choose a published entry to audit.");
      return;
    }
    const [typeRaw, ...slugParts] = selectedEntryKey.split(":");
    const slug = slugParts.join(":");
    setAuditBusy(true);
    try {
      const res = await fetch("/api/admin/ai/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tool: "cms_audit",
          type: typeRaw as ContentType,
          slug,
          bypassCache,
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | (CmsEntryAuditResult & { error?: string })
        | null;
      if (!res.ok || !json || typeof json.metaDescription !== "string") {
        toast.error(json?.error ?? "Could not audit this entry.");
        return;
      }
      setAuditResult(json);
      void loadAiStatus(false);
    } catch {
      toast.error("Could not reach the CMS audit endpoint.");
    } finally {
      setAuditBusy(false);
    }
  };

  const handleSwitchModel = async (model: string) => {
    setStatusBusy(true);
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
        toast.error(json?.error ?? "Could not update preferred free model.");
        return;
      }
      setAiStatus(json.status);
      toast.success(`Preferred model set to ${model}`);
    } catch {
      toast.error("Could not update preferred model.");
    } finally {
      setStatusBusy(false);
    }
  };

  const handlePurgeCache = async () => {
    setStatusBusy(true);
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
        toast.error(json?.error ?? "Could not clear AI cache.");
        return;
      }
      if (json?.status) setAiStatus(json.status);
      toast.success("Cleared cached AI responses.");
    } catch {
      toast.error("Could not clear AI cache.");
    } finally {
      setStatusBusy(false);
    }
  };

  return (
    <div className="insights-tab-stack">
      {aiStatus && !aiStatus.configured ? (
        <div className="flex items-start gap-2.5 rounded-[10px] border bg-muted/50 p-3 text-xs text-muted-foreground">
          <HugeiconsIcon
            icon={InformationCircleIcon}
            strokeWidth={2}
            size={15}
            className="mt-0.5 shrink-0 text-foreground"
          />
          <div>
            <p className="font-medium text-foreground">
              UnoRouter AI is not configured yet
            </p>
            <p className="mt-0.5 leading-relaxed">
              Add <code className="font-mono">UNOROUTER_API_KEY</code> to{" "}
              <code className="font-mono">.env.local</code> to activate free
              executive briefs and Notion SEO/glossary audits. Only{" "}
              <code className="font-mono">:free</code> models are permitted.
            </p>
          </div>
        </div>
      ) : null}

      {/* 1. Executive Readership Brief + Telegram Dispatch */}
      <section className="invoice-section-card insights-card">
        <div className="invoice-section-head insights-card-head">
          <div>
            <h3 className="flex items-center gap-1.5">
              <HugeiconsIcon icon={SparklesIcon} strokeWidth={2} size={14} />
              <span>Executive readership brief</span>
            </h3>
            <p>
              Summarizes {range.toUpperCase()} readership signals and next
              publishing opportunities ({collection === "all" ? "all collections" : collection})
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              disabled={!readershipConfigured || telegramBusy}
              loading={briefBusy}
              onClick={() =>
                void handleRunBrief({ bypassCache: Boolean(brief) })
              }
            >
              <HugeiconsIcon icon={RefreshIcon} strokeWidth={2} size={12} />
              <span>{brief ? "Regenerate" : "Generate brief"}</span>
            </Button>

            <Button
              size="xs"
              variant="ghost"
              disabled={!readershipConfigured || briefBusy}
              loading={telegramBusy}
              onClick={() => void handleRunBrief({ sendToTelegram: true })}
              title="Send brief to TELEGRAM_TOPIC_SYSTEM"
            >
              <HugeiconsIcon icon={Mail01Icon} strokeWidth={2} size={12} />
              <span>Send to Telegram</span>
            </Button>
          </div>
        </div>

        {!readershipConfigured ? (
          <div className="insights-empty-box">
            Configure Firebase RTDB readership storage to generate readership
            briefs.
          </div>
        ) : brief ? (
          <div className="mt-3 flex flex-col gap-3 text-xs">
            <p className="rounded-[10px] border bg-muted/40 p-3 text-[13px] leading-relaxed text-foreground">
              {brief.summary}
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-[10px] border bg-card p-3">
                <p className="mb-2 font-medium text-foreground text-xs">
                  Key readership signals
                </p>
                <ul className="grid gap-1.5 text-muted-foreground leading-relaxed">
                  {brief.highlights.map((item) => (
                    <li key={item} className="flex gap-2">
                      <span aria-hidden className="text-foreground">
                        •
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-[10px] border bg-card p-3">
                <p className="mb-2 font-medium text-foreground text-xs">
                  Suggested follow-ups
                </p>
                <ul className="grid gap-1.5 text-muted-foreground leading-relaxed">
                  {brief.nextActions.map((item) => (
                    <li key={item} className="flex gap-2">
                      <span aria-hidden className="text-foreground">
                        →
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="font-mono tabular-nums">
                {brief.meta.cached
                  ? `Cached (${brief.meta.cacheSource}) · 0 live tok · ${brief.meta.model}`
                  : `${brief.meta.usage.promptTokens} in · ${brief.meta.usage.completionTokens} out · ${brief.meta.usage.totalTokens} tok · ${brief.meta.model}`}
              </span>
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  void copyText(
                    "Brief",
                    `${brief.summary}\n\n${brief.highlights.map((h) => `- ${h}`).join("\n")}`,
                  )
                }
              >
                <HugeiconsIcon icon={Copy01Icon} strokeWidth={2} size={11} />
                Copy brief
              </Button>
            </div>
          </div>
        ) : (
          <div className="insights-empty-box">
            Click Generate brief to synthesize top entries, referrers, and
            content momentum (~200 input tokens).
          </div>
        )}
      </section>

      {/* 2. CMS Entry SEO, Taxonomy & Glossary Gap Auditor */}
      <section className="invoice-section-card insights-card">
        <div className="invoice-section-head insights-card-head">
          <div>
            <h3 className="flex items-center gap-1.5">
              <HugeiconsIcon
                icon={DocumentValidationIcon}
                strokeWidth={2}
                size={14}
              />
              <span>CMS SEO, taxonomy &amp; glossary auditor</span>
            </h3>
            <p>
              Audits any published Notion entry against your live site taxonomy
              and detects missing Glossary terms
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {entrySelectItems.length > 0 ? (
              <Select
                items={entrySelectItems}
                value={selectedEntryKey}
                onValueChange={(val) => {
                  if (typeof val === "string") setSelectedEntryKey(val);
                }}
              >
                <SelectTrigger className="h-7 max-w-64 min-w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {entrySelectItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}

            <Button
              size="xs"
              variant="outline"
              disabled={!selectedEntryKey}
              loading={auditBusy}
              onClick={() => void handleRunAudit(Boolean(auditResult))}
            >
              <span>{auditResult ? "Re-audit" : "Audit entry"}</span>
            </Button>
          </div>
        </div>

        {auditResult ? (
          <div className="mt-3 flex flex-col gap-3 text-xs">
            <div className="rounded-[10px] border bg-card p-3">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">
                  Suggested SEO meta description (
                  {auditResult.metaDescription.length} chars)
                </span>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    void copyText(
                      "Meta description",
                      auditResult.metaDescription,
                    )
                  }
                >
                  <HugeiconsIcon icon={Copy01Icon} strokeWidth={2} size={11} />
                  Copy
                </Button>
              </div>
              <p className="leading-relaxed text-foreground">
                {auditResult.metaDescription}
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-[10px] border bg-card p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-medium text-foreground">
                    <HugeiconsIcon icon={Tag01Icon} strokeWidth={2} size={12} />
                    Aligned categories &amp; tags
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() =>
                      void copyText(
                        "Tags",
                        [
                          ...auditResult.suggestedCategories,
                          ...auditResult.suggestedTags,
                        ].join(", "),
                      )
                    }
                  >
                    Copy
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {auditResult.suggestedCategories.map((cat) => (
                    <span
                      key={`cat-${cat}`}
                      className="rounded-md border bg-muted px-2 py-0.5 font-medium text-[11px] text-foreground"
                    >
                      {cat}
                    </span>
                  ))}
                  {auditResult.suggestedTags.map((tag) => (
                    <span
                      key={`tag-${tag}`}
                      className="rounded-md border px-2 py-0.5 text-[11px] text-muted-foreground"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              </div>

              <div className="rounded-[10px] border bg-card p-3">
                <p className="mb-2 font-medium text-foreground">
                  Editorial &amp; structure notes
                </p>
                {auditResult.clarityNotes.length > 0 ? (
                  <ul className="grid gap-1.5 text-muted-foreground leading-relaxed">
                    {auditResult.clarityNotes.map((note) => (
                      <li key={note}>• {note}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">
                    No structural issues flagged.
                  </p>
                )}
              </div>
            </div>

            {auditResult.glossaryCandidates.length > 0 ? (
              <div className="rounded-[10px] border bg-card p-3">
                <p className="mb-2 flex items-center gap-1.5 font-medium text-foreground">
                  <HugeiconsIcon
                    icon={BookOpen01Icon}
                    strokeWidth={2}
                    size={13}
                  />
                  Missing Glossary candidates (ready for Notion)
                </p>
                <div className="grid gap-2">
                  {auditResult.glossaryCandidates.map((cand) => (
                    <div
                      key={cand.term}
                      className="flex items-start justify-between gap-3 rounded-md border bg-muted/35 p-2.5"
                    >
                      <div>
                        <p className="font-medium text-foreground">
                          {cand.term}
                        </p>
                        <p className="mt-0.5 leading-relaxed text-muted-foreground">
                          {cand.definition}
                        </p>
                      </div>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() =>
                          void copyText(
                            cand.term,
                            `${cand.term}: ${cand.definition}`,
                          )
                        }
                      >
                        <HugeiconsIcon
                          icon={Copy01Icon}
                          strokeWidth={2}
                          size={11}
                        />
                        Copy
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {auditResult.meta.cached
                ? `Cached (${auditResult.meta.cacheSource}) · 0 live tok · ${auditResult.meta.model}`
                : `${auditResult.meta.usage.promptTokens} in · ${auditResult.meta.usage.completionTokens} out · ${auditResult.meta.usage.totalTokens} tok · ${auditResult.meta.model}`}
            </span>
          </div>
        ) : (
          <div className="insights-empty-box">
            {entries.length === 0
              ? "No published Notion entries indexed yet."
              : "Pick a published entry above and click Audit entry."}
          </div>
        )}
      </section>

      {/* 3. UnoRouter :free Quota, Model Switcher & Cache Console */}
      {aiStatus ? (
        <section className="invoice-section-card insights-card">
          <div className="invoice-section-head insights-card-head">
            <div>
              <h3 className="flex items-center gap-1.5">
                <HugeiconsIcon
                  icon={Settings02Icon}
                  strokeWidth={2}
                  size={14}
                />
                <span>UnoRouter :free quota &amp; model router</span>
              </h3>
              <p>
                Strict :free model enforcement · automatic 429/503 failover ·{" "}
                {aiStatus.storageMode === "rtdb"
                  ? "Firebase RTDB + memory cache"
                  : "session memory cache"}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {freeModelItems.length > 0 ? (
                <Select
                  items={freeModelItems}
                  value={aiStatus.preferredModel}
                  onValueChange={(val) => {
                    if (typeof val === "string") void handleSwitchModel(val);
                  }}
                >
                  <SelectTrigger className="h-7 min-w-48">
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

              <Button
                size="xs"
                variant="outline"
                disabled={statusBusy}
                onClick={() => void handlePurgeCache()}
              >
                Clear AI cache
              </Button>
            </div>
          </div>

          <div className="mt-3 grid gap-2.5 sm:grid-cols-3 tabular-nums">
            <div className="rounded-[10px] border bg-card p-3">
              <span className="text-[11px] text-muted-foreground">
                Cache hits / total calls
              </span>
              <p className="mt-0.5 font-semibold text-base text-foreground">
                {aiStatus.ledger.cacheHits} / {aiStatus.ledger.totalRequests}
              </p>
            </div>
            <div className="rounded-[10px] border bg-card p-3">
              <span className="text-[11px] text-muted-foreground">
                Prompt / completion tokens
              </span>
              <p className="mt-0.5 font-mono font-semibold text-sm text-foreground">
                {aiStatus.ledger.promptTokens.toLocaleString("en-US")} in ·{" "}
                {aiStatus.ledger.completionTokens.toLocaleString("en-US")} out
              </p>
            </div>
            <div className="rounded-[10px] border bg-card p-3">
              <span className="text-[11px] text-muted-foreground">
                Active :free fallback chain
              </span>
              <p className="mt-0.5 truncate font-mono text-xs text-foreground">
                {aiStatus.models
                  .map((m) =>
                    m.coolingDown
                      ? `${m.id} (${m.cooldownRemainingSec}s)`
                      : m.id,
                  )
                  .join(" → ")}
              </p>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
