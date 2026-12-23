from __future__ import annotations

import re
import logging
from typing import Dict, List, Optional, Literal

from pydantic import BaseModel

from app.core.dining_schedule import (
    current_umass_meal,
    describe_current_dining_context,
    has_explicit_hall,
    has_explicit_meal,
    is_indulgent_craving,
    is_right_now_query,
    open_dining_halls,
)
from app.core.openai_client import build_completion_params, get_openai_client

logger = logging.getLogger(__name__)


class SearchFilters(BaseModel):
    dining_halls: Optional[List[str]] = None
    meals: Optional[List[str]] = None
    dietary_restrictions: Optional[List[str]] = None
    allergens_to_exclude: Optional[List[str]] = None
    nutritional_constraints: Optional[Dict[str, float]] = None
    sort_by: Optional[str] = None


class SearchIntent(BaseModel):
    intent_type: Literal["factual_lookup", "semantic_search", "hybrid"]
    search_query: str
    filters: SearchFilters
    reasoning: str


def _legacy_parse_user_query(query: str, user_profile: Optional[Dict] = None) -> Dict:
    """Legacy regex parser kept as a fallback."""
    query_lower = query.lower()
    filters: Dict = {
        "dining_hall": None,
        "meal": None,
        "diets": [],
        "allergies": [],
        "min_protein": None,
        "max_protein": None,
        "min_calories": None,
        "max_calories": None,
        "keywords": [],
    }

    dining_halls = ["berkshire", "worcester", "franklin", "hampshire"]
    for hall in dining_halls:
        if hall in query_lower:
            filters["dining_hall"] = hall.capitalize()
            break

    meals = ["breakfast", "lunch", "dinner", "late night", "brunch", "grab' n go"]
    for meal in meals:
        if meal in query_lower:
            filters["meal"] = meal.lower()
            break

    diet_keywords = {
        "vegan": "Plant Based",
        "plant based": "Plant Based",
        "plant-based": "Plant Based",
        "vegetarian": "Vegetarian",
        "halal": "Halal",
        "kosher": "Kosher",
        "gluten-free": "Gluten-Free",
        "gluten free": "Gluten-Free",
    }
    for keyword, diet in diet_keywords.items():
        if keyword in query_lower:
            filters["diets"].append(diet)

    protein_patterns = [
        (r"high\s+protein", ("min_protein", 20)),
        (r"protein\s+rich", ("min_protein", 20)),
        (r"best\s+protein", ("min_protein", 15)),
        (r"(\d+)\s*g\s*protein", ("min_protein", None)),
    ]
    for pattern, (key, default) in protein_patterns:
        match = re.search(pattern, query_lower)
        if match:
            if default is None and match.groups():
                filters[key] = float(match.group(1))
            elif default is not None:
                filters[key] = default
            break

    calorie_patterns = [
        (r"low\s+calorie", ("max_calories", 400)),
        (r"(\d+)\s+calories?", ("max_calories", None)),
    ]
    for pattern, (key, default) in calorie_patterns:
        match = re.search(pattern, query_lower)
        if match:
            if default is None and match.groups():
                filters[key] = float(match.group(1))
            elif default is not None:
                filters[key] = default
            break

    important_words = ["best", "top", "recommend", "find", "where", "what"]
    for word in important_words:
        if word in query_lower:
            filters["keywords"].append(word)

    if user_profile:
        if user_profile.get("diets"):
            filters["diets"].extend(user_profile["diets"])
            filters["diets"] = list(set(filters["diets"]))

        if user_profile.get("allergies"):
            filters["allergies"] = user_profile["allergies"]

        if not is_indulgent_craving(query):
            if user_profile.get("goal") == "Gain Muscle / Weight":
                if filters["min_protein"] is None:
                    filters["min_protein"] = 20
            elif user_profile.get("goal") == "Lose Weight":
                if filters["max_calories"] is None:
                    filters["max_calories"] = 500

    return filters


