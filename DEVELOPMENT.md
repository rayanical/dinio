# MinuteEats Development Guide

Local setup, deployment, and testing instructions for contributors.

## Prerequisites

- Node.js 20+ (or [Bun](https://bun.sh))
- Python 3.11
- A PostgreSQL database with `pgvector` enabled (e.g., a free [Neon](https://neon.tech) branch)
- An OpenAI API key

```sh
git clone https://github.com/rayanical/minuteeats.git
cd minuteeats
```

## 1. Database schema

Apply [`backend/migrations/001_initial_schema.sql`](backend/migrations/001_initial_schema.sql) against your direct PostgreSQL connection string:

```sh
psql "$DIRECT_DATABASE_URL" -f backend/migrations/001_initial_schema.sql
```

## 2. Backend (FastAPI)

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

Seed initial UMass Dining menus + embeddings and start the API server:

```sh
python -m app.scripts.update_data
uvicorn app.main:app --reload --port 8000
```

Interactive OpenAPI docs run at [http://localhost:8000/docs](http://localhost:8000/docs).

## 3. Frontend (Next.js)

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
# Optional Google OAuth:
# GOOGLE_CLIENT_ID=...
# GOOGLE_CLIENT_SECRET=...
```

Start the dev server:

```sh
bun run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Testing

### Backend unit tests
Runs against an isolated in-memory SQLite database (no external credentials needed):

```sh
cd backend
.venv/bin/pytest -v app/test/test_api_unit.py
```

### Frontend checks
```sh
cd frontend
npx tsc --noEmit && npm run lint && npm run build
```

### End-to-end & mobile layout tests (Playwright)
With the frontend running on `http://localhost:3000`:

```sh
cd frontend
../backend/.venv/bin/pytest -v --browser-channel=chrome tests/test_core_features.py tests/test_frontend.py
```

## Deployment

Deploy two Vercel projects from this repository:

1. **Backend (`minuteeats-api`):** Set Root Directory to `backend`. Vercel auto-detects [`backend/app/main.py`](backend/app/main.py) as a FastAPI function (`backend/vercel.json` sets `maxDuration: 300`). Configure `DATABASE_URL`, `DIRECT_DATABASE_URL`, `OPENAI_API_KEY`, and `INTERNAL_API_SECRET`.
2. **Frontend (`minuteeats`):** Set Root Directory to `frontend`. Configure `DATABASE_URL`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `BACKEND_URL`, `INTERNAL_API_SECRET`, and optional `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.
3. **Scheduled menu sync:** Add `DATABASE_URL`, `DIRECT_DATABASE_URL`, and `OPENAI_API_KEY` as GitHub Actions secrets for [`.github/workflows/daily_scrape.yml`](.github/workflows/daily_scrape.yml).

## Project layout

| Path | Purpose |
| --- | --- |
| [`frontend/app/`](frontend/app/) | Pages: landing, login, onboarding, chat, dashboard, food log, meal builder, menu search, profile |
| [`frontend/components/plate-provider.tsx`](frontend/components/plate-provider.tsx) | Shared My Plate tray context, header trigger, and top-anchored popover |
| [`frontend/app/api/`](frontend/app/api/) | Better Auth handlers, demo login, and authenticated backend/chat proxies |
| [`backend/app/core/agent.py`](backend/app/core/agent.py) | Multi-step parallel tool-calling chat agent (`gpt-6-luna`) |
| [`backend/app/core/dining_schedule.py`](backend/app/core/dining_schedule.py) | UMass Eastern meal periods and dining hall hours |
| [`backend/app/core/nutrition.py`](backend/app/core/nutrition.py) | Goal macro targets and protein-density scoring |
| [`backend/app/api/routes/`](backend/app/api/routes/) | Chat, food search/semantic/similar/best-hall, meal builder, and user routes |
| [`backend/migrations/`](backend/migrations/) | Idempotent PostgreSQL 18 + `pgvector` + Better Auth schema |
| [`backend/app/scripts/`](backend/app/scripts/) | UMass Dining menu sync and embedding backfill |
