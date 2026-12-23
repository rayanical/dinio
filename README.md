<p align="center">
  <img src="frontend/public/logo.png" alt="MinuteEats logo" width="96" height="96" />
</p>

<h1 align="center">MinuteEats</h1>

<p align="center">
  <strong>Smart dining companion for UMass Amherst.</strong><br />
  Know which dining hall to walk into right now, chat through cravings or macro goals, build plates before you swipe in, and track your day across Berkshire, Worcester, Franklin, and Hampshire.
</p>

<p align="center">
  <a href="https://minuteeats.vercel.app"><strong>Try MinuteEats Live</strong></a>
  &nbsp;&middot;&nbsp;
  One-click <strong>Demo Account</strong> available—no sign-up required
</p>

---

## Why MinuteEats?

UMass Amherst serves hundreds of rotating dishes every day across four dining commons, four meal periods, and dozens of stations. Figuring out what's actually open, what fits your allergies or macros, and where to eat right now shouldn't mean scrolling four separate menu pages.

- **Ask anything in one message:** Tell MinuteEats *"I just had 2 servings of grilled chicken—what's the best dining hall open right now for something sweet?"* or *"ew I don't like tofu, what's lean and high protein at Worcester for dinner?"* It handles multi-step requests in a single turn: queueing a one-tap **Confirm & Log** card, suggesting a **Save Preference** update, and surfacing ranked dishes with **+ Plate** and **+ Log** cards right below.
- **Best Hall Right Now:** Live ranking across Worcester, Berkshire, Franklin, and Hampshire factored against UMass Eastern dining hours (including Late Night), your allergies and diets, and protein-dense standout picks.
- **Interactive My Plate Tray:** Add dishes from Chat, Menu Search, Food Log, or Meal Builder, adjust serving multipliers (`0.5x`–`4x`), watch combined calories, protein, carbs, and fat update live, and log the whole tray in one tap.
- **Keyword & Vibe Menu Search:** Browse all four commons without signing in. Switch between exact keyword filters and natural-language craving search (*"spicy high-protein comfort food"*), or tap **Similar** on any dish to find the closest alternatives across campus.
- **Nutrition Dashboard & Meal Builder:** Track daily calories, protein, carbs, and fat against custom targets, review your 7-day trend chart and logging streak, and generate macro-balanced plates from your remaining budget.

> [!NOTE]
> Menu nutrition and allergen data reflect published UMass Dining records. Always check posted allergen labels in the dining hall for severe food allergies.

---

## Engineering Highlights

Built end-to-end as a production, zero-fixed-cost serverless web application designed for sub-second interaction feedback and reliable mobile UX.

### 1. Multi-Step Parallel Tool-Calling Agent & NDJSON Streaming
Instead of brittle intent regexes or a single-pass RAG chain, the chat engine ([`backend/app/core/agent.py`](backend/app/core/agent.py)) runs a bounded multi-round OpenAI function-calling loop (`gpt-6-luna`, up to 6 rounds) with parallel tool execution per round:
- **6 grounded tools:** `search_menu`, `rank_best_hall`, `propose_meal_log`, `find_similar_dishes`, `get_daily_nutrition`, and human-in-the-loop `propose_profile_update`.
- **Structured NDJSON event stream:** Streams live tool-status updates (`status`), interactive dish cards (`items`), editable meal-log confirmation cards (`log_proposal`), preference confirmation cards (`profile_proposal`), token deltas (`delta`), and model-generated contextual follow-up chips (`followups`, stripped incrementally via a stateful chunk-boundary filter with zero extra LLM round trips).
- **Safe human-in-the-loop mutations:** Chat never writes directly to user logs or profiles—every write surfaces an interactive confirmation card backed by ownership-verified API routes.

### 2. Hybrid SQL + `pgvector` Retrieval & Protein-Density Ranking
- **Filter-then-search vector retrieval:** Menu search combines deterministic SQL filtering (hard allergen safety exclusions with `NULL`-safe semantics, diet alias normalization, hall/meal scoping) with 1536-dimensional `pgvector` HNSW cosine similarity on Neon PostgreSQL 18.
- **Zero-API-cost dish similarity:** Clicking **Similar** on any dish queries Postgres `<=>` cosine distance directly against stored dish embeddings—no runtime embedding API call required.
- **Protein-density scoring:** Because dining hall servings are small and varied, [`backend/app/core/nutrition.py`](backend/app/core/nutrition.py) ranks high-protein picks by protein efficiency (`g protein per 100 kcal` weighted against trace garnishes) rather than raw grams, surfacing lean entrees (e.g., `16.2g / 100 kcal`) over calorie-heavy meals.
- **Timezone & schedule awareness:** All meal periods, hall hours, and menu date rollovers run in `America/New_York` ([`backend/app/core/dining_schedule.py`](backend/app/core/dining_schedule.py)) with automatic fallback to the latest menu snapshot.

### 3. Serverless Full-Stack Architecture & Auth Boundary
```mermaid
flowchart LR
    Client["Next.js 16 / React 19 UI (Mobile-First)"] --> Auth["Better Auth (Google OAuth, Email, Demo)"]
    Client --> Proxy["Same-Origin Next.js Proxy (/api/backend/*, /api/ai-chat)"]
    Auth --> Neon["Neon Serverless Postgres 18 + pgvector"]
    Proxy -->|"Session Verified + Internal Secret"| API["FastAPI on Vercel Python Functions"]
    API --> Neon
    API --> OpenAI["OpenAI Tool-Calling + Embeddings"]
    Cron["GitHub Actions Menu Sync"] --> Neon
```
- **Zero-trust API boundary:** The browser never talks directly to FastAPI or exposes backend secrets. Next.js Route Handlers verify Better Auth session cookies, enforce per-user path and payload ownership, and forward `X-Internal-Secret` + `X-Authenticated-User-Id` headers.
- **Serverless connection pooling:** FastAPI uses SQLAlchemy 2 with `NullPool` and `psycopg` v3 over Neon's PgBouncer pooler; Better Auth bounds its Node `pg.Pool` (`max: 3`) to avoid connection exhaustion during cold-start bursts.
- **Automated quality gates:** Verified with isolated SQLite-backed FastAPI regression tests (17 unit tests covering multi-round tool loops, protein density, allergen `NULL` safety, and auth boundaries) plus a 12-test Playwright suite asserting end-to-end flows and `0px` horizontal overflow across every route at `375×812` mobile viewports.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS v4, `react-markdown` + `remark-gfm` |
| **Auth** | Better Auth (Google OAuth 2.0, email/password, one-click demo sessions) |
| **Backend & AI** | Python 3.11, FastAPI, SQLAlchemy 2, `psycopg` v3, OpenAI `gpt-6-luna` tool-calling, `text-embedding-3-small` |
| **Data & Vectors** | Neon Serverless PostgreSQL 18, `pgvector` (HNSW cosine index) |
| **Infrastructure & QA** | Vercel (Frontend + Python Serverless Functions), GitHub Actions, Pytest, Playwright |

---

Want to run it locally or deploy your own instance? See [`DEVELOPMENT.md`](DEVELOPMENT.md).