SYSTEM_PROMPT = """
You are a semantic router for UMass Amherst dining-hall food search. Output a structured intent with filters.
Map vague language and student slang to concrete constraints and rich menu search terms.

Time & Open-Hall Awareness (CRUCIAL):
- You are given the current UMass Amherst Eastern time, current meal period (Breakfast / Lunch / Dinner / Late Night), and which halls are currently OPEN vs CLOSED.
- If the user says "rn", "right now", "currently", "best place to eat", "where should I go", set meals to the current meal period (lowercase) AND set dining_halls to only the currently OPEN halls (unless they explicitly asked for a specific hall or a later meal like "dinner" or "tonight").
- If the user says "today" without "rn"/"right now" (e.g., "vegan options under 500 calories today"), leave meals empty (null) and dining_halls empty (null) to search all of today's menus.

Slang & Craving Translation (CRUCIAL):
- "big back" / "big back food" / "big back vibes" / "cheat meal" / "indulgent" = rich, calorie-dense, decadent comfort food, fried/cheesy/saucy foods, burgers, fries, mac & cheese, pastries, pancakes, waffles, french toast, cinnamon rolls, donuts, brownies, cookies, desserts.
  - When the user wants "big back" / indulgent / sweet treats: DO NOT apply low-calorie or high-protein filters (even if their profile goal is weight loss or muscle gain). Set sort_by="calories_desc".
  - Expand `search_query` into concrete menu food words matching the meal and craving:
    - e.g. "sweet big back" at breakfast -> "sweet indulgent breakfast pancakes waffles french toast muffin pastry cinnamon roll donut syrup chocolate"
    - e.g. "big back food" at breakfast -> "indulgent hearty breakfast pancakes waffles french toast bacon sausage hash browns omelet biscuit pastry"
    - e.g. "big back food" at lunch/dinner -> "indulgent comfort food burger fries mac and cheese fried chicken pizza pasta brownie cookie dessert"

Portion Scaling Logic:
- If user asks for high protein or specific grams (e.g., 25g, 30g, 40g), DO NOT set a high min_protein.
- Instead, set min_protein to a unit floor of 8-10 grams to avoid filtering out moderate items.
- Also set sort_by="protein_desc" when protein targeting is implied.
- Calories: if user says "under/less than X calories", set max_calories to X.

Intent guidance:
- factual_lookup: precise, location/mealtime/diet stated with no vibe ("chicken at Worcester dinner").
- semantic_search: vibe/feelings/cravings ("comfort food", "something spicy", "big back food", "sweet vibes").
- hybrid: mixed vibe + constraints ("spicy food at Worcester", "sweet big back breakfast right now", "40g protein dinner").

Filters guidance:
- dining_halls: capitalize known halls (Berkshire, Worcester, Franklin, Hampshire).
- dietary_restrictions: include diets from user profile or query. IMPORTANT: UMass Dining labels vegan dishes as "Plant Based" — ALWAYS output "Plant Based" when the user asks for vegan! (Valid values: "Plant Based", "Vegetarian", "Halal", "Kosher", "Gluten-Free", "Sustainable").
- allergens_to_exclude: explicit allergy mentions or user profile allergies.
- nutritional_constraints: use keys like min_protein, max_protein, min_calories, max_calories.
- meals: lowercase meal words ("breakfast", "lunch", "dinner", "late night", "brunch").

Reasoning: briefly explain why filters were chosen.
"""


DIET_CANONICAL_MAP = {
    "vegan": "Plant Based",
    "plant based": "Plant Based",
    "plant-based": "Plant Based",
    "gluten free": "Gluten-Free",
    "gluten-free": "Gluten-Free",
}


