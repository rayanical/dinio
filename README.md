<p align="center">
  <img src="frontend/public/logo.png" alt="MinuteEats logo" width="96" height="96" />
</p>

<h1 align="center">MinuteEats</h1>

<p align="center">
  A personal dining assistant for UMass Amherst students. Ask where to eat right now, search campus menus by dish or craving, build plates with live macros, and track daily nutrition across Berkshire, Worcester, Franklin, and Hampshire.
</p>

<p align="center">
  <a href="https://minuteeats.vercel.app"><strong>Live App</strong></a>
</p>

> [!NOTE]
> Menu records reflect published UMass Dining listings. Always verify posted allergen labels in the dining hall for severe food allergies.

## What you can do

- **Time-aware AI menu chat:** Ask what's best open right now, match cravings, compare halls, find similar dishes, or say what you ate—all in one multi-step message with one-tap **Confirm & Log** cards, interactive dish cards, and contextual follow-ups.
- **Best Hall Right Now:** Live ranking across Worcester, Berkshire, Franklin, and Hampshire based on current Eastern dining hours (including Late Night), your dietary preferences, allergies, and nutrition goals.
- **My Plate tray:** Add dishes from Chat, Search, Food Log, or Meal Builder, adjust serving sizes (`0.5x`–`4x`), preview combined calories/protein/carbs/fat, and log the entire plate in one tap.
- **Keyword & Vibe menu search:** Browse all four dining halls without signing in, switch between exact keyword search and natural-language craving search, and find **Similar** dishes across campus.
- **Nutrition dashboard & 7-day trend:** Track daily calories, protein, carbs, and fat against custom targets, view your 7-day intake chart with active logging streak, and generate balanced plates in the Meal Builder.
- **Flexible sign-in:** Sign in with Google, email/password, or try the one-click Demo Account.

## Stack

| Layer | Technology |
| --- | --- |
| Frontend & Auth | Next.js 16, React 19, TypeScript, Tailwind CSS v4, Better Auth |
| API & Chat Agent | Python 3.11, FastAPI, SQLAlchemy 2, OpenAI (`gpt-6-luna` tool-calling) |
| Database & Search | PostgreSQL 18 with `pgvector` on Neon |
| Menu Updates | Scheduled GitHub Actions workflow refreshing UMass Dining menus and embeddings |

```mermaid
flowchart LR
    Browser["Browser (Mobile / Desktop)"] --> Next["Next.js 16 (Vercel)"]
    Next --> Auth["Better Auth (/api/auth/*)"]
    Next --> Proxy["Same-Origin Proxy (/api/backend/*, /api/ai-chat)"]
    Auth --> Neon["Neon Postgres + pgvector"]
    Proxy --> FastAPI["FastAPI Agent & API (Vercel Functions)"]
    FastAPI --> Neon
    FastAPI --> OpenAI["OpenAI API"]
    GHA["Scheduled Workflow"] --> Scraper["UMass Dining Menu Sync"]
    Scraper --> Neon
```

## Local development

Prerequisites: Node.js 20+ (or Bun), Python 3.11, and a PostgreSQL database with `pgvector` (such as a free Neon branch).

```sh
git clone https://github.com/rayanical/minuteeats.git
cd minuteeats
```

### 1. Apply the database schema

Run [`backend/migrations/001_initial_schema.sql`](backend/migrations/001_initial_schema.sql) against your direct PostgreSQL URL:

```sh
psql "$DIRECT_DATABASE_URL" -f backend/migrations/001_initial_schema.sql
```

### 2. Start the backend

```sh
cd backend
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
```

Create `backend/.env` from [`.env.example`](.env.example):

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@HOST-pooler/neondb?sslmode=require
DIRECT_DATABASE_URL=postgresql://USER:PASSWORD@HOST/neondb?sslmode=require
OPENAI_API_KEY=sk-...
INTERNAL_API_SECRET=local-dev-secret
```

Seed menus and start FastAPI:

```sh
python -m app.scripts.update_data
uvicorn app.main:app --reload --port 8000
```

### 3. Start the frontend

In a second terminal:

```sh
cd frontend
bun install
```

Create `frontend/.env.local`:

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@HOST-pooler/neondb?sslmode=require
BETTER_AUTH_URL=http://localhost:3000
BETTER_AUTH_SECRET=replace-with-32-character-random-secret
BACKEND_URL=http://127.0.0.1:8000
INTERNAL_API_SECRET=local-dev-secret
```

Start the dev server:

```sh
bun run dev
```

Open [http://localhost:3000](http://localhost:3000). FastAPI OpenAPI docs run at [http://localhost:8000/docs](http://localhost:8000/docs).

## Deployment

Deploy two Vercel projects from this repository:

1. **Backend (`backend/`):** Vercel auto-detects [`backend/app/main.py`](backend/app/main.py) as a FastAPI function. Set `DATABASE_URL`, `DIRECT_DATABASE_URL`, `OPENAI_API_KEY`, and `INTERNAL_API_SECRET`.
2. **Frontend (`frontend/`):** Set `DATABASE_URL`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `BACKEND_URL` (your deployed backend origin), and the matching `INTERNAL_API_SECRET`. Optionally add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` for Google OAuth.
3. **Menu refresh workflow:** Configure `DATABASE_URL`, `DIRECT_DATABASE_URL`, and `OPENAI_API_KEY` as GitHub Actions secrets for [`.github/workflows/daily_scrape.yml`](.github/workflows/daily_scrape.yml).

## Testing

Backend unit tests (isolated in-memory SQLite, no external credentials required):

```sh
cd backend
pytest -v app/test/test_api_unit.py
```

Frontend typecheck, lint, and production build:

```sh
cd frontend
npx tsc --noEmit && npm run lint && npm run build
```

Playwright end-to-end and mobile layout checks (against a running frontend on port 3000):

```sh
backend/.venv/bin/pytest -v --browser-channel=chrome frontend/tests/test_core_features.py frontend/tests/test_frontend.py
```

## Project layout

| Path | Purpose |
| --- | --- |
| [`frontend/app/`](frontend/app/) | Landing page, auth, onboarding, chat, dashboard, food log, meal builder, menu search, profile |
| [`frontend/components/plate-provider.tsx`](frontend/components/plate-provider.tsx) | Shared My Plate tray state, header trigger, and popover drawer |
| [`frontend/app/api/`](frontend/app/api/) | Better Auth handlers, demo login, and authenticated backend/chat proxies |
| [`backend/app/core/agent.py`](backend/app/core/agent.py) | Multi-step parallel tool-calling chat agent |
| [`backend/app/core/dining_schedule.py`](backend/app/core/dining_schedule.py) | UMass Eastern meal periods and dining hall hours |
| [`backend/app/api/routes/`](backend/app/api/routes/) | Chat, menu search/semantic/similar/best-hall, meal builder, and user routes |
| [`backend/migrations/`](backend/migrations/) | Idempotent PostgreSQL + `pgvector` + Better Auth schema |
| [`backend/app/scripts/`](backend/app/scripts/) | UMass Dining menu sync and embedding backfill |
