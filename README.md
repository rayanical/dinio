<p align="center">
  <img src="frontend/public/logo.png" alt="MinuteEats logo" width="96" height="96" />
</p>

<h1 align="center">MinuteEats</h1>

<p align="center">
  A serverless dining assistant for UMass Amherst students. Search dining hall menus, ask questions in a streaming chat interface, build macro-targeted meal plates, and log daily intake.
</p>

> [!NOTE]
> Menus are scraped snapshots from UMass Dining, not a live kitchen inventory. Dietary labels reflect published menu records and do not verify allergen safety for severe food allergies.

## Architecture

MinuteEats runs with zero fixed monthly hosting costs on free tiers across three managed services:

| Layer | Technology | Hosting |
| --- | --- | --- |
| Frontend and Auth | Next.js 16, React 19, TypeScript, Tailwind CSS v4, Better Auth | Vercel |
| API and RAG | Python 3.11, FastAPI, SQLAlchemy 2, `psycopg` v3, OpenAI | Vercel Python Functions |
| Database and Vectors | PostgreSQL 16, `pgvector` | Neon Serverless Postgres |
| Menu Ingestion | BeautifulSoup4, OpenAI `text-embedding-3-small` | GitHub Actions (every 4 hours) |

```mermaid
flowchart LR
    Browser["Browser (Mobile / Desktop)"] --> Next["Next.js 16 on Vercel"]
    Next --> Auth["Better Auth (/api/auth/*)"]
    Next --> Proxy["Server Proxy (/api/backend/*, /api/ai-chat)"]
    Auth --> Neon["Neon Postgres + pgvector (-pooler)"]
    Proxy --> FastAPI["FastAPI on Vercel Functions"]
    FastAPI --> Neon
    FastAPI --> OpenAI["OpenAI API"]
    GHA["GitHub Actions (Every 4h)"] --> Scraper["UMass Dining Scraper + Embeddings"]
    Scraper --> Neon
```

- **Same-origin server proxy:** Browser requests hit `/api/backend/*` and `/api/ai-chat`. Next.js validates the Better Auth session cookie, checks user ownership, and forwards requests to FastAPI with `X-Internal-Secret` and `X-Authenticated-User-Id`.
- **Serverless connection safety:** FastAPI uses SQLAlchemy `NullPool` with `psycopg[binary]` against Neon's `-pooler` endpoint. Better Auth uses a small `pg.Pool` (`max: 3`).
- **Deterministic structured routes:** Menu search (`/api/food/search`) and meal planning (`/api/meal-builder/suggest`) run direct SQL filters without OpenAI calls. Chat (`/api/chat`) routes across structured filters, text-to-SQL, and `pgvector` hybrid retrieval before streaming responses.
- **Timezone-aware menus:** Menu dates use `America/New_York` and fall back to the latest scraped menu date when today's scrape has not run yet.

## Features

- **Streaming menu chat:** Filter by dining hall and meal period, then ask questions grounded in your saved profile and remaining daily calories and protein.
- **Menu search:** Filter dishes across Berkshire, Worcester, Franklin, and Hampshire by meal, diet, and calorie range without signing in.
- **Meal builder:** Generate high-protein, balanced, low-carb, and single-hall or light-volume meal plates from your remaining daily targets.
- **Daily nutrition tracker:** Log dining hall dishes or custom foods, adjust calorie and protein targets, and view daily progress.
- **Profile and onboarding:** Save dietary preferences, allergens to exclude, nutrition goals, liked cuisines, and dislikes.

## Local development

Install Node.js 20+, Python 3.11, and a PostgreSQL database with `pgvector` (such as a free Neon branch).

```sh
git clone https://github.com/rayanical/minuteeats.git
cd minuteeats
```

### 1. Apply the database schema

Run [`backend/migrations/001_initial_schema.sql`](backend/migrations/001_initial_schema.sql) against your Neon direct connection string:

```sh
psql "$DIRECT_DATABASE_URL" -f backend/migrations/001_initial_schema.sql
```

### 2. Start the FastAPI backend

```sh
cd backend
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
```