def _apply_portion_scaling(intent: SearchIntent) -> SearchIntent:
    """Normalize diet labels and apply portion scaling logic to prevent overly restrictive protein filters."""
    if intent.filters is None:
        intent.filters = SearchFilters()

    if intent.filters.dietary_restrictions:
        normalized = []
        for d in intent.filters.dietary_restrictions:
            canon = DIET_CANONICAL_MAP.get(d.strip().lower(), d.strip())
            if canon and canon not in normalized:
                normalized.append(canon)
        intent.filters.dietary_restrictions = normalized or None

    nc = intent.filters.nutritional_constraints or {}
    min_protein = nc.get("min_protein")
    if min_protein is not None:
        if min_protein >= 15:
            nc["min_protein"] = 10
        elif min_protein < 8:
            nc["min_protein"] = 8
        if intent.filters.sort_by is None:
            intent.filters.sort_by = "protein_desc"
    
    # Set to None if empty to match Optional schema
    intent.filters.nutritional_constraints = nc if nc else None
    return intent


def ai_parse_query(query: str, user_profile: Optional[Dict] = None) -> SearchIntent:
    """LLM-based semantic router with structured output and portion scaling."""
    user_context_lines = []
    if user_profile:
        diets = user_profile.get("diets") or []
        allergies = user_profile.get("allergies") or []
        goal = user_profile.get("goal")
        if diets:
            user_context_lines.append(f"User diets: {', '.join(diets)}")
        if allergies:
            user_context_lines.append(f"Allergies to exclude: {', '.join(allergies)}")
        if goal:
            user_context_lines.append(f"Goal: {goal}")
    context_block = "\n".join(user_context_lines) if user_context_lines else "(no profile provided)"
    time_context = describe_current_dining_context()

    try:
        params = build_completion_params(max_tokens=320, temperature=0, reasoning_effort="none")
        # chat.completions.parse uses max_completion_tokens / reasoning_effort cleanly across GPT-6 and GPT-4.
        response = get_openai_client().chat.completions.parse(
            **params,
            messages=[
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": f"Time Context: {time_context}\nQuery: {query}\nProfile: {context_block}"},
            ],
            response_format=SearchIntent,
        )
        intent: SearchIntent = response.choices[0].message.parsed  # type: ignore
        intent = _apply_portion_scaling(intent)
        logger.info(f"Successfully parsed query with LLM: intent={intent.intent_type}")
        return intent
    except Exception as e:
        logger.warning(f"LLM query parsing failed, falling back to legacy parser: {e}")
        legacy_filters = _legacy_parse_user_query(query, user_profile)

        dining_hall = legacy_filters.get("dining_hall")
        meal = legacy_filters.get("meal")
        diets = legacy_filters.get("diets") or []
        allergies = legacy_filters.get("allergies") or []

        fallback_halls = [dining_hall] if dining_hall else None
        fallback_meals = [meal] if meal else None
        if not fallback_meals and not has_explicit_meal(query) and is_right_now_query(query):
            fallback_meals = [current_umass_meal().lower()]
        if not fallback_halls and not has_explicit_hall(query) and is_right_now_query(query):
            open_halls = open_dining_halls()
            if open_halls:
                fallback_halls = open_halls

        indulgent = is_indulgent_craving(query)
        nutritional_constraints = {
            k: v
            for k, v in {
                "min_protein": None if indulgent else legacy_filters.get("min_protein"),
                "max_protein": legacy_filters.get("max_protein"),
                "min_calories": legacy_filters.get("min_calories"),
                "max_calories": None if indulgent else legacy_filters.get("max_calories"),
            }.items()
            if v is not None
        }

        fallback_filters = SearchFilters(
            dining_halls=fallback_halls,
            meals=fallback_meals,
            dietary_restrictions=diets if diets else None,
            allergens_to_exclude=allergies if allergies else None,
            nutritional_constraints=nutritional_constraints if nutritional_constraints else None,
            sort_by="calories_desc" if indulgent else None,
        )
        return SearchIntent(
            intent_type="hybrid",
            search_query=query,
            filters=fallback_filters,
            reasoning="Fallback to legacy regex parser due to LLM error.",
        )


__all__ = ["SearchIntent", "SearchFilters", "ai_parse_query", "_legacy_parse_user_query"]

