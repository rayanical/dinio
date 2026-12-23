"""
Retrieval-Augmented Generation (RAG) Core Logic.

This module handles the orchestration of the RAG pipeline. It retrieves user
context, fetches relevant food items from the database, and streams the
response generation from the LLM.
"""

from typing import Any, Dict, Iterator, List, Optional
import json
import re
from datetime import date
from pydantic import BaseModel
from sqlalchemy.orm import Session
from app.models import DiningHallMenu, User, Goal, DietaryConstraint, DietHistory
from app.core.config import umass_today
from app.core.dining_schedule import current_umass_meal, is_right_now_query, open_dining_halls
from app.core.openai_client import build_completion_params, get_openai_client
from app.core.retrieval import retrieve_food_items, search_menu_items
from app.core.generation import generate_answer
from app.core.nutrition import goal_to_targets

# Map user-facing diet names to database diet_types values
DIET_NAME_MAPPING = {
    "vegan": "Plant Based",
    "plant based": "Plant Based",
    "plant-based": "Plant Based",
    "vegetarian": "Vegetarian",
    "halal": "Halal",
    "kosher": "Kosher",
    "gluten-free": "Gluten-Free",
    "gluten free": "Gluten-Free",
}


def _normalize_diet(diet: str) -> str:
    """
    Normalize a diet preference to match database diet_types values.

    Args:
        diet (str): The raw diet string (e.g., "vegan").

    Returns:
        str: The normalized database value (e.g., "Plant Based").
    """
    return DIET_NAME_MAPPING.get(diet.lower(), diet)


def _get_user_profile(db: Session, user_id: Optional[str] = None) -> Optional[Dict]:
    """
    Fetch a user's dietary profile from the database.

    Args:
        db (Session): SQLAlchemy database session.
        user_id (Optional[str]): The Supabase user ID. If None, no lookup is performed.

    Returns:
        Optional[Dict]: A dictionary with keys "diets" (List[str]), "allergies" (List[str]),
        and "goal" (Optional[str]) when the user exists; otherwise None.
    """
    if user_id is None:
        return None
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        return None
    constraints = db.query(DietaryConstraint).filter(DietaryConstraint.user_id == user_id).all()
    
    # Normalize diet names to match database values (e.g., "Vegan" -> "Plant Based")
    raw_diets = [c.constraint for c in constraints if c.constraint_type == "preference"]
    diets = [_normalize_diet(d) for d in raw_diets]
    
    allergies = [c.constraint for c in constraints if c.constraint_type == "allergy"]
    goals = db.query(Goal).filter(Goal.user_id == user_id).all()
    goal = goals[0].goal if goals else None
    return {"diets": diets, "allergies": allergies, "goal": goal}


def _get_daily_status(db: Session, user_id: Optional[str], current_date: Optional[date]) -> Optional[Dict]:
    """
    Compute today's calorie/protein progress and remaining gap.
    
    Args:
        db (Session): Database session.
        user_id (str): The user ID to query.
        current_date (date): The date to calculate status for.

    Returns:
        Optional[Dict]: A dictionary containing total consumed, targets, and remaining budget.
    """
    if not user_id:
        return None

    target_date = current_date or umass_today()

    goal = db.query(Goal).filter(Goal.user_id == user_id).first()
    if goal and goal.calories_target is not None and goal.protein_target is not None:
        cal_target = goal.calories_target
        protein_target = goal.protein_target
    else:
        # goal_to_targets now returns (cal, pro, carbs, fat)
        cal_target, protein_target, _, _ = goal_to_targets(goal.goal if goal else None)

    entries = (
        db.query(DietHistory)
        .filter(DietHistory.user_id == user_id)
        .filter(DietHistory.date == target_date)
        .all()
    )

    calories_total = sum(e.calories or 0 for e in entries)
    protein_total = sum(e.protein_g or 0 for e in entries)

    return {
        "calories_total": calories_total,
        "calories_target": cal_target,
        "protein_total": protein_total,
        "protein_target": protein_target,
        "remaining_calories": max(cal_target - calories_total, 0),
        "remaining_protein": max(protein_target - protein_total, 0),
    }


