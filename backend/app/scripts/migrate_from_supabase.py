#!/usr/bin/env python3
"""
Idempotent migration from Supabase PostgreSQL to Neon PostgreSQL.

Preserves all application tables, user profiles, goals, dietary constraints,
diet history, personal menus, and dining_hall_menu rows including pgvector
embeddings. Also seeds Better Auth auth_user records for migrated users so
they retain their exact user_id when signing in with Google or resetting
their password.

Usage:
    SUPABASE_DATABASE_URL="postgresql://..." \
    NEON_DATABASE_URL="postgresql://..." \
    python -m app.scripts.migrate_from_supabase
"""

import logging
import os
import sys
from pathlib import Path

from sqlalchemy import create_engine, text

backend_dir = Path(__file__).resolve().parent.parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from app.core.database import normalize_database_url  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logger = logging.getLogger(__name__)

MIGRATION_SQL = backend_dir / "migrations" / "001_initial_schema.sql"


def apply_schema(neon_engine) -> None:
    sql = MIGRATION_SQL.read_text(encoding="utf-8")
    with neon_engine.begin() as conn:
        for statement in [s.strip() for s in sql.split(";") if s.strip()]:
            conn.execute(text(statement))
    logger.info("Applied Neon schema from %s", MIGRATION_SQL.name)


