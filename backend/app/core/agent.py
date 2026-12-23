"""
Native multi-step tool-calling chat agent for MinuteEats.

Uses OpenAI function calling (parallel + multi-round up to MAX_TOOL_ROUNDS) so the
model handles arbitrary multi-step requests, time/open-hall defaults (overridable
whenever the user asks about another meal/hall), protein-density ranking, daily log
variety awareness, meal-log proposals, hall rankings, and similar-dish lookups
without hardcoded intent or slang regexes.
"""

from __future__ import annotations

from datetime import date, timedelta
import json
import logging
import re
from typing import Any, Dict, Iterator, List, Optional, Tuple

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import umass_today
from app.core.dining_schedule import (
    DEFAULT_HALLS,
    current_umass_meal,
    describe_current_dining_context,
    hall_open_status,
    open_dining_halls,
)
from app.core.nutrition import (
    goal_to_targets,
    is_high_protein_dish,
    protein_density_score,
    protein_per_100kcal,
)
from app.core.openai_client import build_completion_params, get_openai_client
from app.core.retrieval import resolve_menu_date, search_menu_items
from app.core.semantic_retrieval import semantic_search
from app.models import DietHistory, DiningHallMenu, Goal, PGVECTOR_AVAILABLE

logger = logging.getLogger(__name__)

MAX_TOOL_ROUNDS = 6
FOLLOWUP_MARKER = "FOLLOWUPS:"

DIET_CANONICAL_MAP = {
    "vegan": "Plant Based",
    "plant based": "Plant Based",
    "plant-based": "Plant Based",
    "gluten free": "Gluten-Free",
    "gluten-free": "Gluten-Free",
}

AGENT_TOOLS: List[Dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "search_menu",
            "description": (
                "Search today's UMass Amherst dining hall menus using hybrid keyword + semantic vector search. "
                "Supports cravings/vibes, halls, meals (can query future meals like dinner even during breakfast!), "
                "open-now filtering, diet tags (use 'Plant Based' for vegan), keyword exclusions (e.g. avoid foods already eaten today), "
                "calorie/protein bounds, and sorting (including protein_density for lean high-protein picks)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": (
                            "Optional dish name or descriptive search terms for semantic matching "
                            "(e.g., 'grilled chicken', 'sweet pancakes waffles french toast pastry muffin', 'spicy noodles')."
                        ),
                    },
                    "dining_halls": {
                        "type": "array",
                        "items": {"type": "string", "enum": ["Berkshire", "Worcester", "Franklin", "Hampshire"]},
                        "description": "Filter to one or more dining halls. Explicitly passing halls overrides UI filter defaults.",
                    },
                    "meals": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Meal periods (lowercase: 'breakfast', 'lunch', 'dinner', 'late night', 'brunch', \"grab' n go\"). Explicitly passing meals overrides current-time/UI defaults (e.g. querying 'dinner' during breakfast).",
                    },
                    "open_now_only": {
                        "type": "boolean",
                        "description": "Set true ONLY when the user wants food right now. Leave false when planning ahead for later meals or asking about a specific hall.",
                    },
                    "diets": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Required diet tags (e.g., 'Plant Based' for vegan, 'Vegetarian', 'Halal', 'Kosher', 'Gluten-Free'). Omit to use profile defaults; pass [] to explicitly override profile diets.",
                    },
                    "exclude_allergens": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Additional allergens to exclude beyond the user's saved profile allergies.",
                    },
                    "exclude_keywords": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Words/ingredients/dishes to exclude (e.g. dishes the user already ate today or dislikes like ['eggs', 'chicken']).",
                    },
                    "min_calories": {"type": "number"},
                    "max_calories": {"type": "number"},
                    "min_protein": {
                        "type": "number",
                        "description": "Minimum protein per single serving. Leave omitted and use sort_by='protein_density' for general high-protein requests because UMass servings are small (often 10-18g each).",
                    },
                    "sort_by": {
                        "type": "string",
                        "enum": ["relevance", "protein_density", "protein_desc", "calories_asc", "calories_desc"],
                        "description": "Sort order. Use 'protein_density' for high-protein/lean requests (ranks by g protein per 100 kcal), 'protein_desc' for max raw protein, 'calories_desc' for indulgent/hearty cravings, 'calories_asc' for lighter options.",
                    },
                    "limit": {"type": "integer", "minimum": 1, "maximum": 15},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "rank_best_hall",
            "description": (
                "Rank all 4 UMass dining halls (Worcester, Berkshire, Franklin, Hampshire) for a meal period "
                "using open/closed hours, user diets/allergies, and standout dishes (using protein density for high-protein focus)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "meal": {
                        "type": "string",
                        "description": "Meal period (e.g. 'Breakfast', 'Lunch', 'Dinner', 'Late Night'). Defaults to current Eastern meal.",
                    },
                    "focus": {
                        "type": "string",
                        "enum": ["balanced", "high_protein", "low_calorie", "indulgent"],
                        "description": "Scoring focus for ranking halls.",
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "propose_meal_log",
            "description": (
                "Match food items the user says they already ate (or explicitly asks to log) against today's UMass menus "
                "and display an interactive one-tap Confirm & Log card in the UI."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "items": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "dish_query": {"type": "string", "description": "Dish name to match (e.g. 'grilled chicken', 'waffles')."},
                                "servings": {"type": "number", "description": "Number of servings (default 1.0)."},
                                "dining_hall": {
                                    "type": "string",
                                    "enum": ["Berkshire", "Worcester", "Franklin", "Hampshire"],
                                },
                            },
                            "required": ["dish_query"],
                        },
                        "minItems": 1,
                    },
                    "meal": {
                        "type": "string",
                        "description": "Meal period to log under (e.g. 'Breakfast', 'Lunch', 'Dinner', 'Late Night'). Defaults to current Eastern meal.",
                    },
                },
                "required": ["items"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "find_similar_dishes",
            "description": (
                "Given a dish_id from an earlier search_menu result, find the closest alternative dishes across "
                "UMass dining halls using vector similarity (great for swaps or finding similar options at another hall)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "dish_id": {"type": "integer"},
                    "dining_hall": {
                        "type": "string",
                        "enum": ["Berkshire", "Worcester", "Franklin", "Hampshire"],
                        "description": "Optional dining hall filter for the similar dishes.",
                    },
                    "limit": {"type": "integer", "minimum": 1, "maximum": 10},
                },
                "required": ["dish_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_daily_nutrition",
            "description": (
                "Fetch the user's logged food history for today, daily macro totals vs targets, remaining calorie/protein budget, "
                "and optionally their 7-day logging streak and weekly totals."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "include_weekly_trend": {
                        "type": "boolean",
                        "description": "Include 7-day totals and active logging streak.",
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "propose_profile_update",
            "description": (
                "Propose an update to the user's saved profile preferences (dislikes, allergies, diets, liked cuisines, "
                "health goal, or daily calorie/protein targets) and show a confirmation card in chat. "
                "NEVER writes to the database until the user clicks Save Preference. "
                "Use whenever the user expresses a lasting dislike ('ew I don't like tofu'), allergy ('I'm allergic to shellfish'), "
                "diet change ('I went vegetarian'), cuisine preference, or goal/target update ('bump my protein goal to 170g')."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "add_dislikes": {"type": "array", "items": {"type": "string"}},
                    "remove_dislikes": {"type": "array", "items": {"type": "string"}},
                    "add_allergies": {"type": "array", "items": {"type": "string"}},
                    "remove_allergies": {"type": "array", "items": {"type": "string"}},
                    "add_diets": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Diet names like 'Vegan', 'Vegetarian', 'Halal', 'Kosher', 'Gluten-Free'.",
                    },
                    "remove_diets": {"type": "array", "items": {"type": "string"}},
                    "add_liked_cuisines": {"type": "array", "items": {"type": "string"}},
                    "remove_liked_cuisines": {"type": "array", "items": {"type": "string"}},
                    "goal": {
                        "type": "string",
                        "description": "Optional health goal (e.g., 'Lose Weight', 'Maintain Weight', 'Gain Muscle / Weight').",
                    },
                    "calories_target": {"type": "integer"},
                    "protein_target": {"type": "integer"},
                    "summary": {
                        "type": "string",
                        "description": "Short human-friendly label for the confirmation card (e.g., 'Add Tofu to your dislikes').",
                    },
                },
            },
        },
    },
]