def rag_answer_stream(
    query: str,
    db: Session,
    user_id: Optional[str] = None,
    history_text: Optional[str] = None,
    manual_filters: Optional[Dict] = None,
    current_date: Optional[date] = None,
) -> Iterator[str]:
    """
    Run the RAG pipeline and stream the generated answer as chunks.

    The function retrieves relevant menu items for the current day based on the
    user's natural language question and optional profile, then streams an LLM
    answer in text chunks suitable for HTTP streaming responses.

    Args:
        query (str): The user's natural language question.
        db (Session): SQLAlchemy database session.
        user_id (Optional[str]): Optional Supabase user ID to enrich retrieval with
            user-specific diets, allergies, and goals.
        history_text (Optional[str]): Optional conversation history for context.
        manual_filters (Optional[Dict]): Manual UI-selected filters that take priority
            over AI-parsed filters. Keys: 'dining_halls' (List[str]), 'meals' (List[str]).
        current_date (Optional[date]): Date to filter by. If None, uses today's date.

    Returns:
        Iterator[str]: A generator that yields segments of the assistant's response.
    """
    user_profile = _get_user_profile(db, user_id)
    daily_status = _get_daily_status(db, user_id, current_date)
    food_items = retrieve_food_items(
        query,
        db,
        user_profile,
        limit=10,
        manual_filters=manual_filters,
        current_date=current_date,
    )
    return generate_answer(query, food_items, user_profile, history_text, daily_status=daily_status)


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


def _describe_search_scope(manual_filters: Optional[Dict], user_profile: Optional[Dict]) -> str:
    halls = (manual_filters or {}).get("dining_halls") or []
    meals = (manual_filters or {}).get("meals") or []
    scope_parts: List[str] = []
    if halls:
        scope_parts.append(", ".join(halls))
    else:
        scope_parts.append("UMass dining halls")
    if meals:
        scope_parts.append(" / ".join(meals).lower())
    scope = " ".join(scope_parts)

    extras: List[str] = []
    if user_profile:
        if user_profile.get("diets"):
            extras.append(", ".join(user_profile["diets"]))
        if user_profile.get("allergies"):
            extras.append(f"excluding {', '.join(user_profile['allergies'])}")
    if extras:
        return f"Searching {scope} ({'; '.join(extras)})..."
    return f"Searching {scope}..."


LOG_INTENT_RE = re.compile(
    r"\b(i\s+(just\s+)?(ate|had)|log\s+(this|my|a|an|\d+)|add\s+.+\s+to\s+my\s+log|track\s+that\s+i\s+ate)\b",
    re.IGNORECASE,
)


class ParsedMealLogItem(BaseModel):
    dish_query: str
    servings: float = 1.0
    dining_hall: Optional[str] = None


class ParsedMealLog(BaseModel):
    items: List[ParsedMealLogItem]
    meal: Optional[str] = None
    followup_question: Optional[str] = None


MULTI_INTENT_SPLIT_RE = re.compile(
    r"(?:[.!?\n]+|\b(?:also|and\s+(?:what|where|which|can|could|show|find|give|recommend)|oh\s+and)\b)",
    re.IGNORECASE,
)


def _extract_offline_followup(query: str) -> Optional[str]:
    """Extract a second question/craving from a combined meal-log message when offline."""
    parts = [p.strip() for p in re.split(r"(?<=[.!?])\s+|\boh\s+and\b|\balso\b", query, flags=re.IGNORECASE) if p.strip()]
    if len(parts) <= 1:
        return None
    tail = " ".join(parts[1:]).strip()
    if any(
        kw in tail.lower()
        for kw in ("?", "what", "where", "which", "best", "craving", "want", "recommend", "find", "show", "hungry", "eat")
    ):
        return tail
    return None


def _is_meal_log_request(query: str) -> bool:
    return bool(LOG_INTENT_RE.search(query))


