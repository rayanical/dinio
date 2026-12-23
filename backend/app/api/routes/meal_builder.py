from datetime import date
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, model_validator
from sqlalchemy.orm import Session

from app.core.auth import verify_internal_user
from app.core.config import umass_today
from app.core.database import get_db
from app.core.nutrition import goal_to_targets, protein_density_score
from app.core.rag import _get_user_profile
from app.core.retrieval import search_menu_items
from app.models import DietHistory, Goal, User

router = APIRouter()


class MealBuilderRequest(BaseModel):
    user_id: str
    date: Optional[Any] = None
    calorie_target: Optional[float] = None
    protein_target: Optional[float] = None
    dining_halls: Optional[List[str]] = None
    meals: Optional[List[str]] = None
    max_items: int = 4

    @model_validator(mode="before")
    @classmethod
    def parse_date(cls, data: Any) -> Any:
        if isinstance(data, dict) and isinstance(data.get("date"), str):
            try:
                data["date"] = date.fromisoformat(data["date"])
            except ValueError:
                data["date"] = None
        return data


def _compute_daily_gap(db: Session, user_id: str, target_date: date) -> Dict[str, float]:
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    goal = db.query(Goal).filter(Goal.user_id == user_id).first()
    cal_target, protein_target, carbs_target, fat_target = goal_to_targets(goal.goal if goal else None)

    if goal:
        if goal.calories_target is not None:
            cal_target = goal.calories_target
        if goal.protein_target is not None:
            protein_target = goal.protein_target

    entries = (
        db.query(DietHistory)
        .filter(DietHistory.user_id == user_id)
        .filter(DietHistory.date == target_date)
        .all()
    )

    calories_total = sum(e.calories or 0 for e in entries)
    protein_total = sum(e.protein_g or 0 for e in entries)
    carbs_total = sum(getattr(e, "carbs_g", 0) or 0 for e in entries)
    fat_total = sum(getattr(e, "fat_g", 0) or 0 for e in entries)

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
        "remaining_carbs": max(carbs_target - carbs_total, 0),
        "remaining_fat": max(fat_target - fat_total, 0),
    }


def _simplify_items(items: List) -> List[Dict]:
    simplified = []
    for item in items:
        simplified.append(
            {
                "id": item.id,
                "item": item.item,
                "dining_hall": item.dining_hall,
                "station": getattr(item, "station", None),
                "calories": float(item.calories) if item.calories is not None else 0.0,
                "protein": float(item.protein_g) if item.protein_g is not None else 0.0,
                "carbs": float(item.carbs_g) if item.carbs_g is not None else 0.0,
                "fat": float(item.fat_g) if item.fat_g is not None else 0.0,
                "availability": item.availability_today or [],
                "diet_types": item.diet_types or [],
            }
        )
    return simplified


