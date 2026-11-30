# Applying the UnoRouter `:free` Admin AI Suite & Cinema Suggestions Patch

This archive contains **complete, untruncated drop-in files** at their exact repository paths on top of `PM-Web_V3` (`v3.2.9`). No `npm` / `pnpm` dependencies were added, and `pnpm-lock.yaml` and `app/globals.css` were left untouched.

---

## 1. Extract into Repository Root

From the root of your `pm-web_v3` checkout:

```bash
unzip -o pm-web_v3-unorouter-admin-ai-complete.zip -d .
```

---

## 2. Configure `.env.local`

Add your UnoRouter API key (see `.env.example` §7 for optional model overrides):

```env
UNOROUTER_API_KEY=sk-ur-...
UNOROUTER_DEFAULT_MODEL=mercury-3:free
UNOROUTER_FALLBACK_MODELS=nemotron-3.5-bolt-e4b:free,gpt-6:free,nemotron-3.5-lightning-30b-a3b:free,k2-horizon:free
```

- **Important for Vercel deployments:** All AI API routes export `maxDuration = 60` (avoiding Vercel's default 10s serverless timeout), enforce an 8s per-model timeout + 18s–20s wall-clock deadline, and automatically deprioritize slow `>12s–44s` shared-queue `:free` models (`glm-5.3-flash:free`, `minimax-m3.1-flash:free`) behind fast sub-3s `:free` models (`mercury-3:free`, `nemotron-3.5-bolt-e4b:free`, `gpt-6:free`) that require **no** manual provider consent on UnoRouter. You can also omit `UNOROUTER_DEFAULT_MODEL` and `UNOROUTER_FALLBACK_MODELS` in Vercel so the built-in fast chain is used automatically.

- All model IDs **must** end with `:free` — `lib/ai/config.ts` enforces this in code so paid credits are never touched.
- If `FIREBASE_DATABASE_URL` and `FIREBASE_DATABASE_SECRET` are already configured, AI responses and token ledger counters persist automatically under `adminAi/*` in Firebase Realtime Database (otherwise they fall back to in-memory LRU caching).
- If `UNOROUTER_API_KEY` is omitted, Cinema Studio **Suggestions** still works seamlessly using deterministic TMDB `/collection/{id}` franchise timelines and TMDB recommendations (`0` AI tokens).

---

## 3. Verify Locally

```bash
pnpm typecheck
pnpm check
pnpm dev
```

Sign in to the Admin Suite (`Ctrl`/`Cmd` + `K` → owner unlock) and test:
1. **`/cinema` → open any film or series → click `Suggestions`** (try a franchise film such as *Dune* or *The Dark Knight* to see the full chronological Franchise Universe + AI-curated films/series + Beyond Screen source novels/games/lore + `+ Watchlist` save + angle chips).
2. **`/cinema/library` → click `Tonight's pick`** (filter by Watchlist vs Discover, mood, and max runtime).
3. **`/cinema/settings` → `AI Copilot (UnoRouter :free)`** (switch preferred `:free` model, inspect live cooldowns & token ledger, or clear cache).
4. **`/og-studio` → Content tab → `AI copy & preset (:free)`** (generate 3 headline variants + Bloom preset in one click).
5. **`/invoices` → Composer → Line Items → `Scope → Items`** (paste rough engineering scope notes to extract structured line items).
6. **`/insights` → `AI Copilot` tab** (generate an Executive Readership Brief, optionally push to Telegram `TELEGRAM_TOPIC_SYSTEM`, and run the **CMS SEO, Taxonomy & Glossary Auditor** on any published Notion entry).

---

## 4. Files Included (30 Complete Files)

### Newly Created (16 files)
- `APPLY-V3-AI.md` — Drop-in installation, environment, and local verification guide
- `lib/ai/config.ts` — `:free`-only model allowlist, per-task token budgets, cache TTLs
- `lib/ai/types.ts` — Typed AI results, usage metadata, ledger & status contracts
- `lib/ai/token-budget.ts` — Text/list compaction, SHA-256 cache keys, JSON extraction
- `lib/ai/cache.ts` — Dual-layer LRU + Firebase RTDB (`adminAi/*`) cache & token ledger
- `lib/ai/unorouter.ts` — Single-concurrency UnoRouter client with `429`/`503` `:free` model rotation
- `lib/cinema/suggestions-ai.ts` — Hybrid TMDB `/collection/{id}` + UnoRouter `:free` curation engine
- `lib/cinema/tonight-ai.ts` — Watchlist & mood screening concierge engine
- `lib/admin/ai-tools.ts` — Server tools for OG Copy, Invoice Scope, Insights Brief (+ Telegram), and CMS SEO/Glossary Audit
- `app/api/admin/ai/status/route.ts` — Admin status, `:free` model discovery/switching, and cache purge API
- `app/api/admin/ai/assist/route.ts` — Admin POST endpoint for OG, Invoice, Insights, and CMS AI tools
- `app/api/cinema/suggestions/route.ts` — Admin GET endpoint for Cinema Title Suggestions & Franchise Universe
- `app/api/cinema/tonight/route.ts` — Admin GET endpoint for Cinema Tonight's Pick
- `components/admin/cinema/parts/SuggestionsDialog.tsx` — Coss `Dialog` for Cinema Suggestions & Franchise Universe
- `components/admin/cinema/parts/TonightPickDialog.tsx` — Coss `Dialog` for Cinema Tonight's Pick
- `components/admin/insights/InsightsAiPanel.tsx` — Content Insights `AI Copilot` tab view

### Modified (14 files)
- `.env.example` — Documented `UNOROUTER_*` `:free` environment variables
- `lib/cinema/types.ts` — Added `CinemaCollectionSummary`, `CinemaSuggestionsPayload`, and `CinemaTonightPayload` types
- `lib/cinema/env.ts` — Added `ai` capability flag to `CinemaCapabilities`
- `lib/cinema/tmdb.ts` — Added `belongs_to_collection` parsing and `fetchCinemaCollection()`
- `components/admin/cinema/CinemaStudioApp.tsx` — Updated `FALLBACK_CAPS` with `ai: false`
- `components/admin/cinema/views/TitleView.tsx` — Added `Suggestions` & Franchise hero buttons + `SuggestionsDialog`
- `components/admin/cinema/views/LibraryView.tsx` — Added `Tonight's pick` trigger + `TonightPickDialog`
- `components/admin/cinema/views/SettingsView.tsx` — Added `AI Copilot (UnoRouter :free)` settings & quota card
- `app/cinema.css` — Added semantic OKLCH `.cinema-sugg-*` and `.cinema-ai-*` rules
- `components/admin/og/OgStudioApp.tsx` — Added `AI copy & preset (:free)` assistant in Content inspector
- `components/admin/invoice/InvoiceStudioApp.tsx` — Added `Scope → Items` AI line-item extractor in Composer
- `components/admin/insights/ContentInsightsApp.tsx` — Added `AI Copilot` tab (`InsightsAiPanel`)
- `docs/cinema-setup.md` & `docs/admin-suite-setup.md` — Documented UnoRouter `:free` setup & architecture
