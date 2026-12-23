"""
UMass Amherst dining hall schedule and Eastern time helpers.
Single source of truth shared by food routes, retrieval, query parsing, and LLM generation.
"""

from datetime import datetime
import re
from typing import Any, Dict, List, Optional

from app.core.config import UMASS_TIMEZONE

DEFAULT_HALLS = ["Berkshire", "Franklin", "Hampshire", "Worcester"]

# Standard UMass Amherst Dining Commons hours in America/New_York (open_hour, close_hour)
# 24 means midnight (00:00).
HALL_HOURS: Dict[str, Dict[str, Any]] = {
    "Worcester": {"open": 7, "close": 24, "late_night": True, "hours_label": "7 AM - 12 AM"},
    "Berkshire": {"open": 11, "close": 24, "late_night": True, "hours_label": "11 AM - 12 AM"},
    "Franklin": {"open": 7, "close": 21, "late_night": False, "hours_label": "7 AM - 9 PM"},
    "Hampshire": {"open": 7, "close": 21, "late_night": False, "hours_label": "7 AM - 9 PM"},
}

EXPLICIT_MEAL_RE = re.compile(
    r"\b(breakfast|brunch|lunch|dinner|late\s*night|grab\s*'?\s*n\s*go)\b",
    re.IGNORECASE,
)

EXPLICIT_HALL_RE = re.compile(
    r"\b(worcester|berkshire|franklin|hampshire)\b",
    re.IGNORECASE,
)

RIGHT_NOW_RE = re.compile(
    r"\b(rn|right\s+now|currently|open\s+now|at\s+the\s+moment|available\s+now|"
    r"best\s+(place|dining\s+hall|hall|spot)\s+to\s+(eat|go)|where\s+should\s+i\s+(eat|go))\b",
    re.IGNORECASE,
)

INDULGENT_CRAVING_RE = re.compile(
    r"\b(big\s*back|cheat\s*meal|indulgent|comfort\s*food|junk\s*food|heavy|greasy|"
    r"sweet\s*tooth|craving\s+s(?:mth|omething)\s+sweet|dessert|treat\s+myself)\b",
    re.IGNORECASE,
)


def current_umass_datetime(now: Optional[datetime] = None) -> datetime:
    return now or datetime.now(UMASS_TIMEZONE)


def current_umass_meal(now: Optional[datetime] = None) -> str:
    dt = current_umass_datetime(now)
    hour = dt.hour
    if 6 <= hour < 11:
        return "Breakfast"
    if 11 <= hour < 16:
        return "Lunch"
    if 16 <= hour < 21:
        return "Dinner"
    return "Late Night"


def hall_open_status(hall: str, now: Optional[datetime] = None) -> Dict[str, Any]:
    dt = current_umass_datetime(now)
    hour = dt.hour
    cfg = HALL_HOURS.get(
        hall,
        {"open": 7, "close": 21, "late_night": False, "hours_label": "7 AM - 9 PM"},
    )
    is_open = cfg["open"] <= hour < cfg["close"]
    if is_open:
        if hour >= 21 and cfg["late_night"]:
            status_label = "Late Night open until 12 AM"
        else:
            close_txt = "12 AM" if cfg["close"] == 24 else f"{cfg['close'] - 12} PM"
            status_label = f"Open until {close_txt}"
    else:
        open_txt = f"{cfg['open']} AM" if cfg["open"] < 12 else f"{cfg['open'] - 12 or 12} PM"
        status_label = f"Opens at {open_txt}"
    return {
        "is_open": is_open,
        "status_label": status_label,
        "hours_label": cfg["hours_label"],
    }


def open_dining_halls(now: Optional[datetime] = None) -> List[str]:
    return [h for h in DEFAULT_HALLS if hall_open_status(h, now)["is_open"]]


def describe_current_dining_context(now: Optional[datetime] = None) -> str:
    dt = current_umass_datetime(now)
    meal = current_umass_meal(dt)
    time_label = dt.strftime("%-I:%M %p ET")
    open_list = []
    closed_list = []
    for hall in DEFAULT_HALLS:
        info = hall_open_status(hall, dt)
        if info["is_open"]:
            open_list.append(f"{hall} ({info['status_label']})")
        else:
            closed_list.append(f"{hall} ({info['status_label']})")
    open_txt = ", ".join(open_list) if open_list else "None (dining halls open at 7 AM)"
    closed_txt = ", ".join(closed_list) if closed_list else "None"
    return (
        f"Current UMass Amherst time: {time_label} (current meal period: {meal}). "
        f"Currently OPEN halls: {open_txt}. "
        f"Currently CLOSED halls: {closed_txt}."
    )


def has_explicit_meal(query: str) -> bool:
    return bool(EXPLICIT_MEAL_RE.search(query))


def has_explicit_hall(query: str) -> bool:
    return bool(EXPLICIT_HALL_RE.search(query))


def is_right_now_query(query: str) -> bool:
    return bool(RIGHT_NOW_RE.search(query))


def is_indulgent_craving(query: str) -> bool:
    return bool(INDULGENT_CRAVING_RE.search(query))
