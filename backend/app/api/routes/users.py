import logging
from datetime import date, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.auth import verify_internal_user
from app.core.config import umass_today
from app.core.database import get_db
from app.core.nutrition import goal_to_targets
from app.models import DietaryConstraint, DietHistory, Goal, User
from app.schemas import CustomGoalUpdate, FoodLogCreate, ProfilePreferencesPatch, UserProfileCreate

router = APIRouter()
logger = logging.getLogger(__name__)


@router.post("/profile")
def create_user_profile(
    profile: UserProfileCreate,
    db: Session = Depends(get_db),
    x_internal_secret: Optional[str] = Header(default=None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
):
    verify_internal_user(
        expected_user_id=profile.user_id,
        x_internal_secret=x_internal_secret,
        x_authenticated_user_id=x_authenticated_user_id,
    )

    try:
        user = db.query(User).filter(User.id == profile.user_id).first()
        if not user:
            user = User(id=profile.user_id, email=profile.email)
            db.add(user)
            db.flush()
        elif profile.email and user.email != profile.email:
            email_owner = db.query(User).filter(User.email == profile.email, User.id != user.id).first()
            if not email_owner:
                user.email = profile.email

        existing_goal = db.query(Goal).filter(Goal.user_id == user.id).first()
        preserved_cals = existing_goal.calories_target if existing_goal else None
        preserved_protein = existing_goal.protein_target if existing_goal else None

        db.query(DietaryConstraint).filter(DietaryConstraint.user_id == user.id).delete()
        db.query(Goal).filter(Goal.user_id == user.id).delete()

        if profile.goal:
            db.add(
                Goal(
                    user_id=user.id,
                    goal=profile.goal,
                    success_metric="TBD",
                    progress="0%",
                    calories_target=preserved_cals,
                    protein_target=preserved_protein,
                )
            )

        for diet in profile.diets:
            if diet.strip():
                db.add(DietaryConstraint(user_id=user.id, constraint=diet.strip(), constraint_type="preference"))

        for allergy in profile.allergies:
            if allergy.strip():
                db.add(DietaryConstraint(user_id=user.id, constraint=allergy.strip(), constraint_type="allergy"))

        for cuisine in profile.liked_cuisines:
            if cuisine.strip():
                db.add(DietaryConstraint(user_id=user.id, constraint=cuisine.strip(), constraint_type="cuisine"))

        if profile.dislikes and profile.dislikes.strip():
            db.add(
                DietaryConstraint(
                    user_id=user.id,
                    constraint=profile.dislikes.strip(),
                    constraint_type="dislike",
                )
            )

        db.commit()
        return {"status": "success"}
    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        logger.error("Failed to create user profile: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to save profile")


@router.get("/profile/{user_id}")
def get_user_profile(
    user_id: str,
    db: Session = Depends(get_db),
    x_internal_secret: Optional[str] = Header(default=None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
):
    verify_internal_user(
        expected_user_id=user_id,
        x_internal_secret=x_internal_secret,
        x_authenticated_user_id=x_authenticated_user_id,
    )

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User profile not found")

    goal = db.query(Goal).filter(Goal.user_id == user_id).first()
    constraints = db.query(DietaryConstraint).filter(DietaryConstraint.user_id == user_id).all()
    liked_cuisines = [c.constraint for c in constraints if c.constraint_type == "cuisine"]
    dislike_entry = next((c.constraint for c in constraints if c.constraint_type == "dislike"), "")
    return {
        "status": "success",
        "user_id": user.id,
        "email": user.email,
        "goal": goal.goal if goal else None,
        "liked_cuisines": liked_cuisines,
        "dislikes": dislike_entry,
        "dietary_constraints": [
            {"constraint": c.constraint, "constraint_type": c.constraint_type}
            for c in constraints
        ],
    }


@router.post("/{user_id}/log-food")
def log_food(
    user_id: str,
    payload: FoodLogCreate,
    db: Session = Depends(get_db),
    x_internal_secret: Optional[str] = Header(default=None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
):
    verify_internal_user(
        expected_user_id=user_id,
        x_internal_secret=x_internal_secret,
        x_authenticated_user_id=x_authenticated_user_id,
    )

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    try:
        log_date = date.fromisoformat(payload.date) if payload.date else umass_today()
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD")

    try:
        entry = DietHistory(
            user_id=user_id,
            date=log_date,
            item=payload.item_name.strip(),
            mealtime=payload.meal_type.strip().lower(),
            calories=payload.calories,
            protein_g=payload.protein or 0.0,
            carbs_g=payload.carbs or 0.0,
            fat_g=payload.fat or 0.0,
            allergens=[],
            diet_types=[],
        )
        db.add(entry)
        db.commit()
        db.refresh(entry)
        return {"status": "success", "id": entry.id}
    except Exception as e:
        db.rollback()
        logger.error("Failed to log food: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to log food")


@router.get("/{user_id}/log")
def get_daily_log(
    user_id: str,
    date_str: str = Query(..., description="Date in YYYY-MM-DD format"),
    db: Session = Depends(get_db),
    x_internal_secret: Optional[str] = Header(default=None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
):
    verify_internal_user(
        expected_user_id=user_id,
        x_internal_secret=x_internal_secret,
        x_authenticated_user_id=x_authenticated_user_id,
    )

    try:
        target_date = date.fromisoformat(date_str)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD")

    logs = (
        db.query(DietHistory)
        .filter(DietHistory.user_id == user_id, DietHistory.date == target_date)
        .order_by(DietHistory.id.desc())
        .all()
    )
    return logs


@router.get("/{user_id}/daily-summary")
def get_daily_summary(
    user_id: str,
    date_param: Optional[date] = Query(default=None, alias="date"),
    db: Session = Depends(get_db),
    x_internal_secret: Optional[str] = Header(default=None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
):
    verify_internal_user(
        expected_user_id=user_id,
        x_internal_secret=x_internal_secret,
        x_authenticated_user_id=x_authenticated_user_id,
    )

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    summary_date = date_param or umass_today()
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
        .filter(DietHistory.date == summary_date)
        .order_by(DietHistory.id.desc())
        .all()
    )

    calories_total = sum(e.calories or 0 for e in entries)
    protein_total = sum(e.protein_g or 0 for e in entries)
    carbs_total = sum(getattr(e, "carbs_g", 0) or 0 for e in entries)
    fat_total = sum(getattr(e, "fat_g", 0) or 0 for e in entries)

    history = [
        {
            "id": e.id,
            "item": e.item,
            "calories": e.calories,
            "protein": e.protein_g,
            "carbs": getattr(e, "carbs_g", 0) or 0,
            "fat": getattr(e, "fat_g", 0) or 0,
            "meal": e.mealtime,
        }
        for e in entries
    ]

    return {
        "status": "success",
        "date": summary_date.isoformat(),
        "goal": goal.goal if goal else None,
        "calories": {"total": calories_total, "target": cal_target},
        "protein": {"total": protein_total, "target": protein_target},
        "carbs": {"total": carbs_total, "target": carbs_target},
        "fat": {"total": fat_total, "target": fat_target},
        "history": history,
    }


@router.patch("/{user_id}/goals")
def update_user_goals(
    user_id: str,
    payload: CustomGoalUpdate,
    db: Session = Depends(get_db),
    x_internal_secret: Optional[str] = Header(default=None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
):
    verify_internal_user(
        expected_user_id=user_id,
        x_internal_secret=x_internal_secret,
        x_authenticated_user_id=x_authenticated_user_id,
    )

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    goal = db.query(Goal).filter(Goal.user_id == user_id).first()
    if not goal:
        goal = Goal(user_id=user_id, goal="Maintain Weight", success_metric="custom", progress="0%")
        db.add(goal)

    goal.calories_target = payload.calories
    goal.protein_target = payload.protein

    db.commit()
    db.refresh(goal)

    return {
        "status": "success",
        "calories": goal.calories_target,
        "protein": goal.protein_target,
    }


@router.delete("/{user_id}/log-food/{log_id}")
def delete_food_entry(
    user_id: str,
    log_id: int,
    db: Session = Depends(get_db),
    x_internal_secret: Optional[str] = Header(default=None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
):
    verify_internal_user(
        expected_user_id=user_id,
        x_internal_secret=x_internal_secret,
        x_authenticated_user_id=x_authenticated_user_id,
    )

    entry = (
        db.query(DietHistory)
        .filter(DietHistory.id == log_id)
        .filter(DietHistory.user_id == user_id)
        .first()
    )

    if not entry:
        raise HTTPException(status_code=404, detail="Log entry not found")

    db.delete(entry)
    db.commit()

    return {"status": "success", "message": "Entry deleted"}


@router.get("/{user_id}/weekly-trend")
def get_weekly_trend(
    user_id: str,
    days: int = Query(default=7, ge=3, le=30),
    end_date: Optional[date] = Query(default=None),
    db: Session = Depends(get_db),
    x_internal_secret: Optional[str] = Header(default=None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
):
    """Return daily nutrition totals for the past N days plus active logging streak."""
    verify_internal_user(
        expected_user_id=user_id,
        x_internal_secret=x_internal_secret,
        x_authenticated_user_id=x_authenticated_user_id,
    )

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    anchor = end_date or umass_today()
    start = anchor - timedelta(days=days - 1)

    goal = db.query(Goal).filter(Goal.user_id == user_id).first()
    if goal and goal.calories_target is not None and goal.protein_target is not None:
        cal_target = goal.calories_target
        protein_target = goal.protein_target
    else:
        cal_target, protein_target, _, _ = goal_to_targets(goal.goal if goal else None)

    entries = (
        db.query(DietHistory)
        .filter(
            DietHistory.user_id == user_id,
            DietHistory.date >= start,
            DietHistory.date <= anchor,
        )
        .all()
    )

    by_day = {}
    for e in entries:
        bucket = by_day.setdefault(
            e.date,
            {"calories": 0.0, "protein": 0.0, "carbs": 0.0, "fat": 0.0, "item_count": 0},
        )
        bucket["calories"] += e.calories or 0.0
        bucket["protein"] += e.protein_g or 0.0
        bucket["carbs"] += getattr(e, "carbs_g", 0) or 0.0
        bucket["fat"] += getattr(e, "fat_g", 0) or 0.0
        bucket["item_count"] += 1

    series = []
    for offset in range(days):
        d = start + timedelta(days=offset)
        b = by_day.get(d, {"calories": 0.0, "protein": 0.0, "carbs": 0.0, "fat": 0.0, "item_count": 0})
        series.append(
            {
                "date": d.isoformat(),
                "label": d.strftime("%a"),
                "calories": round(b["calories"], 1),
                "protein": round(b["protein"], 1),
                "carbs": round(b["carbs"], 1),
                "fat": round(b["fat"], 1),
                "item_count": b["item_count"],
            }
        )

    # Calculate active logging streak ending today (or yesterday if nothing logged yet today).
    logged_dates = {
        row[0]
        for row in db.query(DietHistory.date)
        .filter(DietHistory.user_id == user_id, DietHistory.date <= anchor)
        .distinct()
        .all()
    }
    streak = 0
    cursor = anchor if anchor in logged_dates else anchor - timedelta(days=1)
    while cursor in logged_dates:
        streak += 1
        cursor -= timedelta(days=1)

    return {
        "status": "success",
        "days": series,
        "targets": {"calories": cal_target, "protein": protein_target},
        "streak_days": streak,
    }


def _merge_string_list(existing: list[str], to_add: list[str], to_remove: list[str]) -> list[str]:
    remove_lower = {r.strip().lower() for r in to_remove if r and r.strip()}
    result: list[str] = []
    seen: set[str] = set()
    for item in existing:
        clean = item.strip()
        if not clean:
            continue
        low = clean.lower()
        if low in remove_lower or low in seen:
            continue
        seen.add(low)
        result.append(clean)
    for item in to_add:
        clean = item.strip()
        if not clean:
            continue
        low = clean.lower()
        if low in remove_lower or low in seen:
            continue
        seen.add(low)
        result.append(clean)
    return result


@router.patch("/{user_id}/preferences")
def patch_user_preferences(
    user_id: str,
    payload: ProfilePreferencesPatch,
    db: Session = Depends(get_db),
    x_internal_secret: Optional[str] = Header(default=None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
):
    """Incrementally update dietary preferences, dislikes, allergies, cuisines, or goals."""
    verify_internal_user(
        expected_user_id=user_id,
        x_internal_secret=x_internal_secret,
        x_authenticated_user_id=x_authenticated_user_id,
    )

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    try:
        constraints = db.query(DietaryConstraint).filter(DietaryConstraint.user_id == user_id).all()

        existing_diets = [c.constraint for c in constraints if c.constraint_type == "preference"]
        existing_allergies = [c.constraint for c in constraints if c.constraint_type == "allergy"]
        existing_cuisines = [c.constraint for c in constraints if c.constraint_type == "cuisine"]
        raw_dislikes = [c.constraint for c in constraints if c.constraint_type == "dislike"]
        existing_dislikes = [
            part.strip()
            for entry in raw_dislikes
            for part in entry.split(",")
            if part.strip()
        ]

        next_diets = _merge_string_list(existing_diets, payload.add_diets, payload.remove_diets)
        next_allergies = _merge_string_list(existing_allergies, payload.add_allergies, payload.remove_allergies)
        next_cuisines = _merge_string_list(existing_cuisines, payload.add_liked_cuisines, payload.remove_liked_cuisines)
        next_dislikes = _merge_string_list(existing_dislikes, payload.add_dislikes, payload.remove_dislikes)

        db.query(DietaryConstraint).filter(DietaryConstraint.user_id == user_id).delete()
        for d in next_diets:
            db.add(DietaryConstraint(user_id=user_id, constraint=d, constraint_type="preference"))
        for a in next_allergies:
            db.add(DietaryConstraint(user_id=user_id, constraint=a, constraint_type="allergy"))
        for c in next_cuisines:
            db.add(DietaryConstraint(user_id=user_id, constraint=c, constraint_type="cuisine"))
        if next_dislikes:
            db.add(
                DietaryConstraint(
                    user_id=user_id,
                    constraint=", ".join(next_dislikes),
                    constraint_type="dislike",
                )
            )

        if payload.goal is not None or payload.calories_target is not None or payload.protein_target is not None:
            goal = db.query(Goal).filter(Goal.user_id == user_id).first()
            if not goal:
                goal = Goal(
                    user_id=user_id,
                    goal=(payload.goal or "Maintain Weight").strip(),
                    success_metric="custom",
                    progress="0%",
                )
                db.add(goal)
            elif payload.goal is not None and payload.goal.strip():
                goal.goal = payload.goal.strip()

            if payload.calories_target is not None:
                goal.calories_target = max(800, min(int(payload.calories_target), 6000))
            if payload.protein_target is not None:
                goal.protein_target = max(20, min(int(payload.protein_target), 400))

        db.commit()
        goal_row = db.query(Goal).filter(Goal.user_id == user_id).first()
        return {
            "status": "success",
            "diets": next_diets,
            "allergies": next_allergies,
            "liked_cuisines": next_cuisines,
            "dislikes": ", ".join(next_dislikes),
            "goal": goal_row.goal if goal_row else None,
            "calories_target": goal_row.calories_target if goal_row else None,
            "protein_target": goal_row.protein_target if goal_row else None,
        }
    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        logger.error("Failed to patch preferences: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to update preferences")
