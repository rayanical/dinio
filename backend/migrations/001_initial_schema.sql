-- Neon PostgreSQL schema for MinuteEats (application + Better Auth + pgvector)
-- Idempotent: safe to re-run against an existing database.

CREATE EXTENSION IF NOT EXISTS vector;

-- ===== Application Tables =====

CREATE TABLE IF NOT EXISTS users (
    id VARCHAR PRIMARY KEY,
    email VARCHAR NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS goals (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    goal VARCHAR NOT NULL,
    success_metric VARCHAR,
    progress VARCHAR,
    calories_target INTEGER,
    protein_target INTEGER
);
CREATE INDEX IF NOT EXISTS idx_goals_user_id ON goals(user_id);

CREATE TABLE IF NOT EXISTS dietary_constraints (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    "constraint" VARCHAR NOT NULL,
    constraint_type VARCHAR NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dietary_constraints_user_id ON dietary_constraints(user_id);

CREATE TABLE IF NOT EXISTS diet_history (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    item VARCHAR NOT NULL,
    mealtime VARCHAR NOT NULL,
    calories DOUBLE PRECISION NOT NULL,
    protein_g DOUBLE PRECISION,
    carbs_g DOUBLE PRECISION,
    fat_g DOUBLE PRECISION,
    allergens VARCHAR[] NOT NULL DEFAULT '{}',
    diet_types VARCHAR[] NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_diet_history_user_date ON diet_history(user_id, date);

CREATE TABLE IF NOT EXISTS personal_menu (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item VARCHAR NOT NULL,
    calories DOUBLE PRECISION,
    allergens VARCHAR[],
    diet_types VARCHAR[]
);
CREATE INDEX IF NOT EXISTS idx_personal_menu_user_id ON personal_menu(user_id);

CREATE TABLE IF NOT EXISTS dining_hall_menu (
    id SERIAL PRIMARY KEY,
    item VARCHAR NOT NULL,
    dining_hall VARCHAR NOT NULL,
    station VARCHAR,
    last_updated DATE NOT NULL DEFAULT CURRENT_DATE,
    calories DOUBLE PRECISION,
    serving_size VARCHAR,
    fat_g DOUBLE PRECISION,
    sat_fat_g DOUBLE PRECISION,
    trans_fat_g DOUBLE PRECISION,
    cholesterol_mg DOUBLE PRECISION,
    sodium_mg DOUBLE PRECISION,
    carbs_g DOUBLE PRECISION,
    fiber_g DOUBLE PRECISION,
    sugars_g DOUBLE PRECISION,
    protein_g DOUBLE PRECISION,
    allergens VARCHAR[],
    diet_types VARCHAR[],
    availability_today VARCHAR[],
    ingredients VARCHAR[],
    embedding vector(1536),
    CONSTRAINT uix_item_dining_hall UNIQUE (item, dining_hall)
);
CREATE INDEX IF NOT EXISTS idx_dining_hall_menu_item ON dining_hall_menu(item);
CREATE INDEX IF NOT EXISTS idx_dining_hall_menu_hall ON dining_hall_menu(dining_hall);
CREATE INDEX IF NOT EXISTS idx_dining_hall_menu_last_updated ON dining_hall_menu(last_updated);
CREATE INDEX IF NOT EXISTS idx_dining_hall_menu_embedding_hnsw
    ON dining_hall_menu USING hnsw (embedding vector_cosine_ops);

-- ===== Better Auth Tables (prefixed auth_* so they never collide with app tables) =====

CREATE TABLE IF NOT EXISTS auth_user (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    "emailVerified" BOOLEAN NOT NULL DEFAULT FALSE,
    image TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_session (
    id TEXT PRIMARY KEY,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    token TEXT NOT NULL UNIQUE,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "userId" TEXT NOT NULL REFERENCES auth_user(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_auth_session_user_id ON auth_session("userId");

CREATE TABLE IF NOT EXISTS auth_account (
    id TEXT PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL REFERENCES auth_user(id) ON DELETE CASCADE,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMPTZ,
    "refreshTokenExpiresAt" TIMESTAMPTZ,
    scope TEXT,
    password TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auth_account_user_id ON auth_account("userId");

CREATE TABLE IF NOT EXISTS auth_verification (
    id TEXT PRIMARY KEY,
    identifier TEXT NOT NULL,
    value TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "createdAt" TIMESTAMPTZ DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auth_verification_identifier ON auth_verification(identifier);