def _serialize_item_card(item: DiningHallMenu) -> Dict[str, Any]:
    return {
        "id": item.id,
        "item": item.item,
        "dining_hall": item.dining_hall,
        "station": getattr(item, "station", None),
        "calories": float(item.calories) if item.calories is not None else None,
        "protein_g": float(item.protein_g) if item.protein_g is not None else None,
        "carbs_g": float(item.carbs_g) if item.carbs_g is not None else None,
        "fat_g": float(item.fat_g) if item.fat_g is not None else None,
        "diet_types": item.diet_types or [],
        "availability_today": item.availability_today or [],
    }


def _serialize_item_for_llm(item: DiningHallMenu) -> Dict[str, Any]:
    return {
        "id": item.id,
        "item": item.item,
        "dining_hall": item.dining_hall,
        "station": getattr(item, "station", None),
        "calories": round(item.calories, 1) if item.calories is not None else None,
        "protein_g": round(item.protein_g, 1) if item.protein_g is not None else None,
        "protein_per_100kcal": protein_per_100kcal(item.protein_g, item.calories),
        "carbs_g": round(item.carbs_g, 1) if item.carbs_g is not None else None,
        "fat_g": round(item.fat_g, 1) if item.fat_g is not None else None,
        "sugars_g": round(item.sugars_g, 1) if item.sugars_g is not None else None,
        "availability_today": item.availability_today or [],
        "diet_types": item.diet_types or [],
        "allergens": item.allergens or [],
    }


def _normalize_diets(diets: Optional[List[str]]) -> List[str]:
    out: List[str] = []
    for d in diets or []:
        if not d or not d.strip():
            continue
        canon = DIET_CANONICAL_MAP.get(d.strip().lower(), d.strip())
        if canon not in out:
            out.append(canon)
    return out


def _describe_tool_calls(tool_calls: List[Dict[str, Any]]) -> str:
    parts: List[str] = []
    for tc in tool_calls:
        name = tc["name"]
        try:
            args = json.loads(tc["args"]) if tc["args"] else {}
        except json.JSONDecodeError:
            args = {}
        if name == "propose_meal_log":
            items = args.get("items") or []
            label = items[0].get("dish_query", "meal") if items and isinstance(items[0], dict) else "meal"
            parts.append(f"matching {label}")
        elif name == "search_menu":
            meal = (args.get("meals") or [None])[0]
            halls = args.get("dining_halls") or []
            if meal and halls:
                parts.append(f"searching {', '.join(halls)} {meal}")
            elif meal:
                parts.append(f"searching {meal} menus")
            elif halls:
                parts.append(f"searching {', '.join(halls)}")
            else:
                parts.append("searching UMass menus")
        elif name == "rank_best_hall":
            meal = args.get("meal") or current_umass_meal()
            parts.append(f"ranking dining halls for {meal}")
        elif name == "find_similar_dishes":
            parts.append("finding similar dishes")
        elif name == "get_daily_nutrition":
            parts.append("checking your daily log")
        elif name == "propose_profile_update":
            parts.append("preparing preference update")
    if not parts:
        return "Checking UMass dining menus..."
    joined = " & ".join(dict.fromkeys(parts))
    return joined[0].upper() + joined[1:] + "..."


