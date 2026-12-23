import logging
import os
from typing import Generator, Optional

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, declarative_base, sessionmaker
from sqlalchemy.pool import NullPool

from app.core.config import DATABASE_URL, DIRECT_DATABASE_URL

logger = logging.getLogger(__name__)

Base = declarative_base()

_engine: Optional[Engine] = None
_session_factory: Optional[sessionmaker] = None


def normalize_database_url(url: str) -> str:
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://") :]
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url[len("postgresql://") :]
    return url


def _build_engine(raw_url: str) -> Engine:
    url = normalize_database_url(raw_url)
    if url.startswith("sqlite"):
        return create_engine(url, connect_args={"check_same_thread": False})

    # Neon pooled connections handle connection pooling server-side via PgBouncer.
    # NullPool avoids exhausting connections across short-lived Vercel serverless invocations.
    return create_engine(
        url,
        poolclass=NullPool,
        pool_pre_ping=True,
    )


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        raw_url = os.getenv("DATABASE_URL") or DATABASE_URL
        if not raw_url:
            raise ValueError("DATABASE_URL is not configured")
        _engine = _build_engine(raw_url)
    return _engine


def get_direct_engine() -> Engine:
    raw_url = os.getenv("DIRECT_DATABASE_URL") or DIRECT_DATABASE_URL or os.getenv("DATABASE_URL") or DATABASE_URL
    if not raw_url:
        raise ValueError("DATABASE_URL or DIRECT_DATABASE_URL is not configured")
    return _build_engine(raw_url)


def get_session_factory() -> sessionmaker:
    global _session_factory
    if _session_factory is None:
        _session_factory = sessionmaker(autocommit=False, autoflush=False, bind=get_engine())
    return _session_factory


def SessionLocal() -> Session:
    return get_session_factory()()


def reset_engine() -> None:
    global _engine, _session_factory
    if _engine is not None:
        _engine.dispose()
    _engine = None
    _session_factory = None


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def ensure_schema(target_engine: Optional[Engine] = None) -> None:
    """Idempotently enable pgvector, create application tables, and add vector index."""
    import app.models  # noqa: F401

    eng = target_engine or get_direct_engine()
    is_postgres = eng.dialect.name == "postgresql"

    if is_postgres:
        with eng.begin() as conn:
            conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))

    Base.metadata.create_all(bind=eng)

    if is_postgres:
        with eng.begin() as conn:
            conn.execute(text("ALTER TABLE dining_hall_menu ADD COLUMN IF NOT EXISTS station VARCHAR"))
            conn.execute(text("ALTER TABLE diet_history ADD COLUMN IF NOT EXISTS carbs_g DOUBLE PRECISION"))
            conn.execute(text("ALTER TABLE diet_history ADD COLUMN IF NOT EXISTS fat_g DOUBLE PRECISION"))
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS idx_dining_hall_menu_last_updated "
                    "ON dining_hall_menu (last_updated)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS idx_dining_hall_menu_embedding_hnsw "
                    "ON dining_hall_menu USING hnsw (embedding vector_cosine_ops)"
                )
            )
