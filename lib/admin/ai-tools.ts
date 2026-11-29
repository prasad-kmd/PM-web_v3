import "server-only";
import { z } from "zod";
import { compactList, compactText } from "@/lib/ai/token-budget";
import { aiFail, type AiResult, type AiRunMeta } from "@/lib/ai/types";
import { runUnoRouterJson } from "@/lib/ai/unorouter";
import type { ContentType } from "@/lib/content-types";
import { getInsightsReport } from "@/lib/engagement/reads";
import type {
  InsightsCollectionFilter,
  InsightsRange,
} from "@/lib/engagement/types";
import {
  getContentDetail,
  getContentHeadings,
  getContentIndex,
  type NotionBlock,
} from "@/lib/notion-cms";
import type { OgAccentId, OgBackdropId, OgIconId } from "@/lib/og/custom-schema";
import { getTaxonomyIndex } from "@/lib/taxonomy";
import {
  escapeTelegramHtml,
  formatColomboTimestamp,
  isTelegramConfigured,
  sendTelegramMessage,
} from "@/lib/telegram";

/* -------------------------------------------------------------------------- */
/* 1. OG Image Studio — Smart Social Copy & Visual Preset                     */
/* -------------------------------------------------------------------------- */

const OG_BACKDROP_ENUM = z.enum([
  "bloom-blue",
  "bloom-coral",
  "bloom-violet",
  "bloom-teal",
  "bloom-indigo",
  "bloom-emerald",
  "bloom-slate",
  "obsidian",
  "daylight",
]);

const OG_ACCENT_ENUM = z.enum([
  "sky",
  "blue",
  "emerald",
  "violet",
  "amber",
  "rose",
  "indigo",
  "cyan",
]);

const OG_ICON_ENUM = z.enum([
  "pm",
  "none",
  "cpu",
  "code",
  "layers",
  "terminal",
  "sparkles",
  "compass",
  "wrench",
]);

const WireOgSchema = z.object({
  h: z.array(z.string().trim().min(4).max(90)).min(1).max(3),
  s: z.string().trim().min(4).max(180),
  k: z.string().trim().max(36).optional().default(""),
  t: z.array(z.string().trim().max(24)).max(4).optional().default([]),
  b: OG_BACKDROP_ENUM.optional().default("bloom-blue"),
  a: OG_ACCENT_ENUM.optional().default("sky"),
  i: OG_ICON_ENUM.optional().default("pm"),
});

export type OgCopySuggestion = {
  headlines: string[];
  subtitle: string;
  kicker: string;
  tags: string;
  backdrop: OgBackdropId;
  accent: OgAccentId;
  icon: OgIconId;
  meta: AiRunMeta;
};