def _parse_and_match_log_request(
    query: str,
    db: Session,
    manual_filters: Optional[Dict],
    current_date: Optional[date],
) -> Optional[Dict[str, Any]]:
    """Extract dishes, serving counts, and any secondary question from natural-language meal logging."""
    parsed_items: List[ParsedMealLogItem] = []
    detected_meal: Optional[str] = None
    followup_question: Optional[str] = None

    try:
        resp = get_openai_client().chat.completions.parse(
            **build_completion_params(max_tokens=300, temperature=0, reasoning_effort="none"),
            messages=[
                {
                    "role": "system",
                    "content": (
                        "The user may be logging food they ate AND optionally asking a second question or craving in the same message. "
                        "1) Extract ONLY the food items the user already ate (concise dish search terms like 'grilled chicken', "
                        "numeric servings defaulting to 1.0, optional dining_hall, and optional meal). "
                        "2) If the user ALSO asks a question, recommendation, craving, or dining hall choice in the same message "
                        "(e.g. 'oh and what's best dining hall to go to rn? im craving smth sweet big back vibes'), "
                        "put that full second request into `followup_question`. If the message ONLY logs food, set `followup_question` to null."
                    ),
                },
                {"role": "user", "content": query},
            ],
            response_format=ParsedMealLog,
        )
        parsed = resp.choices[0].message.parsed
        if parsed and parsed.items:
            parsed_items = parsed.items[:5]
            detected_meal = parsed.meal
            followup_question = parsed.followup_question.strip() if parsed.followup_question else None
    except Exception:
        # Lightweight regex fallback when OpenAI isn't available (e.g., offline unit tests)
        followup_question = _extract_offline_followup(query)
        log_clause = query.split(".")[0] if followup_question else query
        cleaned = re.sub(
            r"^(i\s+(just\s+)?(ate|had)|log|please\s+log)\s+",
            "",
            log_clause.strip(),
            flags=re.IGNORECASE,
        )
        servings = 1.0
        qty_match = re.match(
            r"^(\d+(?:\.\d+)?)\s*(?:x|servings?\s+of|plates?\s+of|bowls?\s+of)?\s+",
            cleaned,
            flags=re.IGNORECASE,
        )
        if qty_match:
            try:
                servings = float(qty_match.group(1))
            except ValueError:
                servings = 1.0
            cleaned = cleaned[qty_match.end():]
        hall_match = re.search(r"\s+at\s+(worcester|berkshire|franklin|hampshire)\b.*$", cleaned, flags=re.IGNORECASE)
        detected_hall = hall_match.group(1).title() if hall_match else None
        cleaned = re.sub(r"\s+at\s+(worcester|berkshire|franklin|hampshire)\b.*$", "", cleaned, flags=re.IGNORECASE)
        if cleaned.strip():
            parsed_items = [
                ParsedMealLogItem(
                    dish_query=cleaned.strip(),
                    servings=servings,
                    dining_hall=detected_hall,
                )
            ]

    if not parsed_items:
        return None

    default_halls = (manual_filters or {}).get("dining_halls") or []
    default_meals = (manual_filters or {}).get("meals") or []
    meal_name = detected_meal or (default_meals[0] if default_meals else None)

    matched_proposals: List[Dict[str, Any]] = []
    for req_item in parsed_items:
        hall = req_item.dining_hall or (default_halls[0] if len(default_halls) == 1 else None)
        matches = search_menu_items(
            db=db,
            filters={"item_name": req_item.dish_query, "dining_hall": hall},
            limit=3,
            current_date=current_date,
        )
        if not matches and hall:
            matches = search_menu_items(
                db=db,
                filters={"item_name": req_item.dish_query},
                limit=3,
                current_date=current_date,
            )
        if not matches:
            # Try individual meaningful words
            words = [w for w in re.split(r"\W+", req_item.dish_query) if len(w) >= 4]
            for word in words[:2]:
                matches = search_menu_items(
                    db=db,
                    filters={"item_name": word, "dining_hall": hall},
                    limit=3,
                    current_date=current_date,
                )
                if matches:
                    break

        if matches:
            best = matches[0]
            servings = max(0.25, min(float(req_item.servings or 1.0), 6.0))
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
        return None

    return {
        "meal": meal_name,
        "items": matched_proposals,
        "followup_question": followup_question,
    }


def _build_followups(
    query: str,
    manual_filters: Optional[Dict],
    food_items: List[DiningHallMenu],
) -> List[str]:
    halls = (manual_filters or {}).get("dining_halls") or []
    all_halls = ["Worcester", "Berkshire", "Franklin", "Hampshire"]
    other_halls = [h for h in all_halls if h not in halls]
    next_hall = other_halls[0] if other_halls else "Berkshire"

    q_lower = query.lower()
    suggestions: List[str] = []

    if halls or any(h.lower() in q_lower for h in all_halls):
        suggestions.append(f"Check {next_hall} instead")
    else:
        suggestions.append("Which dining hall is best for me right now?")

    if "calorie" not in q_lower and "light" not in q_lower:
        suggestions.append("Lower-calorie swaps under 400 kcal")
    else:
        suggestions.append("Show the highest protein options instead")

    if food_items:
        suggestions.append("Build a balanced 650 kcal plate from these")
    else:
        suggestions.append("What are the top high-protein dishes across campus today?")

    return suggestions[:3]