class _FollowupStreamFilter:
    """
    Incrementally streams text while stripping a trailing `FOLLOWUPS: [...]` line
    without leaking the marker into visible chat output.
    """

    def __init__(self) -> None:
        self._buf = ""
        self._capturing_followups = False
        self._followup_buf = ""

    def feed(self, chunk: str) -> str:
        if self._capturing_followups:
            self._followup_buf += chunk
            return ""

        self._buf += chunk
        idx = self._buf.find(FOLLOWUP_MARKER)
        if idx != -1:
            emit = self._buf[:idx].rstrip()
            self._followup_buf = self._buf[idx + len(FOLLOWUP_MARKER) :]
            self._buf = ""
            self._capturing_followups = True
            return emit

        keep = len(FOLLOWUP_MARKER) + 2
        if len(self._buf) <= keep:
            return ""
        emit = self._buf[:-keep]
        self._buf = self._buf[-keep:]
        return emit

    def finish(self) -> Tuple[str, List[str]]:
        trailing_text = ""
        if not self._capturing_followups and self._buf:
            idx = self._buf.find(FOLLOWUP_MARKER)
            if idx != -1:
                trailing_text = self._buf[:idx].rstrip()
                self._followup_buf = self._buf[idx + len(FOLLOWUP_MARKER) :]
                self._capturing_followups = True
            else:
                trailing_text = self._buf
            self._buf = ""

        suggestions: List[str] = []
        if self._capturing_followups and self._followup_buf.strip():
            raw = self._followup_buf.strip()
            match = re.search(r"\[.*\]", raw, flags=re.DOTALL)
            if match:
                try:
                    parsed = json.loads(match.group(0))
                    if isinstance(parsed, list):
                        suggestions = [str(s).strip() for s in parsed if str(s).strip()][:3]
                except json.JSONDecodeError:
                    suggestions = []
        return trailing_text, suggestions


def _matches_excluded_keywords(item: DiningHallMenu, exclude_keywords: List[str]) -> bool:
    if not exclude_keywords:
        return False
    haystack = " ".join(
        [
            item.item or "",
            getattr(item, "station", None) or "",
            " ".join(item.ingredients or []),
        ]
    ).lower()
    return any(kw in haystack for kw in exclude_keywords)


def _execute_search_menu(
    args: Dict[str, Any],
    db: Session,
    user_profile: Optional[Dict],
    manual_filters: Optional[Dict],
    current_date: Optional[date],
) -> Tuple[List[DiningHallMenu], Dict[str, Any]]:
    resolved_date = resolve_menu_date(db, current_date)

    # UI manual filters act as DEFAULTS when the tool call omits halls/meals.
    # Explicit tool arguments ALWAYS win (e.g., querying dinner during breakfast!).
    explicit_halls = args.get("dining_halls")
    explicit_meals = args.get("meals")

    halls = list(explicit_halls) if explicit_halls is not None else list((manual_filters or {}).get("dining_halls") or [])
    meals = list(explicit_meals) if explicit_meals is not None else list((manual_filters or {}).get("meals") or [])

    if args.get("open_now_only") and not explicit_halls:
        open_halls = open_dining_halls()
        if open_halls:
            if halls:
                halls = [h for h in halls if h in open_halls] or open_halls
            else:
                halls = open_halls

    # Diets default to user profile when omitted, but allow explicit override (e.g. diets=[]).
    if "diets" in args and args["diets"] is not None:
        diets = _normalize_diets(args["diets"])
    else:
        diets = _normalize_diets((user_profile or {}).get("diets"))

    # User profile allergies are ALWAYS enforced as a hard safety exclusion.
    allergies = list(args.get("exclude_allergens") or [])
    if user_profile and user_profile.get("allergies"):
        for a in user_profile["allergies"]:
            if a and a not in allergies:
                allergies.append(a)

    exclude_keywords = [
        str(k).strip().lower()
        for k in (args.get("exclude_keywords") or [])
        if str(k).strip()
    ]

    min_cal = args.get("min_calories")
    max_cal = args.get("max_calories")
    min_pro = args.get("min_protein")
    sort_by = args.get("sort_by") or "relevance"
    limit = max(1, min(int(args.get("limit") or 10), 15))
    query_text = (args.get("query") or "").strip()

    is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"
    items_by_id: Dict[int, DiningHallMenu] = {}
    scores: Dict[int, float] = {}

    # 1. Semantic pgvector search when a descriptive query/vibe is provided on Postgres.
    if query_text and is_pg and PGVECTOR_AVAILABLE:
        try:
            sem_items = semantic_search(
                query=query_text,
                db=db,
                limit=max(limit * 3, 25),
                similarity_threshold=0.20,
                required_diets=diets or None,
                excluded_allergens=allergies or None,
                dining_halls=halls or None,
                meals=meals or None,
                current_date=resolved_date,
            )
            for idx, item in enumerate(sem_items):
                if min_cal is not None and (item.calories is None or item.calories < min_cal):
                    continue
                if max_cal is not None and (item.calories is None or item.calories > max_cal):
                    continue
                if min_pro is not None and (item.protein_g is None or item.protein_g < min_pro):
                    continue
                if _matches_excluded_keywords(item, exclude_keywords):
                    continue
                items_by_id[item.id] = item
                scores[item.id] = 1.0 - idx * 0.02
        except Exception as e:
            logger.warning("Agent semantic_search failed, using SQL fallback: %s", e)

    # 2. Deterministic SQL search (fetch a broad pool for protein_density or broad empty-query browsing).
    sql_sort = sort_by if sort_by in ("protein_desc", "calories_asc", "calories_desc") else "protein_desc"
    sql_limit = max(limit * 6, 100) if (sort_by in ("protein_density", "calories_asc") or not query_text) else max(limit * 3, 30)
    sql_filters: Dict[str, Any] = {
        "dining_halls": halls,
        "meals": meals,
        "diets": diets,
        "allergies": allergies,
        "min_calories": min_cal,
        "max_calories": max_cal,
        "min_protein": min_pro,
    }
    if query_text and len(query_text.split()) <= 3:
        sql_filters["item_name"] = query_text

    sql_items = search_menu_items(
        db=db,
        filters=sql_filters,
        limit=sql_limit,
        sort_by=sql_sort,
        current_date=resolved_date,
    )
    if not sql_items and sql_filters.get("item_name"):
        sql_filters.pop("item_name", None)
        sql_items = search_menu_items(
            db=db,
            filters=sql_filters,
            limit=sql_limit,
            sort_by=sql_sort,
            current_date=resolved_date,
        )

    for idx, item in enumerate(sql_items):
        if _matches_excluded_keywords(item, exclude_keywords):
            continue
        if item.id not in items_by_id:
            items_by_id[item.id] = item
            scores[item.id] = 0.75 - idx * 0.01
        else:
            scores[item.id] += 0.25

    items = list(items_by_id.values())

    # Filter out trace condiments/garnishes (< 25 kcal) when sorting by calories_asc or protein_density
    # if we have enough substantial dishes.
    if sort_by in ("protein_density", "calories_asc"):
        substantial = [i for i in items if (i.calories or 0) >= 35]
        if len(substantial) >= min(3, len(items)):
            items = substantial

    if sort_by == "protein_density":
        items.sort(
            key=lambda i: (
                -protein_density_score(i.protein_g, i.calories),
                -(i.protein_g or 0.0),
                -scores.get(i.id, 0.0),
            )
        )
    elif sort_by == "protein_desc":
        items.sort(key=lambda i: (-(i.protein_g or 0.0), -protein_density_score(i.protein_g, i.calories)))
    elif sort_by == "calories_asc":
        items.sort(key=lambda i: ((i.calories if i.calories is not None else 99999.0), -scores.get(i.id, 0.0)))
    elif sort_by == "calories_desc":
        items.sort(key=lambda i: (-(i.calories or 0.0), -scores.get(i.id, 0.0)))
    elif not query_text:
        # Broad browsing with no search query: prefer substantial entrees and interleave across halls
        # so results aren't monopolized alphabetically by Berkshire A-G items.
        substantial = [i for i in items if (i.calories or 0) >= 80]
        pool = substantial if len(substantial) >= limit else items
        pool.sort(key=lambda i: (-protein_density_score(i.protein_g, i.calories), -(i.calories or 0.0)))
        by_hall: Dict[str, List[DiningHallMenu]] = {}
        for item in pool:
            by_hall.setdefault(item.dining_hall, []).append(item)
        interleaved: List[DiningHallMenu] = []
        hall_lists = list(by_hall.values())
        idx = 0
        while len(interleaved) < limit and any(idx < len(lst) for lst in hall_lists):
            for lst in hall_lists:
                if idx < len(lst):
                    interleaved.append(lst[idx])
                    if len(interleaved) >= limit:
                        break
            idx += 1
        items = interleaved
    else:
        items.sort(key=lambda i: -scores.get(i.id, 0.0))

    selected = items[:limit]
    relaxed_note: Optional[str] = None

    # Never dead-end on an overly strict per-serving macro floor (e.g. min_protein=25 when UMass servings are 12-18g).
    # Keep hard safety/scope constraints (allergies, diets, halls, meals, exclusions) intact and relax only numeric bounds.
    if not selected and (min_pro is not None or min_cal is not None or max_cal is not None):
        relaxed_filters: Dict[str, Any] = {
            "dining_halls": halls,
            "meals": meals,
            "diets": diets,
            "allergies": allergies,
        }
        relaxed_items = [
            i
            for i in search_menu_items(
                db=db,
                filters=relaxed_filters,
                limit=80,
                sort_by="protein_desc" if min_pro is not None else sql_sort,
                current_date=resolved_date,
            )
            if not _matches_excluded_keywords(i, exclude_keywords)
        ]
        if min_pro is not None:
            relaxed_items.sort(key=lambda i: (-protein_density_score(i.protein_g, i.calories), -(i.protein_g or 0.0)))
        if relaxed_items:
            selected = relaxed_items[:limit]
            relaxed_note = (
                "No single serving met the strict macro threshold; showing top matching dishes sorted by "
                "protein density (students can easily stack 2 servings)."
            )

    payload: Dict[str, Any] = {
        "count": len(selected),
        "menu_date": resolved_date.isoformat(),
        "applied_halls": halls or "all",
        "applied_meals": meals or "all",
        "items": [_serialize_item_for_llm(i) for i in selected],
    }
    if relaxed_note:
        payload["note"] = relaxed_note
    elif not selected:
        payload["hint"] = "0 items matched these exact filters; try broadening meals, halls, or query terms."
    return selected, payload