Create `backend/.env` from [`.env.example`](.env.example):

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@ep-your-project-pooler.region.aws.neon.tech/neondb?sslmode=require
DIRECT_DATABASE_URL=postgresql://USER:PASSWORD@ep-your-project.region.aws.neon.tech/neondb?sslmode=require
OPENAI_API_KEY=sk-...
INTERNAL_API_SECRET=local-dev-secret
```

Scrape initial menus, backfill embeddings, and start the server:

```sh
python -m app.scripts.update_data
uvicorn app.main:app --reload --port 8000
```

### 3. Start the Next.js frontend

In a second terminal:

```sh
cd frontend
npm ci
```

Create `frontend/.env.local`:

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@ep-your-project-pooler.region.aws.neon.tech/neondb?sslmode=require
BETTER_AUTH_URL=http://localhost:3000
BETTER_AUTH_SECRET=replace-with-32-character-random-secret
BACKEND_URL=http://127.0.0.1:8000
INTERNAL_API_SECRET=local-dev-secret
```

Start the dev server:

```sh
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The FastAPI OpenAPI docs run at [http://localhost:8000/docs](http://localhost:8000/docs).

## Deployment

> [!IMPORTANT]
> Deploy two Vercel projects from this repository (both on the Hobby free tier): one with Root Directory set to `backend` and one with Root Directory set to `frontend`.

1. **Neon:** Create a Neon project, run [`backend/migrations/001_initial_schema.sql`](backend/migrations/001_initial_schema.sql), and copy both the pooled (`DATABASE_URL`) and direct (`DIRECT_DATABASE_URL`) connection strings.
2. **Backend (Vercel):** Import the repo with Root Directory `backend`. Vercel auto-detects [`backend/app/main.py`](backend/app/main.py) as a FastAPI function, and [`backend/vercel.json`](backend/vercel.json) sets a 300-second `maxDuration`. Set `DATABASE_URL`, `DIRECT_DATABASE_URL`, `OPENAI_API_KEY`, and `INTERNAL_API_SECRET`.
3. **Frontend (Vercel):** Import the repo with Root Directory `frontend`. Set `DATABASE_URL`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `BACKEND_URL` (the deployed backend origin), and the same `INTERNAL_API_SECRET`. Optionally set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to enable Google sign-in alongside email and password.
4. **GitHub Actions:** Add `DATABASE_URL`, `DIRECT_DATABASE_URL`, and `OPENAI_API_KEY` as repository secrets so [`.github/workflows/daily_scrape.yml`](.github/workflows/daily_scrape.yml) refreshes menus and embeddings every 4 hours.

### Migrating existing Supabase data to Neon

Run the idempotent migration script to copy users, goals, dietary constraints, food logs, personal menus, and `pgvector` embeddings from Supabase into Neon:

```sh
cd backend
SUPABASE_DATABASE_URL="postgresql://..." \
NEON_DATABASE_URL="postgresql://..." \
python -m app.scripts.migrate_from_supabase
```

## Testing

Run the isolated backend API regression suite (uses SQLite in-memory with no external credentials):

```sh
cd backend
pytest -v app/test/test_api_unit.py
```

Run frontend typechecking, linting, and production build:

```sh
cd frontend
npx tsc --noEmit && npm run lint && npm run build
```

Run the Playwright browser and mobile layout suite against a running frontend server:

```sh
backend/.venv/bin/pytest -v frontend/tests/test_core_features.py frontend/tests/test_frontend.py
```

## Project map

| Path | Purpose |
| --- | --- |
| [`frontend/app/`](frontend/app/) | Landing page, auth, onboarding, chat, dashboard, food log, meal builder, menu search, profile |
| [`frontend/app/api/auth/`](frontend/app/api/auth/) | Better Auth route handler and provider capability endpoint |
| [`frontend/app/api/backend/`](frontend/app/api/backend/) | Authenticated same-origin proxy to FastAPI |
| [`frontend/app/api/ai-chat/`](frontend/app/api/ai-chat/) | Streaming chat proxy to FastAPI |
| [`backend/app/main.py`](backend/app/main.py) | FastAPI application entrypoint (auto-detected by Vercel Functions) |
| [`backend/app/api/routes/`](backend/app/api/routes/) | Chat, food search, meal builder, and user endpoints |
| [`backend/migrations/`](backend/migrations/) | Idempotent Neon PostgreSQL + `pgvector` + Better Auth schema |
| [`backend/app/scripts/`](backend/app/scripts/) | Scheduled menu scraper, embedding backfill, and Supabase-to-Neon migration |
| [`.github/workflows/daily_scrape.yml`](.github/workflows/daily_scrape.yml) | 4-hour menu refresh and embedding workflow |
