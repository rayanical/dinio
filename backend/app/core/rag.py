"""
Chat orchestration entrypoints.

Loads user profile (diets, allergies, dislikes, liked cuisines, goal) + daily intake
context (including actual dishes logged today) and delegates to the native multi-step
tool-calling agent in `app.core.agent`.
"""

from datetime import date
import json
import os
from typing import Any, Dict, Iterator, List, Optional

from sqlalchemy.orm import Session

from app.core.agent import _serialize_item_card, run_chat_agent
from app.core.config import umass_today
from app.core.generation import generate_answer
from app.core.nutrition import goal_to_targets
from app.core.retrieval import retrieve_food_items
from app.models import DietaryConstraint, DietHistory, Goal, User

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
    return DIET_NAME_MAPPING.get(diet.lower(), diet)


def _get_user_profile(db: Session, user_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
    if user_id is None:
        return None
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        return None
    constraints = db.query(DietaryConstraint).filter(DietaryConstraint.user_id == user_id).all()
    raw_diets = [c.constraint for c in constraints if c.constraint_type == "preference"]
    diets = [_normalize_diet(d) for d in raw_diets]
    allergies = [c.constraint for c in constraints if c.constraint_type == "allergy"]
    liked_cuisines = [c.constraint for c in constraints if c.constraint_type == "cuisine"]
    dislikes = [c.constraint for c in constraints if c.constraint_type == "dislike"]
    goals = db.query(Goal).filter(Goal.user_id == user_id).all()
    goal = goals[0].goal if goals else None
    return {
        "diets": diets,
        "allergies": allergies,
        "goal": goal,
        "liked_cuisines": liked_cuisines,
        "dislikes": ", ".join(dislikes) if dislikes else "",
    }


def _get_daily_status(db: Session, user_id: Optional[str], current_date: Optional[date]) -> Optional[Dict[str, Any]]:
    if not user_id:
        return None

    target_date = current_date or umass_today()
    goal = db.query(Goal).filter(Goal.user_id == user_id).first()
    if goal and goal.calories_target is not None and goal.protein_target is not None:
        cal_target = goal.calories_target
        protein_target = goal.protein_target
        _, _, carbs_target, fat_target = goal_to_targets(goal.goal)
    else:
        cal_target, protein_target, carbs_target, fat_target = goal_to_targets(goal.goal if goal else None)

    entries = (
        db.query(DietHistory)
        .filter(DietHistory.user_id == user_id)
        .filter(DietHistory.date == target_date)
        .order_by(DietHistory.id.desc())
        .all()
    )
    calories_total = sum(e.calories or 0 for e in entries)
    protein_total = sum(e.protein_g or 0 for e in entries)
    carbs_total = sum(getattr(e, "carbs_g", 0) or 0 for e in entries)
    fat_total = sum(getattr(e, "fat_g", 0) or 0 for e in entries)

    logged_today = [
        {
            "item": e.item,
            "meal": e.mealtime,
            "calories": round(e.calories or 0),
            "protein_g": round(e.protein_g or 0, 1),
        }
        for e in entries[:15]
    ]

    return {
        "calories_total": calories_total,
        "calories_target": cal_target,
        "protein_total": protein_total,
        "protein_target": protein_target,
        "carbs_total": carbs_total,
        "carbs_target": carbs_target,
        "fat_total": fat_total,
        "fat_target": fat_target,
        "remaining_calories": max(cal_target - calories_total, 0),
        "remaining_protein": max(protein_target - protein_total, 0),
        "logged_today": logged_today,
    }


def _has_openai_key() -> bool:
    return bool(os.getenv("OPENAI_API_KEY"))


def rag_answer_stream(
    query: str,
    db: Session,
    user_id: Optional[str] = None,
    history_text: Optional[str] = None,
    history_messages: Optional[List[Dict[str, str]]] = None,
    manual_filters: Optional[Dict] = None,
    current_date: Optional[date] = None,
) -> Iterator[str]:
    """Stream plain-text assistant response chunks."""
    user_profile = _get_user_profile(db, user_id)
    daily_status = _get_daily_status(db, user_id, current_date)

    if _has_openai_key():
        for evt in run_chat_agent(
            query=query,
            db=db,
            user_id=user_id,
            user_profile=user_profile,
            daily_status=daily_status,
            history_text=history_text,
            history_messages=history_messages,
            manual_filters=manual_filters,
            current_date=current_date,
        ):
            if evt.get("type") == "delta" and evt.get("text"):
                yield evt["text"]
        return

    food_items = retrieve_food_items(
        query,
        db,
        user_profile,
        limit=10,
        manual_filters=manual_filters,
        current_date=current_date,
    )
    yield from generate_answer(query, food_items, user_profile, history_text, daily_status=daily_status)


def rag_event_stream(
    query: str,
    db: Session,
    user_id: Optional[str] = None,
    history_text: Optional[str] = None,
    history_messages: Optional[List[Dict[str, str]]] = None,
    manual_filters: Optional[Dict] = None,
    current_date: Optional[date] = None,
) -> Iterator[str]:
    """Yield NDJSON lines with live tool status, log proposals, menu cards, deltas, and follow-ups."""
    user_profile = _get_user_profile(db, user_id)
    daily_status = _get_daily_status(db, user_id, current_date)

    if _has_openai_key():
        for evt in run_chat_agent(
            query=query,
            db=db,
            user_id=user_id,
            user_profile=user_profile,
            daily_status=daily_status,
            history_text=history_text,
            history_messages=history_messages,
            manual_filters=manual_filters,
            current_date=current_date,
        ):
            yield json.dumps(evt) + "\n"
        return

    yield json.dumps({"type": "status", "text": "Searching UMass dining menus..."}) + "\n"
    food_items = retrieve_food_items(
        query,
        db,
        user_profile,
        limit=10,
        manual_filters=manual_filters,
        current_date=current_date,
    )
    if food_items:
        yield json.dumps({"type": "items", "items": [_serialize_item_card(i) for i in food_items[:6]]}) + "\n"
    for chunk in generate_answer(query, food_items, user_profile, history_text, daily_status=daily_status):
        yield json.dumps({"type": "delta", "text": chunk}) + "\n"
