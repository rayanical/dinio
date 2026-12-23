import logging
from datetime import date
from typing import Dict, List, Optional

from sqlalchemy import String, and_, func, or_
from sqlalchemy.orm import Session

from app.core.config import umass_today
from app.core.dining_schedule import (
    current_umass_meal,
    has_explicit_hall,
    has_explicit_meal,
    is_indulgent_craving,
    is_right_now_query,
    open_dining_halls,
)
from app.core.query_parser import SearchIntent, _legacy_parse_user_query, ai_parse_query
from app.core.text_to_sql import text_to_sql_retrieve
from app.models import DiningHallMenu, PGVECTOR_AVAILABLE

logger = logging.getLogger(__name__)

DIET_SEARCH_ALIASES: Dict[str, List[str]] = {
    "vegan": ["vegan", "plant based"],
    "plant based": ["plant based", "vegan"],
    "plant-based": ["plant based", "vegan"],
    "vegetarian": ["vegetarian"],
    "halal": ["halal"],
    "kosher": ["kosher"],
    "gluten-free": ["gluten-free", "gluten free"],
    "gluten free": ["gluten-free", "gluten free"],
    "sustainable": ["sustainable"],
}


def _is_postgres(db: Session) -> bool:
    return db.bind is not None and db.bind.dialect.name == "postgresql"


def resolve_menu_date(db: Session, requested_date: Optional[date] = None) -> date:
    """
    Return the requested menu date if menu items exist for it, otherwise fall back
    to the latest scraped menu date so evenings (UTC rollover) and school breaks
    still return usable menus.
    """
    target_date = requested_date or umass_today()
    has_target = (
        db.query(DiningHallMenu.id)
        .filter(DiningHallMenu.last_updated == target_date)
        .first()
        is not None
    )
    if has_target:
        return target_date

    latest_date = db.query(func.max(DiningHallMenu.last_updated)).scalar()
    return latest_date or target_date


def _array_contains_expr(column, term: str, is_postgres: bool):
    if is_postgres:
        return func.array_to_string(column, ",").ilike(f"%{term}%")
    return func.lower(func.cast(column, String)).like(f"%{term.lower()}%")


def build_sql_filters(
    filters: Dict,
    db: Session,
    current_date: Optional[date] = None,
) -> List:
    conditions = []
    is_pg = _is_postgres(db)

    filter_date = resolve_menu_date(db, current_date)
    conditions.append(DiningHallMenu.last_updated == filter_date)

    if filters.get("item_name"):
        search_term = str(filters["item_name"]).strip()
        if search_term:
            conditions.append(DiningHallMenu.item.ilike(f"%{search_term}%"))

    dining_halls = filters.get("dining_halls") or []
    if not dining_halls and filters.get("dining_hall"):
        dining_halls = [filters["dining_hall"]]
    if dining_halls:
        normalized_halls = [h.strip() for h in dining_halls if h and h.strip()]
        if normalized_halls:
            conditions.append(
                or_(*[func.lower(DiningHallMenu.dining_hall) == h.lower() for h in normalized_halls])
            )

    meals = filters.get("meals") or []
    if not meals and filters.get("meal"):
        meals = [filters["meal"]]
    if meals:
        meal_conditions = [
            _array_contains_expr(DiningHallMenu.availability_today, m.strip().lower(), is_pg)
            for m in meals
            if m and m.strip()
        ]
        if meal_conditions:
            conditions.append(or_(*meal_conditions))

    diets = filters.get("diets") or filters.get("dietary_restrictions") or []
    if diets:
        diet_conditions = []
        for diet in diets:
            if not diet or not diet.strip():
                continue
            aliases = DIET_SEARCH_ALIASES.get(diet.strip().lower(), [diet.strip()])
            alias_exprs = [_array_contains_expr(DiningHallMenu.diet_types, alias, is_pg) for alias in aliases]
            diet_conditions.append(or_(*alias_exprs))
        if diet_conditions:
            conditions.append(and_(*diet_conditions))

    allergies = filters.get("allergies") or filters.get("allergens_to_exclude") or []
    for allergen in allergies:
        if not allergen or not allergen.strip():
            continue
        term = allergen.strip()
        conditions.append(
            or_(
                DiningHallMenu.allergens.is_(None),
                ~_array_contains_expr(DiningHallMenu.allergens, term, is_pg),
            )
        )

    if filters.get("min_calories") is not None:
        conditions.append(DiningHallMenu.calories >= filters["min_calories"])
    if filters.get("max_calories") is not None:
        conditions.append(DiningHallMenu.calories <= filters["max_calories"])
    if filters.get("min_protein") is not None:
        conditions.append(DiningHallMenu.protein_g >= filters["min_protein"])
    if filters.get("max_protein") is not None:
        conditions.append(DiningHallMenu.protein_g <= filters["max_protein"])

    return conditions