def migrate_data(supabase_url: str, neon_url: str) -> dict[str, int]:
    src = create_engine(normalize_database_url(supabase_url))
    dst = create_engine(normalize_database_url(neon_url))

    apply_schema(dst)

    counts: dict[str, int] = {}

    with src.connect() as sconn, dst.begin() as dconn:
        # 1. Users + Better Auth auth_user seed
        users = sconn.execute(text("SELECT id, email FROM users")).mappings().all()
        for row in users:
            dconn.execute(
                text(
                    "INSERT INTO users (id, email) VALUES (:id, :email) "
                    "ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email"
                ),
                dict(row),
            )
            name = (row["email"].split("@")[0] if row["email"] else "UMass Student")
            dconn.execute(
                text(
                    'INSERT INTO auth_user (id, name, email, "emailVerified") '
                    "VALUES (:id, :name, :email, TRUE) "
                    "ON CONFLICT (id) DO NOTHING"
                ),
                {"id": row["id"], "name": name, "email": row["email"]},
            )
        counts["users"] = len(users)

        # 2. Goals
        goals = (
            sconn.execute(
                text(
                    "SELECT id, user_id, goal, success_metric, progress, calories_target, protein_target "
                    "FROM goals"
                )
            )
            .mappings()
            .all()
        )
        for row in goals:
            dconn.execute(
                text(
                    "INSERT INTO goals (id, user_id, goal, success_metric, progress, calories_target, protein_target) "
                    "VALUES (:id, :user_id, :goal, :success_metric, :progress, :calories_target, :protein_target) "
                    "ON CONFLICT (id) DO UPDATE SET "
                    "goal = EXCLUDED.goal, calories_target = EXCLUDED.calories_target, "
                    "protein_target = EXCLUDED.protein_target"
                ),
                dict(row),
            )
        counts["goals"] = len(goals)

        # 3. Dietary constraints
        constraints = (
            sconn.execute(text('SELECT id, user_id, "constraint", constraint_type FROM dietary_constraints'))
            .mappings()
            .all()
        )
        for row in constraints:
            dconn.execute(
                text(
                    'INSERT INTO dietary_constraints (id, user_id, "constraint", constraint_type) '
                    "VALUES (:id, :user_id, :constraint, :constraint_type) "
                    "ON CONFLICT (id) DO NOTHING"
                ),
                dict(row),
            )
        counts["dietary_constraints"] = len(constraints)

        # 4. Diet history
        history = (
            sconn.execute(
                text(
                    "SELECT id, user_id, date, item, mealtime, calories, protein_g, allergens, diet_types "
                    "FROM diet_history"
                )
            )
            .mappings()
            .all()
        )
        for row in history:
            dconn.execute(
                text(
                    "INSERT INTO diet_history (id, user_id, date, item, mealtime, calories, protein_g, allergens, diet_types) "
                    "VALUES (:id, :user_id, :date, :item, :mealtime, :calories, :protein_g, :allergens, :diet_types) "
                    "ON CONFLICT (id) DO NOTHING"
                ),
                dict(row),
            )
        counts["diet_history"] = len(history)

        # 5. Personal menu
        personal = (
            sconn.execute(text("SELECT id, user_id, item, calories, allergens, diet_types FROM personal_menu"))
            .mappings()
            .all()
        )
        for row in personal:
            dconn.execute(
                text(
                    "INSERT INTO personal_menu (id, user_id, item, calories, allergens, diet_types) "
                    "VALUES (:id, :user_id, :item, :calories, :allergens, :diet_types) "
                    "ON CONFLICT (id) DO NOTHING"
                ),
                dict(row),
            )
        counts["personal_menu"] = len(personal)

        # 6. Dining hall menu + pgvector embeddings
        menu_rows = (
            sconn.execute(
                text(
                    "SELECT id, item, dining_hall, last_updated, calories, serving_size, "
                    "fat_g, sat_fat_g, trans_fat_g, cholesterol_mg, sodium_mg, carbs_g, "
                    "fiber_g, sugars_g, protein_g, allergens, diet_types, availability_today, "
                    "ingredients, embedding::text AS embedding_text "
                    "FROM dining_hall_menu"
                )
            )
            .mappings()
            .all()
        )
        for row in menu_rows:
            payload = dict(row)
            dconn.execute(
                text(
                    "INSERT INTO dining_hall_menu ("
                    "id, item, dining_hall, last_updated, calories, serving_size, "
                    "fat_g, sat_fat_g, trans_fat_g, cholesterol_mg, sodium_mg, carbs_g, "
                    "fiber_g, sugars_g, protein_g, allergens, diet_types, availability_today, "
                    "ingredients, embedding"
                    ") VALUES ("
                    ":id, :item, :dining_hall, :last_updated, :calories, :serving_size, "
                    ":fat_g, :sat_fat_g, :trans_fat_g, :cholesterol_mg, :sodium_mg, :carbs_g, "
                    ":fiber_g, :sugars_g, :protein_g, :allergens, :diet_types, :availability_today, "
                    ":ingredients, CAST(:embedding_text AS vector)"
                    ") ON CONFLICT (item, dining_hall) DO UPDATE SET "
                    "last_updated = EXCLUDED.last_updated, calories = EXCLUDED.calories, "
                    "protein_g = EXCLUDED.protein_g, availability_today = EXCLUDED.availability_today, "
                    "embedding = COALESCE(EXCLUDED.embedding, dining_hall_menu.embedding)"
                ),
                payload,
            )
        counts["dining_hall_menu"] = len(menu_rows)

        # Reset serial sequences so future inserts never collide with migrated IDs.
        for table in ("goals", "dietary_constraints", "diet_history", "personal_menu", "dining_hall_menu"):
            dconn.execute(
                text(
                    f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), "
                    f"COALESCE((SELECT MAX(id) FROM {table}), 1), true)"
                )
            )

    logger.info("Migration complete: %s", counts)
    return counts


def main() -> None:
    supabase_url = os.getenv("SUPABASE_DATABASE_URL")
    neon_url = os.getenv("NEON_DATABASE_URL") or os.getenv("DIRECT_DATABASE_URL") or os.getenv("DATABASE_URL")

    if not supabase_url or not neon_url:
        raise SystemExit("Set SUPABASE_DATABASE_URL and NEON_DATABASE_URL before running migration.")

    migrate_data(supabase_url, neon_url)


if __name__ == "__main__":
    main()