def _build_plan(
    items: List[Dict],
    calorie_target: float,
    protein_target: float,
    max_items: int,
    mode: str,
) -> Dict:
    if not items:
        return {
            "label": "No items available",
            "items": [],
            "totals": {"calories": 0, "protein": 0, "carbs": 0, "fat": 0},
        }

    if mode == "protein":
        ranked = sorted(
            items,
            key=lambda x: (-protein_density_score(x["protein"], x["calories"]), -x["protein"]),
        )
        label = "High Protein Focus"
    elif mode == "low_carb":
        ranked = sorted(items, key=lambda x: (x.get("carbs", 999), -protein_density_score(x["protein"], x["calories"])))
        label = "Low Carb / Keto Friendly"
    elif mode == "convenience":
        base_ranked = sorted(items, key=lambda x: -protein_density_score(x["protein"], x["calories"]))
        top_halls = [x["dining_hall"] for x in base_ranked[:8]]
        if top_halls:
            best_hall = max(set(top_halls), key=top_halls.count)
            ranked = [x for x in base_ranked if x["dining_hall"] == best_hall]
            label = f"Convenience ({best_hall})"
        else:
            ranked = base_ranked
            label = "Convenience"
    elif mode == "volume":
        ranked = sorted(items, key=lambda x: (x["calories"], -x["protein"]))
        label = "Volume / Light Meal"
    else:
        ranked = sorted(
            items,
            key=lambda x: (abs(x["calories"] - (calorie_target / max(max_items, 1))), -x["protein"]),
        )
        label = "Balanced Plate"

    selected: List[Dict] = []
    seen_names = set()
    total_cal = 0.0
    total_pro = 0.0
    total_carbs = 0.0
    total_fat = 0.0

    for food in ranked:
        if len(selected) >= max_items:
            break
        if food["item"] in seen_names:
            continue

        selected.append(food)
        seen_names.add(food["item"])

        total_cal += food["calories"]
        total_pro += food["protein"]
        total_carbs += food.get("carbs", 0)
        total_fat += food.get("fat", 0)

        if protein_target > 0 and calorie_target > 0:
            if total_pro >= protein_target and total_cal >= calorie_target * 0.95:
                break

    return {
        "label": label,
        "items": selected,
        "totals": {
            "calories": round(total_cal, 1),
            "protein": round(total_pro, 1),
            "carbs": round(total_carbs, 1),
            "fat": round(total_fat, 1),
        },
    }


@router.post("/suggest")
def suggest_meal_plan(
    req: MealBuilderRequest,
    db: Session = Depends(get_db),
    x_internal_secret: Optional[str] = Header(default=None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
):
    verify_internal_user(
        expected_user_id=req.user_id,
        x_internal_secret=x_internal_secret,
        x_authenticated_user_id=x_authenticated_user_id,
    )

    target_date = req.date if isinstance(req.date, date) else umass_today()
    gap = _compute_daily_gap(db, req.user_id, target_date)

    target_calories = max(
        req.calorie_target if req.calorie_target is not None else gap["remaining_calories"],
        0,
    )
    target_protein = max(
        req.protein_target if req.protein_target is not None else gap["remaining_protein"],
        0,
    )

    user_profile = _get_user_profile(db, req.user_id) or {}
    filters: Dict[str, Any] = {
        "diets": user_profile.get("diets") or [],
        "allergies": user_profile.get("allergies") or [],
    }
    if req.dining_halls:
        filters["dining_halls"] = req.dining_halls
    if req.meals:
        filters["meals"] = req.meals

    items = search_menu_items(
        db=db,
        filters=filters,
        limit=250,
        sort_by="protein_desc",
        current_date=target_date,
    )

    all_simplified = [item for item in _simplify_items(items) if item["calories"] or item["protein"]]
    substantial = [item for item in all_simplified if item["calories"] >= 35]
    simplified = substantial if len(substantial) >= 4 else all_simplified

    if not simplified:
        return {
            "status": "no-items",
            "message": "No menu items available for the selected date/filters.",
            "remaining": {
                "calories": gap["remaining_calories"],
                "protein": gap["remaining_protein"],
                "carbs": gap["remaining_carbs"],
                "fat": gap["remaining_fat"],
            },
            "meals": [],
        }

    max_items = max(1, min(req.max_items, 6))
    is_single_hall = bool(req.dining_halls and len(req.dining_halls) == 1)

    plans = [
        _build_plan(simplified, target_calories, target_protein, max_items, mode="protein"),
        _build_plan(simplified, target_calories, target_protein, max_items, mode="balanced"),
        _build_plan(simplified, target_calories, target_protein, max_items, mode="low_carb"),
        _build_plan(
            simplified,
            target_calories,
            target_protein,
            max_items,
            mode="volume" if is_single_hall else "convenience",
        ),
    ]

    return {
        "status": "success",
        "remaining": {
            "calories": gap["remaining_calories"],
            "protein": gap["remaining_protein"],
            "carbs": gap["remaining_carbs"],
            "fat": gap["remaining_fat"],
        },
        "meals": plans,
    }