def search_menu_items(
    db: Session,
    filters: Optional[Dict] = None,
    limit: int = 50,
    sort_by: Optional[str] = None,
    current_date: Optional[date] = None,
) -> List[DiningHallMenu]:
    """Direct deterministic SQL search without LLM calls."""
    applied_filters = filters or {}
    conditions = build_sql_filters(applied_filters, db, current_date)
    q = db.query(DiningHallMenu)
    if conditions:
        q = q.filter(and_(*conditions))

    if sort_by == "protein_desc":
        q = q.order_by(func.coalesce(DiningHallMenu.protein_g, 0).desc(), DiningHallMenu.item.asc())
    elif sort_by == "calories_asc":
        q = q.order_by(func.coalesce(DiningHallMenu.calories, 99999).asc(), DiningHallMenu.item.asc())
    elif sort_by == "calories_desc":
        q = q.order_by(func.coalesce(DiningHallMenu.calories, 0).desc(), DiningHallMenu.item.asc())
    else:
        q = q.order_by(DiningHallMenu.dining_hall.asc(), DiningHallMenu.item.asc())

    return q.limit(limit).all()


def _intent_filters_to_dict(intent: SearchIntent) -> Dict:
    from app.core.query_parser import SearchFilters

    f = intent.filters or SearchFilters()
    nc = f.nutritional_constraints or {}
    dining_halls = f.dining_halls or []
    meals = f.meals or []
    dietary_restrictions = f.dietary_restrictions or []
    allergens_to_exclude = f.allergens_to_exclude or []

    primary_hall = dining_halls[0] if dining_halls else None
    primary_meal = meals[0] if meals else None

    return {
        "dining_halls": dining_halls,
        "meals": meals,
        "dining_hall": primary_hall,
        "meal": primary_meal,
        "dietary_restrictions": dietary_restrictions,
        "allergens_to_exclude": allergens_to_exclude,
        "diets": dietary_restrictions,
        "allergies": allergens_to_exclude,
        "min_calories": nc.get("min_calories"),
        "max_calories": nc.get("max_calories"),
        "min_protein": nc.get("min_protein"),
        "max_protein": nc.get("max_protein"),
        "sort_by": f.sort_by,
        "search_query": intent.search_query,
        "item_name": None,
    }