def _execute_rank_best_hall(
    args: Dict[str, Any],
    db: Session,
    user_profile: Optional[Dict],
    current_date: Optional[date],
) -> Tuple[List[DiningHallMenu], Dict[str, Any]]:
    target_meal = args.get("meal") or current_umass_meal()
    focus = args.get("focus") or "balanced"
    resolved_date = resolve_menu_date(db, current_date)

    filters: Dict[str, Any] = {
        "diets": _normalize_diets((user_profile or {}).get("diets")),
        "allergies": (user_profile or {}).get("allergies") or [],
        "meal": target_meal.lower(),
    }
    matched = search_menu_items(
        db=db,
        filters=filters,
        limit=400,
        sort_by="calories_desc" if focus == "indulgent" else "protein_desc",
        current_date=resolved_date,
    )
    used_meal_filter = True
    if not matched:
        used_meal_filter = False
        filters.pop("meal", None)
        matched = search_menu_items(
            db=db,
            filters=filters,
            limit=400,
            sort_by="calories_desc" if focus == "indulgent" else "protein_desc",
            current_date=resolved_date,
        )

    by_hall: Dict[str, List[DiningHallMenu]] = {h: [] for h in DEFAULT_HALLS}
    for item in matched:
        if item.dining_hall in by_hall:
            by_hall[item.dining_hall].append(item)

    rankings = []
    top_cards: List[DiningHallMenu] = []
    for hall in DEFAULT_HALLS:
        items = by_hall[hall]
        open_info = hall_open_status(hall)
        high_pro = sum(1 for i in items if is_high_protein_dish(i.protein_g, i.calories))
        low_cal = sum(
            1 for i in items if i.calories is not None and 60 <= i.calories <= 450 and protein_per_100kcal(i.protein_g, i.calories) >= 5.0
        )
        indulgent = sum(1 for i in items if (i.calories or 0) >= 220)

        if focus == "high_protein":
            metric = high_pro * 3.5
            picks = sorted(items, key=lambda i: (-protein_density_score(i.protein_g, i.calories), -(i.protein_g or 0)))[:3]
        elif focus == "low_calorie":
            metric = low_cal * 2.5
            picks = sorted(
                [i for i in items if (i.calories or 0) >= 40] or items,
                key=lambda i: (-protein_per_100kcal(i.protein_g, i.calories), i.calories or 9999),
            )[:3]
        elif focus == "indulgent":
            metric = indulgent * 2.5
            picks = sorted(items, key=lambda i: -(i.calories or 0))[:3]
        else:
            metric = high_pro * 2.5 + min(len(items), 40) * 0.5
            picks = sorted(items, key=lambda i: (-protein_density_score(i.protein_g, i.calories), -(i.protein_g or 0)))[:3]

        score = (35.0 if open_info["is_open"] else 0.0) + min(len(items), 40) * 0.5 + metric
        rankings.append(
            {
                "dining_hall": hall,
                "score": round(score, 1),
                "is_open": open_info["is_open"],
                "status_label": open_info["status_label"],
                "matching_dishes": len(items),
                "high_protein_count": high_pro,
                "top_picks": [_serialize_item_for_llm(p) for p in picks],
                "_orm_picks": picks,
            }
        )

    rankings.sort(key=lambda r: (-r["score"], -r["matching_dishes"]))
    if rankings:
        top_cards = rankings[0]["_orm_picks"][:3]
    for r in rankings:
        r.pop("_orm_picks", None)

    return top_cards, {
        "meal": target_meal,
        "meal_filtered": used_meal_filter,
        "focus": focus,
        "winner": rankings[0]["dining_hall"] if rankings else None,
        "rankings": rankings,
    }


