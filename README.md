# Dinio

A dining assistant for UMass Amherst. Find food across dining halls, build meals around your goals, and track what you eat.

Try asking: “What's high in protein at Worcester for dinner?”

## What it does

- Search menus by dining hall, meal, nutrition, and dietary preferences.
- Ask questions about food through a streaming chat interface.
- Build meals around calorie and protein targets.
- Log meals and see daily nutrition totals.
- Save dietary preferences, exclusions, and goals in a user profile.

## How it works

The Next.js frontend handles sign-in, menu search, chat, and food logging. A FastAPI backend scrapes UMass Dining menus and stores menu items, nutrition, and user records in Supabase Postgres.

Chat combines the question with the user's preferences and daily intake. Retrieval routes between structured database filters, text-to-SQL, and hybrid semantic search before OpenAI generates a response. Explicit hall and item searches can use direct database lookups; failed retrieval paths fall back to simpler filters.

Menus are scraped snapshots, not a live inventory. Results depend on the most recent successful refresh and the source site's data. Dietary filters reflect those records; they do not establish that a food is safe for an allergy.

**Stack:** Next.js 16, React 19, TypeScript, FastAPI, SQLAlchemy, Supabase/Postgres, OpenAI, and optional pgvector search.

## Run locally

Use Node.js compatible with Next.js 16, Python 3.11, an OpenAI key, and a Supabase project with the application's database tables and Auth configured.

```sh
git clone https://github.com/rayanical/dinio.git
cd dinio
```

### Backend

```sh
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Create `backend/.env`:

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/postgres
OPENAI_API_KEY=your-key
```

With the database schema in place, populate or refresh menu rows:

```sh
python -m app.core.init_db
python -m app.scripts.backfill_embeddings
uvicorn app.main:app --reload
```

Embedding backfill is for semantic search. Enable the Postgres vector extension and configure the vector column when using it. The menu initializer updates records in an existing schema; it does not provision Supabase Auth or create a complete application database.

### Frontend

In a second terminal:

```sh
cd frontend
npm ci
```

Create `frontend/.env.local`:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-public-anon-key
NEXT_PUBLIC_BACKEND_URL=http://localhost:8000
BACKEND_URL=http://localhost:8000/api/chat/
```

Configure Supabase Auth redirects for your local frontend, then run:

```sh
npm run dev
```

Open [localhost:3000](http://localhost:3000). The API reference is at [localhost:8000/docs](http://localhost:8000/docs). Keep database credentials and the OpenAI key on the backend.

## Project map

| Path | Purpose |
| --- | --- |
| [`frontend/app/`](frontend/app/) | Chat, search, meal builder, profile, and dashboard |
| [`backend/app/api/routes/`](backend/app/api/routes/) | Chat, food, meal-building, and user endpoints |
| [`backend/app/core/rag.py`](backend/app/core/rag.py) | Profile context and streamed answers |
| [`backend/app/core/retrieval.py`](backend/app/core/retrieval.py) | Query routing and fallback retrieval |
| [`backend/app/core/scraper.py`](backend/app/core/scraper.py) | Menu collection |
| [`backend/app/test/`](backend/app/test/) | API integration tests |

The [refresh workflow](.github/workflows/daily_scrape.yml) is configured for every four hours and manual runs. It requires repository secrets and an enabled workflow; the schedule is not proof that current menu data is available.

The API integration tests require a running backend and a separate test database/user. They write profile and food-log data. No test-pass count or deployment availability is claimed here.