def retrieve_food_items(
    query: str,
    db: Session,
    user_profile: Optional[Dict] = None,
    limit: int = 10,
    order_by: str = "calories",
    use_hybrid: bool = True,
    structured_filters: Optional[Dict] = None,
    manual_filters: Optional[Dict] = None,
    current_date: Optional[date] = None,
) -> List[DiningHallMenu]:
    if manual_filters and not structured_filters:
        structured_filters = manual_filters

    resolved_date = resolve_menu_date(db, current_date)

    # Pure structured lookup with empty query needs no LLM parsing.
    if not query.strip():
        return search_menu_items(
            db=db,
            filters=structured_filters or {},
            limit=limit,
            current_date=resolved_date,
        )

    try:
        intent: SearchIntent = ai_parse_query(query, user_profile)
    except Exception as e:
        logger.error(f"ai_parse_query failed unexpectedly: {e}", exc_info=True)
        return _legacy_retrieve(query, db, user_profile, limit, order_by, structured_filters, resolved_date)

    intent_filters = _intent_filters_to_dict(intent)
    logger.info(f"Parsed intent: {intent.intent_type}, filters: {intent_filters}")

    if structured_filters:
        intent_filters.update({k: v for k, v in structured_filters.items() if v})

    # Time-aware auto-defaults when user asks about "rn" / "right now" / "best place to eat"
    # without manually selecting or naming another meal/hall.
    auto_applied_meal = False
    if is_right_now_query(query):
        if not intent_filters.get("meals") and not intent_filters.get("meal") and not has_explicit_meal(query):
            now_meal = current_umass_meal().lower()
            intent_filters["meals"] = [now_meal]
            intent_filters["meal"] = now_meal
            auto_applied_meal = True
        if not intent_filters.get("dining_halls") and not intent_filters.get("dining_hall") and not has_explicit_hall(query):
            open_halls = open_dining_halls()
            if open_halls:
                intent_filters["dining_halls"] = open_halls

    # Do not let healthy profile goals fight an explicit indulgent ("big back" / sweet) craving.
    if is_indulgent_craving(query):
        intent_filters["max_calories"] = None
        intent_filters["min_protein"] = None
        if not intent_filters.get("sort_by"):
            intent_filters["sort_by"] = "calories_desc"

    # Only short-circuit to legacy SQL when there's an explicit item_name lookup or non-Postgres DB.
    if intent_filters.get("item_name"):
        return _legacy_retrieve(query, db, user_profile, limit, order_by, intent_filters, resolved_date)

    if intent.intent_type == "factual_lookup" and _is_postgres(db):
        try:
            items, err = text_to_sql_retrieve(
                query=intent.search_query or query,
                db=db,
                user_profile=user_profile,
                manual_filters=intent_filters,
                limit=limit,
                current_date=resolved_date,
            )
            if not err and items:
                return items
        except Exception as e:
            logger.error(f"text_to_sql_retrieve failed, falling back to hybrid: {e}", exc_info=True)

    if use_hybrid and _is_postgres(db):
        try:
            from app.core.semantic_retrieval import hybrid_retrieve

            results = hybrid_retrieve(
                query=intent.search_query or query,
                db=db,
                user_profile=user_profile,
                limit=limit,
                use_semantic=PGVECTOR_AVAILABLE,
                use_text_to_sql=True,
                manual_filters=intent_filters,
                current_date=resolved_date,
                parsed_intent=intent,
            )
            if results:
                return results
        except Exception as e:
            logger.error(f"Hybrid retrieval failed, falling back to legacy: {e}", exc_info=True)

    results = _legacy_retrieve(query, db, user_profile, limit, order_by, intent_filters, resolved_date)
    if not results and auto_applied_meal:
        # Graceful fallback if current meal period has no rows (e.g., Late Night or off-hour scrape).
        relaxed = dict(intent_filters)
        relaxed["meals"] = []
        relaxed["meal"] = None
        results = _legacy_retrieve(query, db, user_profile, limit, order_by, relaxed, resolved_date)
    return results


def _legacy_retrieve(
    query: str,
    db: Session,
    user_profile: Optional[Dict] = None,
    limit: int = 10,
    order_by: str = "calories",
    structured_filters: Optional[Dict] = None,
    current_date: Optional[date] = None,
) -> List[DiningHallMenu]:
    legacy_filters = _legacy_parse_user_query(query, user_profile)
    mapped_filters: Dict = {
        "dining_hall": legacy_filters.get("dining_hall"),
        "meal": legacy_filters.get("meal"),
        "diets": legacy_filters.get("diets") or [],
        "allergies": legacy_filters.get("allergies") or [],
        "min_calories": legacy_filters.get("min_calories"),
        "max_calories": legacy_filters.get("max_calories"),
        "min_protein": legacy_filters.get("min_protein"),
        "max_protein": legacy_filters.get("max_protein"),
        "item_name": None,
    }

    if structured_filters:
        for k, v in structured_filters.items():
            if v is not None:
                mapped_filters[k] = v

    sort_by = mapped_filters.get("sort_by")
    if not sort_by:
        query_lower = query.lower()
        if "protein" in query_lower:
            sort_by = "protein_desc"
        elif any(w in query_lower for w in ("best", "top", "highest", "low")):
            if "calorie" in query_lower and "low" in query_lower:
                sort_by = "calories_asc"
            elif "calorie" in query_lower:
                sort_by = "calories_desc"

    return search_menu_items(
        db=db,
        filters=mapped_filters,
        limit=limit,
        sort_by=sort_by,
        current_date=current_date,
    )