def _execute_propose_meal_log(
    args: Dict[str, Any],
    db: Session,
    manual_filters: Optional[Dict],
    current_date: Optional[date],
) -> Tuple[Optional[Dict[str, Any]], Dict[str, Any]]:
    raw_items = args.get("items") or []
    if not raw_items:
        return None, {"matched": [], "error": "No items specified"}

    default_halls = (manual_filters or {}).get("dining_halls") or []
    default_meals = (manual_filters or {}).get("meals") or []
    meal_name = args.get("meal") or (default_meals[0] if default_meals else current_umass_meal())
    resolved_date = resolve_menu_date(db, current_date)
    is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"

    matched_proposals: List[Dict[str, Any]] = []
    unmatched: List[str] = []

    for req_item in raw_items[:6]:
        dish_query = str(req_item.get("dish_query") or "").strip()
        if not dish_query:
            continue
        hall = req_item.get("dining_hall") or (default_halls[0] if len(default_halls) == 1 else None)
        servings = max(0.25, min(float(req_item.get("servings") or 1.0), 6.0))

        matches = search_menu_items(
            db=db,
            filters={"item_name": dish_query, "dining_hall": hall},
            limit=3,
            current_date=resolved_date,
        )
        if not matches and hall:
            matches = search_menu_items(
                db=db,
                filters={"item_name": dish_query},
                limit=3,
                current_date=resolved_date,
            )
        if not matches and is_pg and PGVECTOR_AVAILABLE:
            try:
                matches = semantic_search(
                    query=dish_query,
                    db=db,
                    limit=3,
                    similarity_threshold=0.25,
                    dining_hall=hall,
                    current_date=resolved_date,
                )
            except Exception:
                matches = []
        if not matches:
            words = [w for w in re.split(r"\W+", dish_query) if len(w) >= 4]
            for w in words[:2]:
                matches = search_menu_items(
                    db=db,
                    filters={"item_name": w, "dining_hall": hall},
                    limit=3,
                    current_date=resolved_date,
                )
                if matches:
                    break

        if not matches:
            unmatched.append(dish_query)
            continue

        best = matches[0]
        unit_cal = float(best.calories or 0.0)
        unit_pro = float(best.protein_g or 0.0)
        unit_carbs = float(best.carbs_g or 0.0)
        unit_fat = float(best.fat_g or 0.0)
        matched_proposals.append(
            {
                "id": best.id,
                "item": best.item,
                "dining_hall": best.dining_hall,
                "station": getattr(best, "station", None),
                "servings": servings,
                "unit_calories": round(unit_cal, 1),
                "unit_protein_g": round(unit_pro, 1),
                "unit_carbs_g": round(unit_carbs, 1),
                "unit_fat_g": round(unit_fat, 1),
                "calories": round(unit_cal * servings, 1),
                "protein_g": round(unit_pro * servings, 1),
                "carbs_g": round(unit_carbs * servings, 1),
                "fat_g": round(unit_fat * servings, 1),
            }
        )

    if not matched_proposals:
        return None, {"matched": [], "unmatched": unmatched, "note": "No matching menu items found."}

    proposal = {"meal": meal_name, "items": matched_proposals}
    return proposal, {
        "status": "proposal_shown_to_user",
        "meal": meal_name,
        "matched": matched_proposals,
        "unmatched": unmatched,
        "total_calories": round(sum(i["calories"] for i in matched_proposals), 1),
        "total_protein_g": round(sum(i["protein_g"] for i in matched_proposals), 1),
    }


def _execute_find_similar_dishes(
    args: Dict[str, Any],
    db: Session,
    user_profile: Optional[Dict],
    current_date: Optional[date],
) -> Tuple[List[DiningHallMenu], Dict[str, Any]]:
    dish_id = int(args["dish_id"])
    hall_filter = args.get("dining_hall")
    limit = max(1, min(int(args.get("limit") or 5), 10))

    source = db.query(DiningHallMenu).filter(DiningHallMenu.id == dish_id).first()
    if not source:
        return [], {"error": f"Dish id {dish_id} not found"}

    resolved_date = resolve_menu_date(db, current_date)
    is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"
    excluded_allergens = {a.lower() for a in ((user_profile or {}).get("allergies") or [])}

    candidates: List[DiningHallMenu] = []
    if is_pg and PGVECTOR_AVAILABLE:
        try:
            hall_clause = "AND LOWER(m.dining_hall) = LOWER(:hall)" if hall_filter else ""
            params: Dict[str, Any] = {
                "item_id": dish_id,
                "latest_date": resolved_date,
                "limit": limit * 2,
            }
            if hall_filter:
                params["hall"] = hall_filter
            rows = db.execute(
                text(
                    f"""
                    SELECT m.id
                    FROM dining_hall_menu m
                    JOIN dining_hall_menu src ON src.id = :item_id
                    WHERE m.id != :item_id
                      AND m.last_updated = :latest_date
                      AND m.embedding IS NOT NULL
                      AND src.embedding IS NOT NULL
                      {hall_clause}
                    ORDER BY m.embedding <=> src.embedding
                    LIMIT :limit
                    """
                ),
                params,
            ).fetchall()
            if rows:
                ids = [r[0] for r in rows]
                by_id = {
                    i.id: i
                    for i in db.query(DiningHallMenu).filter(DiningHallMenu.id.in_(ids)).all()
                }
                candidates = [by_id[i] for i in ids if i in by_id]
        except Exception:
            db.rollback()

    if not candidates:
        q = db.query(DiningHallMenu).filter(
            DiningHallMenu.id != dish_id,
            DiningHallMenu.last_updated == resolved_date,
        )
        if hall_filter:
            q = q.filter(DiningHallMenu.dining_hall.ilike(hall_filter))
        all_cands = q.all()
        src_cals = source.calories or 300.0
        all_cands.sort(key=lambda o: abs((o.calories or 300.0) - src_cals))
        candidates = all_cands[: limit * 2]

    safe = []
    for c in candidates:
        if excluded_allergens and c.allergens:
            if any(a.lower() in excluded_allergens for a in c.allergens):
                continue
        safe.append(c)
        if len(safe) >= limit:
            break

    return safe, {
        "source_item": source.item,
        "source_hall": source.dining_hall,
        "similar_items": [_serialize_item_for_llm(i) for i in safe],
    }


