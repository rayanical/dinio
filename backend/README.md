# MinuteEats Backend

FastAPI backend deployed as a Vercel Python serverless function backed by Neon Serverless PostgreSQL with `pgvector`.

## Stack

- FastAPI, Pydantic v2, SQLAlchemy 2, `psycopg[binary]` v3, `pgvector`
- OpenAI (`gpt-4o-mini` for RAG streaming and query routing, `text-embedding-3-small` for semantic search)
- BeautifulSoup4 and Requests for UMass Dining scraping

## Local setup

```sh
cd backend
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
```

Set `DATABASE_URL`, `DIRECT_DATABASE_URL`, and `OPENAI_API_KEY` in `backend/.env`, then run:

```sh
python -m app.scripts.update_data
uvicorn app.main:app --reload --port 8000
```

## Serverless deployment

Vercel auto-detects [`app/main.py`](app/main.py) as a FastAPI serverless function, and [`vercel.json`](vercel.json) configures `maxDuration: 300`. SQLAlchemy uses `NullPool` so short-lived invocations rely on Neon's PgBouncer `-pooler` endpoint instead of local connection pools.

## Tests

```sh
pytest -v app/test/test_api_unit.py
```
