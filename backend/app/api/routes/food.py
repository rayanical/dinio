from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.dining_schedule import DEFAULT_HALLS, current_umass_meal, hall_open_status
from app.core.nutrition import is_high_protein_dish, protein_density_score, protein_per_100kcal
from app.core.rag import _get_user_profile
from app.core.retrieval import resolve_menu_date, search_menu_items
from app.core.semantic_retrieval import semantic_search
from app.models import DiningHallMenu, PGVECTOR_AVAILABLE
from app.schemas import FoodItem

router = APIRouter()

DEFAULT_MEALS = ["Breakfast", "Lunch", "Dinner", "Late Night", "Brunch", "Grab' n Go"]
DEFAULT_DIETS = ["Vegan", "Vegetarian", "Halal", "Kosher", "Gluten-Free", "Sustainable"]


@router.get("/search", response_model=List[FoodItem])
def search_food(
    q: Optional[str] = Query(None, description="Search term"),
    dining_hall: Optional[str] = Query(None),
    meal: Optional[str] = Query(None),
    diets: Optional[List[str]] = Query(None),
    allergies: Optional[List[str]] = Query(None),
    min_calories: Optional[float] = Query(None),
    max_calories: Optional[float] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    structured_filters = {
        "item_name": q,
        "dining_hall": dining_hall,
        "meal": meal,
        "diets": diets or [],
        "allergies": allergies or [],
        "min_calories": min_calories,
        "max_calories": max_calories,
    }
    return search_menu_items(db=db, filters=structured_filters, limit=limit)


@router.get("/semantic", response_model=List[FoodItem])
def semantic_food_search(
    q: str = Query(..., min_length=2, description="Natural language vibe or craving"),
    dining_hall: Optional[str] = Query(None),
    meal: Optional[str] = Query(None),
    diets: Optional[List[str]] = Query(None),
    allergies: Optional[List[str]] = Query(None),
    min_calories: Optional[float] = Query(None),
    max_calories: Optional[float] = Query(None),
    limit: int = Query(24, ge=1, le=60),
    db: Session = Depends(get_db),
):
    """Vector similarity search over pgvector embeddings with SQL keyword fallback."""
    is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"
    items: List[DiningHallMenu] = []

    if is_pg and PGVECTOR_AVAILABLE:
        try:
            items = semantic_search(
                query=q,
                db=db,
                limit=limit * 2,
                similarity_threshold=0.22,
                required_diets=diets or None,
                excluded_allergens=allergies or None,
                dining_hall=dining_hall,
                meal=meal,
            )
            if min_calories is not None:
                items = [i for i in items if i.calories is not None and i.calories >= min_calories]
            if max_calories is not None:
                items = [i for i in items if i.calories is not None and i.calories <= max_calories]
            items = items[:limit]
        except Exception:
            items = []

    if not items:
        items = search_menu_items(
            db=db,
            filters={
                "item_name": q,
                "dining_hall": dining_hall,
                "meal": meal,
                "diets": diets or [],
                "allergies": allergies or [],
                "min_calories": min_calories,
                "max_calories": max_calories,
            },
            limit=limit,
        )
    return items


@router.get("/{item_id}/similar", response_model=List[FoodItem])
def get_similar_food(
    item_id: int,
    limit: int = Query(6, ge=1, le=20),
    db: Session = Depends(get_db),
):
    """Find similar dishes using stored pgvector embeddings (zero OpenAI cost)."""
    source = db.query(DiningHallMenu).filter(DiningHallMenu.id == item_id).first()
    if not source:
        raise HTTPException(status_code=404, detail="Menu item not found")

    latest_date = resolve_menu_date(db)
    is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"

    if is_pg and PGVECTOR_AVAILABLE:
        try:
            rows = db.execute(
                text(
                    """
                    SELECT m.id
                    FROM dining_hall_menu m
                    JOIN dining_hall_menu src ON src.id = :item_id
                    WHERE m.id != :item_id
                      AND m.last_updated = :latest_date
                      AND m.embedding IS NOT NULL
                      AND src.embedding IS NOT NULL
                    ORDER BY m.embedding <=> src.embedding
                    LIMIT :limit
                    """
                ),
                {"item_id": item_id, "latest_date": latest_date, "limit": limit},
            ).fetchall()
            if rows:
                ids = [r[0] for r in rows]
                by_id = {
                    i.id: i
                    for i in db.query(DiningHallMenu).filter(DiningHallMenu.id.in_(ids)).all()
                }
                return [by_id[i] for i in ids if i in by_id]
        except Exception:
            db.rollback()

    # Fallback when embeddings aren't available (e.g., SQLite tests): match diet/calories
    candidates = (
        db.query(DiningHallMenu)
        .filter(DiningHallMenu.id != item_id, DiningHallMenu.last_updated == latest_date)
        .all()
    )
    src_diets = set(d.lower() for d in (source.diet_types or []))
    src_cals = source.calories or 300.0

    def sim_score(other: DiningHallMenu) -> tuple:
        other_diets = set(d.lower() for d in (other.diet_types or []))
        overlap = len(src_diets & other_diets)
        cal_diff = abs((other.calories or 300.0) - src_cals)
        return (-overlap, cal_diff)

    candidates.sort(key=sim_score)
    return candidates[:limit]


@router.get("/best-hall")
def get_best_hall(
    meal: Optional[str] = Query(None),
    user_id: Optional[str] = Query(None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
    db: Session = Depends(get_db),
):
    """Rank all 4 UMass dining halls for the current meal and user's dietary profile."""
    effective_uid = x_authenticated_user_id or user_id
    user_profile = _get_user_profile(db, effective_uid) if effective_uid else None

    target_meal = meal or current_umass_meal()
    latest_date = resolve_menu_date(db)

    base_filters: Dict[str, Any] = {
        "diets": (user_profile or {}).get("diets") or [],
        "allergies": (user_profile or {}).get("allergies") or [],
        "meal": target_meal,
    }
    matched_items = search_menu_items(
        db=db,
        filters=base_filters,
        limit=400,
        sort_by="protein_desc",
        current_date=latest_date,
    )

    used_meal_filter = True
    if not matched_items:
        # If Late Night or off-hour meal has no rows, fall back to full day's menu.
        used_meal_filter = False
        base_filters.pop("meal", None)
        matched_items = search_menu_items(
            db=db,
            filters=base_filters,
            limit=400,
            sort_by="protein_desc",
            current_date=latest_date,
        )

    by_hall: Dict[str, List[DiningHallMenu]] = {h: [] for h in DEFAULT_HALLS}
    for item in matched_items:
        if item.dining_hall in by_hall:
            by_hall[item.dining_hall].append(item)

    goal_text = ((user_profile or {}).get("goal") or "").lower()
    wants_low_cal = "lose" in goal_text or "cut" in goal_text

    rankings: List[Dict[str, Any]] = []
    for hall in DEFAULT_HALLS:
        items = by_hall[hall]
        open_info = hall_open_status(hall)
        high_protein_count = sum(1 for i in items if is_high_protein_dish(i.protein_g, i.calories))
        low_cal_count = sum(
            1 for i in items if i.calories is not None and 60 <= i.calories <= 450 and protein_per_100kcal(i.protein_g, i.calories) >= 5.0
        )
        max_density = max((protein_density_score(i.protein_g, i.calories) for i in items), default=0.0)

        # Score favors open halls, matching variety, and goal-aligned protein-dense standout dishes.
        goal_metric = low_cal_count if wants_low_cal else high_protein_count
        score = (
            (30.0 if open_info["is_open"] else 0.0)
            + min(len(items), 40) * 0.6
            + goal_metric * 3.0
            + min(max_density, 60.0) * 0.3
        )

        top_picks = sorted(
            items,
            key=lambda i: (
                -protein_density_score(i.protein_g, i.calories)
                if not wants_low_cal
                else (-(protein_per_100kcal(i.protein_g, i.calories)), i.calories or 9999),
                -(i.protein_g or 0),
            ),
        )[:3]

        rankings.append(
            {
                "dining_hall": hall,
                "score": round(score, 1),
                "is_open": open_info["is_open"],
                "status_label": open_info["status_label"],
                "hours_label": open_info["hours_label"],
                "matching_dishes": len(items),
                "high_protein_count": high_protein_count,
                "top_picks": [
                    {
                        "id": p.id,
                        "item": p.item,
                        "station": getattr(p, "station", None),
                        "calories": p.calories,
                        "protein_g": p.protein_g,
                        "carbs_g": p.carbs_g,
                        "fat_g": p.fat_g,
                    }
                    for p in top_picks
                ],
            }
        )

    rankings.sort(key=lambda r: (-r["score"], -r["high_protein_count"], -r["matching_dishes"]))
    winner = rankings[0] if rankings else None
    reason = ""
    if winner:
        if wants_low_cal:
            reason = f"{winner['dining_hall']} leads with {winner['matching_dishes']} matching dishes for your goal ({winner['status_label']})."
        else:
            reason = f"{winner['dining_hall']} leads with {winner['high_protein_count']} high-protein dishes out of {winner['matching_dishes']} matches ({winner['status_label']})."

    return {
        "meal": target_meal,
        "meal_filtered": used_meal_filter,
        "menu_date": latest_date.isoformat(),
        "personalized": bool(user_profile),
        "winner": winner["dining_hall"] if winner else None,
        "reason": reason,
        "rankings": rankings,
    }


@router.get("/options")
def get_filter_options(db: Session = Depends(get_db)):
    halls_query = db.query(DiningHallMenu.dining_hall).distinct().all()
    dining_halls = sorted([h[0] for h in halls_query if h[0]]) or DEFAULT_HALLS
    return {
        "dining_halls": dining_halls,
        "meals": DEFAULT_MEALS,
        "diets": DEFAULT_DIETS,
    }


@router.get("/stats")
def get_menu_stats(db: Session = Depends(get_db)):
    """Public live menu pulse for the landing page."""
    latest_date = resolve_menu_date(db)
    rows = (
        db.query(DiningHallMenu.dining_hall, func.count(DiningHallMenu.id))
        .filter(DiningHallMenu.last_updated == latest_date)
        .group_by(DiningHallMenu.dining_hall)
        .all()
    )
    halls = {hall: count for hall, count in rows if hall}
    total_items = sum(halls.values())

    sample = (
        db.query(DiningHallMenu)
        .filter(
            DiningHallMenu.last_updated == latest_date,
            DiningHallMenu.protein_g.isnot(None),
            DiningHallMenu.calories.isnot(None),
            DiningHallMenu.calories > 80,
        )
        .order_by(DiningHallMenu.protein_g.desc())
        .limit(4)
        .all()
    )
    return {
        "total_items": total_items,
        "halls": halls,
        "last_updated": latest_date.isoformat() if total_items > 0 else None,
        "sample_items": [
            {
                "id": item.id,
                "item": item.item,
                "dining_hall": item.dining_hall,
                "station": getattr(item, "station", None),
                "calories": item.calories,
                "protein_g": item.protein_g,
                "diet_types": item.diet_types or [],
            }
            for item in sample
        ],
    }