export async function generateOgCopyAssist(options: {
  title: string;
  description?: string;
  category?: string;
  entryType?: string;
  bypassCache?: boolean;
}): Promise<AiResult<OgCopySuggestion>> {
  const cleanTitle = compactText(options.title, 140);
  if (!cleanTitle) {
    return aiFail("input_too_large", "Enter a working headline or select an entry first.");
  }

  const systemPrompt = [
    "You craft crisp technical Open Graph card copy. Reply ONLY with minified JSON:",
    '{"h":["<=54 char headline 1","<=54 char headline 2","<=54 char headline 3"],"s":"<=135 char specific subtitle","k":"<=24 char kicker","t":["Tag1","Tag2","Tag3"],"b":"bloom-blue|bloom-coral|bloom-violet|bloom-teal|bloom-indigo|bloom-emerald|bloom-slate|obsidian|daylight","a":"sky|blue|emerald|violet|amber|rose|indigo|cyan","i":"pm|cpu|code|layers|terminal|sparkles|compass|wrench"}',
    "No buzzwords, no exclamation marks, sentence case.",
  ].join("\n");

  const userPrompt = [
    `Title: ${cleanTitle}`,
    options.description
      ? `Summary: ${compactText(options.description, 200)}`
      : null,
    options.category ? `Category: ${compactText(options.category, 40)}` : null,
    options.entryType ? `Collection: ${compactText(options.entryType, 24)}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await runUnoRouterJson({
    task: "og_copy",
    cachePayload: {
      title: cleanTitle,
      desc: compactText(options.description, 160),
      cat: options.category ?? "",
    },
    systemPrompt,
    userPrompt,
    schema: WireOgSchema,
    bypassCache: options.bypassCache,
  });

  if (!res.ok) return res;

  return {
    ok: true,
    meta: res.meta,
    data: {
      headlines: res.data.h,
      subtitle: res.data.s,
      kicker: res.data.k,
      tags: res.data.t.join(", "),
      backdrop: res.data.b,
      accent: res.data.a,
      icon: res.data.i,
      meta: res.meta,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* 2. Invoice Studio — Scope Notes → Structured Line Items & Client Note      */
/* -------------------------------------------------------------------------- */

const WireInvoiceScopeSchema = z.object({
  i: z
    .array(
      z.object({
        d: z.string().trim().min(2).max(160),
        q: z.number().positive().max(10_000).optional().default(1),
        u: z.number().min(0).max(100_000_000).optional().default(0),
      }),
    )
    .min(1)
    .max(10),
  n: z.string().trim().max(280).optional().default(""),
});

export type InvoiceScopeSuggestion = {
  items: Array<{
    description: string;
    quantity: number;
    unitPrice: number;
  }>;
  clientNote: string;
  meta: AiRunMeta;
};

export async function parseInvoiceScopeAssist(options: {
  scopeNotes: string;
  currency: string;
  clientName?: string;
  bypassCache?: boolean;
}): Promise<AiResult<InvoiceScopeSuggestion>> {
  const notes = compactText(options.scopeNotes, 750);
  if (!notes) {
    return aiFail("input_too_large", "Paste rough scope bullets or deliverables first.");
  }

  const systemPrompt = [
    "Convert rough engineering/freelance scope notes into clean invoice line items. Reply ONLY with minified JSON:",
    '{"i":[{"d":"Clear professional deliverable description","q":1,"u":0}],"n":"1-2 sentence polite delivery/invoice note"}',
    "Extract explicit quantities/hours into q and explicit rates/prices into u (use 0 if no price was stated; never invent rates). Max 8 items.",
  ].join("\n");

  const userPrompt = [
    `Currency: ${compactText(options.currency, 8)}`,
    options.clientName ? `Client: ${compactText(options.clientName, 60)}` : null,
    `Scope: ${notes}`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await runUnoRouterJson({
    task: "invoice_scope",
    cachePayload: { currency: options.currency, notes },
    systemPrompt,
    userPrompt,
    schema: WireInvoiceScopeSchema,
    bypassCache: options.bypassCache,
  });

  if (!res.ok) return res;

  return {
    ok: true,
    meta: res.meta,
    data: {
      items: res.data.i.map((row) => ({
        description: row.d,
        quantity: row.q,
        unitPrice: row.u,
      })),
      clientNote: res.data.n,
      meta: res.meta,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* 3. Content Insights — Executive Readership Brief (+ Telegram Dispatch)     */
/* -------------------------------------------------------------------------- */

const WireInsightsBriefSchema = z.object({
  s: z.string().trim().min(8).max(320),
  h: z.array(z.string().trim().min(6).max(220)).min(2).max(4),
  a: z.array(z.string().trim().min(6).max(220)).min(1).max(3),
});

export type InsightsBriefResult = {
  summary: string;
  highlights: string[];
  nextActions: string[];
  telegramSent: boolean;
  telegramConfigured: boolean;
  meta: AiRunMeta;
};

export async function generateInsightsBriefAssist(options: {
  range: InsightsRange;
  collection: InsightsCollectionFilter;
  sendToTelegram?: boolean;
  bypassCache?: boolean;
}): Promise<AiResult<InsightsBriefResult>> {
  const report = await getInsightsReport({
    range: options.range,
    collection: options.collection,
  });

  if (!report.configured) {
    return aiFail(
      "not_configured",
      "Readership storage (Firebase RTDB) is not configured for this workspace.",
    );
  }

  const topEntriesLine = report.topEntries
    .slice(0, 5)
    .map((e) => `${e.title} [${e.type}] (${e.periodReads} reads, ${e.allTimeReads} total)`)
    .join("; ");

  const colLine = report.byCollection
    .filter((c) => c.periodReads > 0 || c.publishedCount > 0)
    .map((c) => `${c.label}:${c.periodReads}r/${c.publishedCount}pub`)
    .join(", ");

  const srcLine = report.topSources
    .slice(0, 4)
    .map((s) => `${s.label}(${s.reads})`)
    .join(", ");

  const countryLine = report.topCountries
    .slice(0, 4)
    .map((c) => `${c.label}(${c.reads})`)
    .join(", ");

  const systemPrompt = [
    "You are an editorial analytics advisor for an engineering portfolio. Reply ONLY with minified JSON:",
    '{"s":"2-sentence executive summary","h":["Specific data-backed highlight 1","Highlight 2","Highlight 3"],"a":["Concrete follow-up writing/cross-linking action 1","Action 2"]}',
    "Quote exact figures from the digest. No generic marketing clichés.",
  ].join("\n");

  const userPrompt = [
    `Range: ${report.range} | Filter: ${report.collection}`,
    `Period reads: ${report.kpis.periodReads} (delta: ${report.kpis.deltaPercent !== null ? `${report.kpis.deltaPercent}%` : "n/a"}) | All-time: ${report.kpis.totalAllTime} | Active entries: ${report.kpis.activeEntriesCount}/${report.kpis.publishedEntriesCount}`,
    topEntriesLine ? `Top entries: ${topEntriesLine}` : "Top entries: none yet",
    colLine ? `Collections: ${colLine}` : null,
    srcLine ? `Referrers: ${srcLine}` : null,
    countryLine ? `Countries: ${countryLine}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await runUnoRouterJson({
    task: "insights_brief",
    cachePayload: {
      range: report.range,
      collection: report.collection,
      periodReads: report.kpis.periodReads,
      top: topEntriesLine,
    },
    systemPrompt,
    userPrompt,
    schema: WireInsightsBriefSchema,
    bypassCache: options.bypassCache,
  });

  if (!res.ok) return res;

  let telegramSent = false;
  const telegramConfigured = isTelegramConfigured();

  if (options.sendToTelegram && telegramConfigured) {
    const htmlLines = [
      `<b>Content Insights Brief (${escapeTelegramHtml(report.range.toUpperCase())})</b>`,
      `<i>${escapeTelegramHtml(formatColomboTimestamp())} · Asia/Colombo</i>`,
      "",
      escapeTelegramHtml(res.data.s),
      "",
      "<b>Highlights</b>",
      ...res.data.h.map((item) => `• ${escapeTelegramHtml(item)}`),
      "",
      "<b>Suggested next steps</b>",
      ...res.data.a.map((item) => `→ ${escapeTelegramHtml(item)}`),
    ];
    telegramSent = await sendTelegramMessage({
      channel: "system",
      text: htmlLines.join("\n"),
      parseMode: "HTML",
      fallbackPlainText: `${res.data.s}\n\n${res.data.h.join("\n")}`,
    });
  }

  return {
    ok: true,
    meta: res.meta,
    data: {
      summary: res.data.s,
      highlights: res.data.h,
      nextActions: res.data.a,
      telegramSent,
      telegramConfigured,
      meta: res.meta,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* 4. CMS Editorial, SEO, Taxonomy & Glossary Gap Auditor                     */
/* -------------------------------------------------------------------------- */

const WireCmsAuditSchema = z.object({
  m: z.string().trim().min(20).max(165),
  c: z.array(z.string().trim().max(40)).max(3).optional().default([]),
  t: z.array(z.string().trim().max(40)).max(6).optional().default([]),
  g: z
    .array(
      z.object({
        term: z.string().trim().min(2).max(60),
        def: z.string().trim().min(10).max(240),
      }),
    )
    .max(3)
    .optional()
    .default([]),
  n: z.array(z.string().trim().min(6).max(200)).max(3).optional().default([]),
});

export type CmsEntryAuditResult = {
  entryTitle: string;
  entryType: ContentType;
  slug: string;
  currentDescription: string;
  metaDescription: string;
  suggestedCategories: string[];
  suggestedTags: string[];
  glossaryCandidates: Array<{ term: string; definition: string }>;
  clarityNotes: string[];
  meta: AiRunMeta;
};

function sampleBlocksSnippet(blocks: NotionBlock[], maxChars = 420): string {
  const parts: string[] = [];
  let total = 0;

  for (const block of blocks) {
    const payload = block[block.type];
    if (!payload || typeof payload !== "object") continue;
    const rich = (payload as { rich_text?: Array<{ plain_text?: string }> })
      .rich_text;
    if (!Array.isArray(rich)) continue;
    const line = rich
      .map((item) => item?.plain_text ?? "")
      .join("")
      .trim();
    if (!line) continue;
    parts.push(line);
    total += line.length;
    if (total >= maxChars) break;
  }

  return compactText(parts.join(" "), maxChars);
}

export async function auditCmsEntryAssist(options: {
  type: ContentType;
  slug: string;
  bypassCache?: boolean;
}): Promise<AiResult<CmsEntryAuditResult>> {
  const [detail, taxonomy, glossaryIndex] = await Promise.all([
    getContentDetail(options.type, options.slug),
    getTaxonomyIndex(),
    getContentIndex("glossary"),
  ]);

  if (!detail.item) {
    return aiFail("upstream", "Could not locate that published Notion entry.");
  }

  const entry = detail.item;
  const headings = getContentHeadings(detail.blocks).map((h) => h.text);
  const bodyLead = sampleBlocksSnippet(detail.blocks, 420);

  const existingCats = taxonomy.terms.categories.map((t) => t.label);
  const existingTags = taxonomy.terms.tags.slice(0, 28).map((t) => t.label);
  const existingGlossary = new Set(
    glossaryIndex.items.map((g) => g.title.toLowerCase().trim()),
  );

  const systemPrompt = [
    "You audit technical portfolio entries for SEO, Notion taxonomy hygiene, and missing glossary definitions. Reply ONLY with minified JSON:",
    '{"m":"120-155 char specific SEO meta description","c":["Category"],"t":["Tag1","Tag2"],"g":[{"term":"Technical term","def":"1-2 sentence precise engineering definition"}],"n":["Concrete editorial/SEO improvement note"]}',
    "Prefer reusing existing Categories/Tags when relevant; add at most 2 new technical tags. In g, suggest up to 3 specialized terms used in the entry that are NOT already in Existing glossary.",
  ].join("\n");

  const userPrompt = [
    `Entry: ${entry.title} [${entry.type}/${entry.slug}]`,
    entry.description
      ? `Current excerpt: ${compactText(entry.description, 180)}`
      : "Current excerpt: (empty)",
    entry.categories.length
      ? `Current categories: ${compactList(entry.categories, 4)}`
      : null,
    entry.tags.length || entry.technical.length
      ? `Current tags: ${compactList([...entry.tags, ...entry.technical], 8)}`
      : null,
    headings.length ? `Headings: ${compactList(headings, 8, 42)}` : null,
    bodyLead ? `Opening body: ${bodyLead}` : null,
    existingCats.length
      ? `Site categories: ${compactList(existingCats, 12, 28)}`
      : null,
    existingTags.length
      ? `Site tags: ${compactList(existingTags, 20, 26)}`
      : null,
    glossaryIndex.items.length
      ? `Existing glossary sample: ${compactList(
          glossaryIndex.items.map((g) => g.title),
          18,
          28,
        )}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await runUnoRouterJson({
    task: "cms_audit",
    cachePayload: {
      id: entry.id,
      edited: entry.lastEditedTime ?? entry.date ?? "",
    },
    systemPrompt,
    userPrompt,
    schema: WireCmsAuditSchema,
    bypassCache: options.bypassCache,
  });

  if (!res.ok) return res;

  const filteredGlossary = res.data.g
    .filter((candidate) => !existingGlossary.has(candidate.term.toLowerCase().trim()))
    .map((candidate) => ({
      term: candidate.term,
      definition: candidate.def,
    }));

  return {
    ok: true,
    meta: res.meta,
    data: {
      entryTitle: entry.title,
      entryType: entry.type,
      slug: entry.slug,
      currentDescription: entry.description,
      metaDescription: res.data.m,
      suggestedCategories: res.data.c,
      suggestedTags: res.data.t,
      glossaryCandidates: filteredGlossary,
      clarityNotes: res.data.n,
      meta: res.meta,
    },
  };
}