def rag_event_stream(
    query: str,
    db: Session,
    user_id: Optional[str] = None,
    history_text: Optional[str] = None,
    manual_filters: Optional[Dict] = None,
    current_date: Optional[date] = None,
) -> Iterator[str]:
    """Yield NDJSON lines with dynamic status updates, log proposals, matched menu cards, deltas, and follow-ups."""
    user_profile = _get_user_profile(db, user_id)
    daily_status = _get_daily_status(db, user_id, current_date)

    # Handle natural-language meal logging (supports both pure logs AND multi-step log + question!)
    effective_query = query
    logged_summary: Optional[str] = None

    if _is_meal_log_request(query):
        yield json.dumps({"type": "status", "text": "Matching your meal against today's UMass menus..."}) + "\n"
        proposal = _parse_and_match_log_request(query, db, manual_filters, current_date)
        if proposal:
            followup_q = proposal.pop("followup_question", None)
            yield json.dumps({"type": "log_proposal", "proposal": proposal}) + "\n"
            total_cal = round(sum(i["calories"] for i in proposal["items"]))
            total_pro = round(sum(i["protein_g"] for i in proposal["items"]))
            names = ", ".join(
                f"{i['servings']:g}x {i['item']} ({i['dining_hall']})" for i in proposal["items"]
            )
            logged_summary = f"{names} (~{total_cal} kcal, {total_pro}g protein)"

            if not followup_q:
                summary_msg = (
                    f"I matched **{names}** — about **{total_cal} kcal** and **{total_pro}g protein** total. "
                    "Tap **Confirm & Log** below to add this to your daily log."
                )
                yield json.dumps({"type": "delta", "text": summary_msg}) + "\n"
                yield json.dumps(
                    {
                        "type": "followups",
                        "suggestions": [
                            "What should I eat next to hit my protein goal?",
                            "Which dining hall is best for me right now?",
                        ],
                    }
                ) + "\n"
                return

            # Multi-step turn: continue into menu search + LLM streaming for the second part!
            effective_query = followup_q

    scope_desc = _describe_search_scope(manual_filters, user_profile)
    if not (manual_filters or {}).get("meals") and is_right_now_query(effective_query):
        now_meal = current_umass_meal()
        open_halls = open_dining_halls()
        if open_halls:
            scope_desc = f"Checking {now_meal} at open halls ({', '.join(open_halls)})..."
    if logged_summary:
        scope_desc = f"Matched your meal — now {scope_desc[0].lower()}{scope_desc[1:]}"
    yield json.dumps({"type": "status", "text": scope_desc}) + "\n"

    food_items = retrieve_food_items(
        effective_query,
        db,
        user_profile,
        limit=10,
        manual_filters=manual_filters,
        current_date=current_date,
    )

    if food_items:
        cards = [_serialize_item_card(item) for item in food_items[:6]]
        yield json.dumps({"type": "items", "items": cards}) + "\n"
        if daily_status and daily_status.get("remaining_calories"):
            rem_cal = int(round(daily_status["remaining_calories"]))
            rem_pro = int(round(daily_status["remaining_protein"]))
            status_msg = f"Found {len(food_items)} dishes — matching to your {rem_cal} kcal / {rem_pro}g protein left..."
        else:
            status_msg = f"Found {len(food_items)} matching dishes — drafting recommendation..."
        yield json.dumps({"type": "status", "text": status_msg}) + "\n"

    gen_kwargs: Dict[str, Any] = {"daily_status": daily_status}
    if logged_summary:
        gen_kwargs["logged_summary"] = logged_summary
    for chunk in generate_answer(effective_query, food_items, user_profile, history_text, **gen_kwargs):
        yield json.dumps({"type": "delta", "text": chunk}) + "\n"

    yield json.dumps(
        {"type": "followups", "suggestions": _build_followups(effective_query, manual_filters, food_items)}
    ) + "\n"