import os
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv

backend_dir = Path(__file__).resolve().parent.parent.parent
env_path = backend_dir / ".env"
load_dotenv(env_path)

DATABASE_URL = os.getenv("DATABASE_URL")
DIRECT_DATABASE_URL = os.getenv("DIRECT_DATABASE_URL") or DATABASE_URL
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-6-luna")
INTERNAL_API_SECRET = os.getenv("INTERNAL_API_SECRET")
UMASS_TIMEZONE = ZoneInfo(os.getenv("APP_TIMEZONE", "America/New_York"))


def get_allowed_origins() -> list[str]:
    raw = os.getenv("ALLOWED_ORIGINS", "")
    origins = [origin.strip().rstrip("/") for origin in raw.split(",") if origin.strip()]
    defaults = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001",
    ]
    return list(dict.fromkeys([*defaults, *origins]))


def umass_today() -> date:
    return datetime.now(UMASS_TIMEZONE).date()
