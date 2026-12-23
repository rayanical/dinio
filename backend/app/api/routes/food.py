from typing import List, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.retrieval import search_menu_items
from app.models import DiningHallMenu
from app.schemas import FoodItem

router = APIRouter()

DEFAULT_HALLS = ["Berkshire", "Franklin", "Hampshire", "Worcester"]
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


@router.get("/options")
def get_filter_options(db: Session = Depends(get_db)):
    halls_query = db.query(DiningHallMenu.dining_hall).distinct().all()
    dining_halls = sorted([h[0] for h in halls_query if h[0]]) or DEFAULT_HALLS
    return {
        "dining_halls": dining_halls,
        "meals": DEFAULT_MEALS,
        "diets": DEFAULT_DIETS,
    }