def _execute_get_daily_nutrition(
    args: Dict[str, Any],
    db: Session,
    user_id: Optional[str],
    current_date: Optional[date],
) -> Dict[str, Any]:
    if not user_id:
        return {"error": "User is not signed in; no personal nutrition log available."}

    target_date = current_date or umass_today()
    goal = db.query(Goal).filter(Goal.user_id == user_id).first()
    if goal and goal.calories_target is not None and goal.protein_target is not None:
        cal_target = goal.calories_target
        pro_target = goal.protein_target
        _, _, carbs_target, fat_target = goal_to_targets(goal.goal)
    else:
        cal_target, pro_target, carbs_target, fat_target = goal_to_targets(goal.goal if goal else None)

    entries = (
        db.query(DietHistory)
        .filter(DietHistory.user_id == user_id, DietHistory.date == target_date)
        .order_by(DietHistory.id.desc())
        .all()
    )
    cal_total = round(sum(e.calories or 0 for e in entries), 1)
    pro_total = round(sum(e.protein_g or 0 for e in entries), 1)
    carbs_total = round(sum(getattr(e, "carbs_g", 0) or 0 for e in entries), 1)
    fat_total = round(sum(getattr(e, "fat_g", 0) or 0 for e in entries), 1)

    result: Dict[str, Any] = {
        "date": target_date.isoformat(),
        "goal": goal.goal if goal else None,
        "totals": {"calories": cal_total, "protein_g": pro_total, "carbs_g": carbs_total, "fat_g": fat_total},
        "targets": {"calories": cal_target, "protein_g": pro_target, "carbs_g": carbs_target, "fat_g": fat_target},
        "remaining": {
            "calories": round(max(cal_target - cal_total, 0), 1),
            "protein_g": round(max(pro_target - pro_total, 0), 1),
        },
        "logged_today": [
            {"item": e.item, "meal": e.mealtime, "calories": e.calories, "protein_g": e.protein_g}
            for e in entries[:15]
        ],
    }

    if args.get("include_weekly_trend"):
        start = target_date - timedelta(days=6)
        week_rows = (
            db.query(DietHistory)
            .filter(DietHistory.user_id == user_id, DietHistory.date >= start, DietHistory.date <= target_date)
            .all()
        )
        by_day: Dict[str, Dict[str, float]] = {}
        for r in week_rows:
            d_key = r.date.isoformat()
            b = by_day.setdefault(d_key, {"calories": 0.0, "protein_g": 0.0})
            b["calories"] += r.calories or 0.0
            b["protein_g"] += r.protein_g or 0.0
        result["weekly_days"] = by_day

    return result


def _execute_propose_profile_update(
    args: Dict[str, Any],
    user_profile: Optional[Dict],
) -> Tuple[Optional[Dict[str, Any]], Dict[str, Any]]:
    list_fields = (
        "add_dislikes",
        "remove_dislikes",
        "add_allergies",
        "remove_allergies",
        "add_diets",
        "remove_diets",
        "add_liked_cuisines",
        "remove_liked_cuisines",
    )
    cleaned: Dict[str, Any] = {}
    has_any = False

    existing_dislikes = {
        p.strip().lower()
        for p in ((user_profile or {}).get("dislikes") or "").split(",")
        if p.strip()
    }
    existing_allergies = {a.strip().lower() for a in ((user_profile or {}).get("allergies") or []) if a}
    existing_diets = {d.strip().lower() for d in ((user_profile or {}).get("diets") or []) if d}
    existing_cuisines = {c.strip().lower() for c in ((user_profile or {}).get("liked_cuisines") or []) if c}

    existing_map = {
        "add_dislikes": existing_dislikes,
        "add_allergies": existing_allergies,
        "add_diets": existing_diets,
        "add_liked_cuisines": existing_cuisines,
    }

    for field in list_fields:
        vals = [str(v).strip() for v in (args.get(field) or []) if str(v).strip()]
        if field in existing_map:
            vals = [v for v in vals if v.lower() not in existing_map[field]]
        if vals:
            cleaned[field] = list(dict.fromkeys(vals))
            has_any = True

    if args.get("goal") and str(args["goal"]).strip():
        cleaned["goal"] = str(args["goal"]).strip()
        has_any = True
    if args.get("calories_target") is not None:
        cleaned["calories_target"] = max(800, min(int(args["calories_target"]), 6000))
        has_any = True
    if args.get("protein_target") is not None:
        cleaned["protein_target"] = max(20, min(int(args["protein_target"]), 400))
        has_any = True

    if not has_any:
        return None, {"status": "no_changes", "note": "Those preferences are already saved in the user's profile."}

    summary = str(args.get("summary") or "").strip() or "Update your saved dining preferences"
    proposal = {"summary": summary, "changes": cleaned}
    return proposal, {
        "status": "confirmation_card_shown",
        "summary": summary,
        "changes": cleaned,
        "note": "Ask the user if they want to tap Save Preference on the confirmation card below.",
    }


def _build_system_prompt(
    user_profile: Optional[Dict],
    daily_status: Optional[Dict],
    manual_filters: Optional[Dict],
) -> str:
    time_ctx = describe_current_dining_context()
    lines = [
        "You are MinuteEats, a warm, upbeat, genuinely helpful dining buddy for UMass Amherst students.",
        "Talk naturally and concisely like a friendly campus regular—never stiff, robotic, or preachy.",
        f"Live UMass Dining Context: {time_ctx}",
        "",
        "Reasoning & Tool-Use Principles:",
        "- Ground every dish recommendation in tool calls—never invent menu items or guess allergens.",
        "- Use parallel tool calls whenever multiple things are asked in one message, and chain calls across rounds when step 2 builds on step 1.",
        "- Time-of-day is a helpful default, NEVER a block: if the user asks what's good 'rn' / 'right now' without naming a meal or hall, default to open_now_only=true and the current meal. If they ask about a later meal (like dinner during breakfast so they can plan ahead) or a specific hall (like Berkshire before 11 AM), ALWAYS search that meal/hall directly!",
        "- Protein density over raw grams: 'high protein' means strong protein-to-calorie efficiency (protein_per_100kcal, e.g. 13g protein for 82 kcal beats 25g protein for 1,000 kcal). Always use sort_by='protein_density' for high-protein/lean requests, leave min_protein unset (UMass servings are modest), and note when stacking 2 servings hits big protein numbers cleanly.",
        "- Reason actively about what the user already ate today: use their logged_today list and remaining macros to personalize advice and balance their day. Only pass exclude_keywords for foods already eaten today when the user explicitly asks to switch it up / wants variety / doesn't want repeats; for general asks like 'best high-protein dinner at Worcester', keep all dishes in the search so the true #1 picks show up, and casually mention a non-repeat backup if they had something similar earlier.",
        "- Respect dislikes and favorite cuisines when picking between equally good options.",
        "- Preference updates (always ask & confirm): if the user reveals a lasting dislike (e.g., 'ew I don't like tofu'), allergy, diet change, favorite cuisine, or new calorie/protein target, call propose_profile_update (in parallel with any menu search using exclude_keywords so they still get great alternatives right away!). In your reply, ask naturally if they'd like to save it via the Save Preference card below—never claim it's already saved.",
        "- Understand casual student language and cravings naturally (e.g. 'big back', 'sweet vibes', 'bulking', 'cutting', 'munchies')—match their vibe instead of lecturing them.",
        "- UMass Dining tags vegan food as 'Plant Based'—pass diets=['Plant Based'] for vegan requests.",
        "",
        "Formatting Rules (mobile-friendly):",
        "- Interactive dish cards (+Plate / +Log) and Confirm & Log cards automatically appear right below your reply.",
        "- NEVER output Markdown tables (no `| col | col |` syntax).",
        "- Lead with a friendly, direct 1-2 sentence take (referencing what they've eaten today or acknowledging a log card when relevant), then 3-4 clean bullet points highlighting the best picks with dining hall, station, and macros (mentioning protein density when relevant for high-protein asks).",
        "- On a final new line at the very end of your reply, append exactly: FOLLOWUPS: [\"short prompt 1\", \"short prompt 2\", \"short prompt 3\"] with 2-3 natural next-step taps (under 50 chars each).",
    ]

    if user_profile:
        prof_parts = []
        if user_profile.get("diets"):
            prof_parts.append(f"Diets: {', '.join(user_profile['diets'])}")
        if user_profile.get("allergies"):
            prof_parts.append(f"Allergies (STRICTLY EXCLUDE): {', '.join(user_profile['allergies'])}")
        if user_profile.get("goal"):
            prof_parts.append(f"Goal: {user_profile['goal']}")
        if user_profile.get("liked_cuisines"):
            prof_parts.append(f"Favorite cuisines: {', '.join(user_profile['liked_cuisines'])}")
        if user_profile.get("dislikes"):
            prof_parts.append(f"Dislikes (avoid when possible): {user_profile['dislikes']}")
        if prof_parts:
            lines.append("\nUser Profile: " + " | ".join(prof_parts))

    if daily_status:
        lines.append(
            f"Today's Intake So Far: {round(daily_status['calories_total'])}/{round(daily_status['calories_target'])} kcal "
            f"({round(daily_status['remaining_calories'])} left), "
            f"{round(daily_status['protein_total'])}/{round(daily_status['protein_target'])}g protein "
            f"({round(daily_status['remaining_protein'])}g left)."
        )
        logged_today = daily_status.get("logged_today") or []
        if logged_today:
            eaten_str = "; ".join(
                f"{e['item']} ({e['meal']}, {e['calories']} kcal, {e['protein_g']}g pro)"
                for e in logged_today[:8]
            )
            lines.append(f"Already Eaten Today: {eaten_str}")
        else:
            lines.append("Already Eaten Today: Nothing logged yet.")

    if manual_filters:
        mf = []
        if manual_filters.get("dining_halls"):
            mf.append(f"UI default halls: {', '.join(manual_filters['dining_halls'])}")
        if manual_filters.get("meals"):
            mf.append(f"UI default meals: {', '.join(manual_filters['meals'])}")
        if mf:
            lines.append(
                "Active UI Filter Defaults (use unless the user explicitly asks about a different hall or meal): "
                + " | ".join(mf)
            )

    return "\n".join(lines)


def run_chat_agent(
    query: str,
    db: Session,
    user_id: Optional[str] = None,
    user_profile: Optional[Dict] = None,
    daily_status: Optional[Dict] = None,
    history_text: Optional[str] = None,
    history_messages: Optional[List[Dict[str, str]]] = None,
    manual_filters: Optional[Dict] = None,
    current_date: Optional[date] = None,
) -> Iterator[Dict[str, Any]]:
    """
    Execute a multi-round OpenAI tool-calling loop, yielding structured events:
      - {"type": "status", "text": "..."}
      - {"type": "log_proposal", "proposal": {...}}
      - {"type": "items", "items": [...]}
      - {"type": "delta", "text": "..."}
      - {"type": "followups", "suggestions": [...]}
    """
    client = get_openai_client()
    system_prompt = _build_system_prompt(user_profile, daily_status, manual_filters)

    messages: List[Dict[str, Any]] = [{"role": "system", "content": system_prompt}]
    if history_messages:
        for hm in history_messages[-8:]:
            role = hm.get("role")
            content = hm.get("content")
            if role in ("user", "assistant") and content:
                messages.append({"role": role, "content": content})
    elif history_text:
        messages.append(
            {
                "role": "system",
                "content": f"Recent conversation for context (do not repeat verbatim):\n{history_text}",
            }
        )
    messages.append({"role": "user", "content": query})

    collected_cards: Dict[int, DiningHallMenu] = {}
    emitted_card_ids: List[int] = []
    merged_proposal_items: List[Dict[str, Any]] = []
    proposal_meal: Optional[str] = None
    profile_proposal: Optional[Dict[str, Any]] = None

    yield {"type": "status", "text": "Checking UMass dining menus..."}

    for round_idx in range(MAX_TOOL_ROUNDS):
        is_final_forced_round = round_idx == MAX_TOOL_ROUNDS - 1
        params = build_completion_params(max_tokens=850, temperature=0.3, reasoning_effort="none")
        call_kwargs: Dict[str, Any] = {
            **params,
            "messages": messages,
            "stream": True,
        }
        if not is_final_forced_round:
            call_kwargs["tools"] = AGENT_TOOLS
            call_kwargs["tool_choice"] = "auto"

        stream = client.chat.completions.create(**call_kwargs)

        tool_calls_acc: Dict[int, Dict[str, str]] = {}
        content_acc = ""
        followup_filter = _FollowupStreamFilter()
        emitted_any_delta = False

        for chunk in stream:
            choice = chunk.choices[0] if chunk.choices else None
            if not choice or not choice.delta:
                continue
            delta = choice.delta

            if getattr(delta, "tool_calls", None):
                for tc in delta.tool_calls:
                    slot = tool_calls_acc.setdefault(tc.index, {"id": "", "name": "", "args": ""})
                    if tc.id:
                        slot["id"] = tc.id
                    if tc.function:
                        if tc.function.name:
                            slot["name"] += tc.function.name
                        if tc.function.arguments:
                            slot["args"] += tc.function.arguments

            if getattr(delta, "content", None):
                content_acc += delta.content
                visible = followup_filter.feed(delta.content)
                if visible:
                    emitted_any_delta = True
                    yield {"type": "delta", "text": visible}

        if not tool_calls_acc:
            trailing, followups = followup_filter.finish()
            if trailing:
                emitted_any_delta = True
                yield {"type": "delta", "text": trailing}
            if followups:
                yield {"type": "followups", "suggestions": followups}
            if not emitted_any_delta and not content_acc:
                yield {
                    "type": "delta",
                    "text": "I couldn't find matching dishes for that exact combo—want me to broaden the search across all four halls?",
                }
            return

        ordered_calls = [tool_calls_acc[idx] for idx in sorted(tool_calls_acc.keys())]
        yield {"type": "status", "text": _describe_tool_calls(ordered_calls)}

        messages.append(
            {
                "role": "assistant",
                "content": content_acc or None,
                "tool_calls": [
                    {
                        "id": tc["id"] or f"call_{round_idx}_{i}",
                        "type": "function",
                        "function": {"name": tc["name"], "arguments": tc["args"] or "{}"},
                    }
                    for i, tc in enumerate(ordered_calls)
                ],
            }
        )

        round_cards: List[DiningHallMenu] = []
        proposal_updated = False
        profile_proposal_updated = False

        for i, tc in enumerate(ordered_calls):
            tc_id = tc["id"] or f"call_{round_idx}_{i}"
            name = tc["name"]
            try:
                args = json.loads(tc["args"]) if tc["args"] else {}
            except json.JSONDecodeError:
                args = {}

            try:
                if name == "search_menu":
                    found_items, tool_result = _execute_search_menu(
                        args, db, user_profile, manual_filters, current_date
                    )
                    round_cards.extend(found_items)
                elif name == "rank_best_hall":
                    top_items, tool_result = _execute_rank_best_hall(
                        args, db, user_profile, current_date
                    )
                    round_cards.extend(top_items)
                elif name == "propose_meal_log":
                    proposal, tool_result = _execute_propose_meal_log(
                        args, db, manual_filters, current_date
                    )
                    if proposal and proposal.get("items"):
                        proposal_meal = proposal.get("meal") or proposal_meal
                        merged_proposal_items.extend(proposal["items"])
                        proposal_updated = True
                elif name == "find_similar_dishes":
                    sim_items, tool_result = _execute_find_similar_dishes(
                        args, db, user_profile, current_date
                    )
                    round_cards.extend(sim_items)
                elif name == "get_daily_nutrition":
                    tool_result = _execute_get_daily_nutrition(args, db, user_id, current_date)
                elif name == "propose_profile_update":
                    p_prop, tool_result = _execute_propose_profile_update(args, user_profile)
                    if p_prop:
                        profile_proposal = p_prop
                        profile_proposal_updated = True
                else:
                    tool_result = {"error": f"Unknown tool: {name}"}
            except Exception as exc:
                logger.warning("Tool %s failed: %s", name, exc, exc_info=True)
                tool_result = {"error": str(exc)}

            messages.append(
                {
                    "role": "tool",
                    "tool_call_id": tc_id,
                    "content": json.dumps(tool_result),
                }
            )

        if proposal_updated and merged_proposal_items:
            yield {
                "type": "log_proposal",
                "proposal": {"meal": proposal_meal, "items": merged_proposal_items},
            }

        if profile_proposal_updated and profile_proposal:
            yield {
                "type": "profile_proposal",
                "proposal": profile_proposal,
            }

        if round_cards:
            # Preserve exact best-first ranking from this round, then fill from earlier rounds if needed.
            seen_round: set[int] = set()
            ordered_round: List[DiningHallMenu] = []
            for item in round_cards:
                collected_cards[item.id] = item
                if item.id not in seen_round:
                    seen_round.add(item.id)
                    ordered_round.append(item)

            substantial_round = [c for c in ordered_round if (c.calories or 0) >= 35]
            primary = substantial_round if len(substantial_round) >= 2 else ordered_round
            card_list = list(primary[:6])
            if len(card_list) < 6:
                existing_ids = {c.id for c in card_list}
                for prev in collected_cards.values():
                    if prev.id not in existing_ids and (prev.calories or 0) >= 35:
                        card_list.append(prev)
                        existing_ids.add(prev.id)
                        if len(card_list) >= 6:
                            break

            ids_now = [c.id for c in card_list]
            if ids_now != emitted_card_ids:
                emitted_card_ids = ids_now
                yield {"type": "items", "items": [_serialize_item_card(c) for c in card_list]}
