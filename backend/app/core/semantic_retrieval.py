"""
Semantic Retrieval.

This module implements semantic search using pgvector. It finds items
similar to a query based on vector embeddings, with support for strict pre-filtering
based on dietary constraints.
"""

import logging
from concurrent.futures import ThreadPoolExecutor
from typing import List, Optional, Dict
from datetime import date
from sqlalchemy.orm import Session
from sqlalchemy import text
from app.models import DiningHallMenu, PGVECTOR_AVAILABLE
from app.core.embeddings import get_embedding

logger = logging.getLogger(__name__)


def semantic_search(
    query: str,
    db: Session,
    limit: int = 20,
    similarity_threshold: float = 0.25,
    # Pre-filter parameters (hard constraints applied BEFORE vector search)
    required_diets: Optional[List[str]] = None,
    excluded_allergens: Optional[List[str]] = None,
    dining_hall: Optional[str] = None,
    dining_halls: Optional[List[str]] = None,
    meal: Optional[str] = None,
    meals: Optional[List[str]] = None,
    current_date: Optional[date] = None,
    query_embedding: Optional[List[float]] = None,
) -> List[DiningHallMenu]:
    """
    Perform semantic similarity search using pgvector with pre-filtering.

    Pre-filtering Strategy:
    Instead of "search then sort", we use "filter then search":
    1. Apply hard constraints (diets, allergens, hall, meal) as SQL WHERE clauses
    2. THEN perform vector similarity search on the filtered subset
    This guarantees compliance with dietary restrictions.
    
    Note: Nutritional goals (protein, calories) are NOT pre-filtered here.
    They are applied as soft score boosts in hybrid_retrieve.

    Args:
        query: Natural language query to search for.
        db: SQLAlchemy database session.
        limit: Maximum number of results to return.
        similarity_threshold: Minimum cosine similarity (0-1) to include results.
        required_diets: List of diet types that items MUST have (e.g., ["Vegan"]).
        excluded_allergens: List of allergens that items must NOT have.
        dining_hall: If provided, only search items from this dining hall.
        meal: If provided, only search items available for this meal.
        current_date: Date to filter by. If None, uses today's date.

    Returns:
        List of DiningHallMenu items ordered by semantic similarity.
    """
    if not PGVECTOR_AVAILABLE:
        # Fallback: return empty if pgvector not available
        return []

    # Reuse pre-computed query embedding when supplied (parallelized in hybrid_retrieve)
    if query_embedding is None:
        query_embedding = get_embedding(query)
    
    # Format embedding as PostgreSQL array literal
    embedding_literal = "[" + ",".join(map(str, query_embedding)) + "]"

    from app.core.retrieval import resolve_menu_date

    filter_date = resolve_menu_date(db, current_date)
    where_conditions = ["embedding IS NOT NULL", "last_updated = :filter_date"]
    params = {
        "query_embedding": embedding_literal,
        "filter_date": filter_date,
        "threshold": similarity_threshold,
        "limit": limit,
    }
    
    # Pre-filter: Required diet types (hard constraint, with alias support e.g. Vegan -> Plant Based)
    if required_diets:
        from app.core.retrieval import DIET_SEARCH_ALIASES

        for i, diet in enumerate(required_diets):
            aliases = DIET_SEARCH_ALIASES.get(diet.strip().lower(), [diet.strip()])
            alias_clauses = []
            for j, alias in enumerate(aliases):
                param_name = f"diet_{i}_{j}"
                alias_clauses.append(
                    f"LOWER(array_to_string(diet_types, ',')) LIKE LOWER(:{param_name})"
                )
                params[param_name] = f"%{alias}%"
            where_conditions.append("(" + " OR ".join(alias_clauses) + ")")
    
    # Pre-filter: Excluded allergens (hard constraint)
    # Items must NOT contain ANY of the specified allergens
    if excluded_allergens:
        for i, allergen in enumerate(excluded_allergens):
            param_name = f"allergen_{i}"
            # Exclude items that contain this allergen
            where_conditions.append(
                f"(allergens IS NULL OR NOT LOWER(array_to_string(allergens, ',')) LIKE LOWER(:{param_name}))"
            )
            params[param_name] = f"%{allergen}%"
    
    # Pre-filter: Dining hall(s) (hard constraint)
    effective_halls = [h for h in (dining_halls or []) if h]
    if not effective_halls and dining_hall:
        effective_halls = [dining_hall]
    if effective_halls:
        hall_clauses = []
        for idx, h in enumerate(effective_halls):
            pname = f"dining_hall_{idx}"
            hall_clauses.append(f"LOWER(dining_hall) = LOWER(:{pname})")
            params[pname] = h
        where_conditions.append("(" + " OR ".join(hall_clauses) + ")")

    # Pre-filter: Meal availability (hard constraint)
    effective_meals = [m for m in (meals or []) if m]
    if not effective_meals and meal:
        effective_meals = [meal]
    if effective_meals:
        meal_clauses = []
        for idx, m in enumerate(effective_meals):
            pname = f"meal_{idx}"
            meal_clauses.append(f"LOWER(array_to_string(availability_today, ',')) LIKE LOWER(:{pname})")
            params[pname] = f"%{m}%"
        where_conditions.append("(" + " OR ".join(meal_clauses) + ")")
    
    # Combine all WHERE conditions
    where_clause = " AND ".join(where_conditions)

    # Use raw SQL for pgvector cosine distance search with pre-filtering
    sql = text(f"""
        SELECT id, 1 - (embedding <=> CAST(:query_embedding AS vector)) AS similarity
        FROM dining_hall_menu
        WHERE {where_clause}
          AND 1 - (embedding <=> CAST(:query_embedding AS vector)) >= :threshold
        ORDER BY embedding <=> CAST(:query_embedding AS vector)
        LIMIT :limit
    """)

    try:
        result = db.execute(sql, params)
        rows = result.fetchall()

        if not rows:
            return []

        # Fetch full ORM objects maintaining order
        ids = [row.id for row in rows]
        items_dict = {
            item.id: item
            for item in db.query(DiningHallMenu).filter(DiningHallMenu.id.in_(ids)).all()
        }
        # Preserve similarity ordering
        return [items_dict[id_] for id_ in ids if id_ in items_dict]

    except Exception as e:
        logger.error(f"Semantic search failed: {e}", exc_info=True)
        db.rollback()  # Reset transaction state to prevent cascade failures
        return []


def hybrid_retrieve(
    query: str,
    db: Session,
    user_profile: Optional[Dict] = None,
    limit: int = 10,
    use_semantic: bool = True,
    use_text_to_sql: bool = True,
    manual_filters: Optional[Dict] = None,
    current_date: Optional[date] = None,
    parsed_intent=None,
) -> List[DiningHallMenu]:
    """
    Hybrid retrieval combining semantic search, text-to-SQL, and structured filters.

    Strategy (Filter-Then-Search):
    1. Parse query to extract hard constraints (diets, allergies from query text)
    2. Apply hard constraints as pre-filters to semantic search
    3. Try text-to-SQL for structured queries (explicit filters like hall, meal)
    4. Apply user profile constraints (allergies only as hard exclusions)
    5. Combine and deduplicate results

    Key distinction:
    - Query-extracted diets/allergies = HARD constraints (pre-filter)
    - User profile diets = SOFT preferences (score boost, not exclusion)
    - User profile allergies = HARD exclusions (safety)
    - Manual filters (from UI) = OVERRIDE any AI-parsed hall/meal filters

    Args:
        query: Natural language query from user.
        db: SQLAlchemy database session.
        user_profile: Optional dict with user's dietary preferences.
        limit: Maximum number of results to return.
        use_semantic: Whether to use semantic search.
        use_text_to_sql: Whether to use GPT-generated SQL.
        manual_filters: Optional dict with UI-selected filters that override AI parsing.
            Keys: 'dining_halls' (List[str]), 'meals' (List[str]).
        current_date: Date to filter by. If None, uses today's date.

    Returns:
        List of DiningHallMenu items best matching the query.
    """
    from app.core.text_to_sql import execute_generated_sql, generate_sql
    from app.core.query_parser import ai_parse_query
    from app.core.retrieval import _intent_filters_to_dict, resolve_menu_date

    results_map: Dict[int, DiningHallMenu] = {}
    scores: Dict[int, float] = {}

    # 1. Reuse already-parsed intent when supplied (avoids duplicate OpenAI call)
    intent = parsed_intent or ai_parse_query(query, user_profile=user_profile)
    parsed_filters = _intent_filters_to_dict(intent)
    resolved_date = resolve_menu_date(db, current_date)
    
    # Extract hard constraints from the query AND user profile
    query_diets = parsed_filters.get("diets") or []
    query_allergies = parsed_filters.get("allergies") or []
    query_halls = list(parsed_filters.get("dining_halls") or [])
    if not query_halls and parsed_filters.get("dining_hall"):
        query_halls = [parsed_filters["dining_hall"]]
    query_meals = list(parsed_filters.get("meals") or [])
    if not query_meals and parsed_filters.get("meal"):
        query_meals = [parsed_filters["meal"]]

    # MANUAL / RESOLVED FILTERS OVERRIDE: UI selections or right-now defaults take priority
    if manual_filters:
        if manual_filters.get("dining_halls"):
            query_halls = list(manual_filters["dining_halls"])
        elif manual_filters.get("dining_hall"):
            query_halls = [manual_filters["dining_hall"]]
        if manual_filters.get("meals"):
            query_meals = list(manual_filters["meals"])
        elif manual_filters.get("meal"):
            query_meals = [manual_filters["meal"]]

    sort_by = (manual_filters or {}).get("sort_by") or parsed_filters.get("sort_by")
    goal_min_protein = parsed_filters.get("min_protein")
    goal_max_calories = parsed_filters.get("max_calories")
    all_excluded_allergens = list(set(query_allergies))

    # Build enriched query for SQL generator so it respects active halls/meals
    sql_query_input = query
    sql_hints = []
    if query_halls:
        sql_hints.append(f"ONLY dining halls: {', '.join(query_halls)}")
    if query_meals:
        sql_hints.append(f"ONLY meals: {', '.join(query_meals)}")
    if sort_by == "calories_desc":
        sql_hints.append("Prefer indulgent / higher-calorie dishes (ORDER BY calories DESC)")
    if sql_hints:
        sql_query_input = f"{query}\nConstraints: {'; '.join(sql_hints)}"

    # 2. Run external OpenAI calls (SQL generation + query embedding) in parallel,
    #    keeping SQLAlchemy DB queries strictly on the main thread.
    generated_sql: Optional[str] = None
    precomputed_embedding: Optional[List[float]] = None

    should_sql = use_text_to_sql
    should_embed = use_semantic and PGVECTOR_AVAILABLE

    if should_sql and should_embed:
        with ThreadPoolExecutor(max_workers=2) as pool:
            sql_future = pool.submit(generate_sql, sql_query_input, user_profile, resolved_date)
            emb_future = pool.submit(get_embedding, query)
            try:
                generated_sql = sql_future.result()
            except Exception as e:
                logger.warning("Parallel SQL generation failed: %s", e)
            try:
                precomputed_embedding = emb_future.result()
            except Exception as e:
                logger.warning("Parallel embedding generation failed: %s", e)
    elif should_sql:
        try:
            generated_sql = generate_sql(sql_query_input, user_profile=user_profile, filter_date=resolved_date)
        except Exception as e:
            logger.warning("SQL generation failed: %s", e)
    elif should_embed:
        try:
            precomputed_embedding = get_embedding(query)
        except Exception as e:
            logger.warning("Embedding generation failed: %s", e)

    if generated_sql:
        sql_items, error = execute_generated_sql(generated_sql, db)
        if not error and sql_items:
            for i, item in enumerate(sql_items[: limit * 2]):
                if not _passes_hard_constraints(
                    item, query_diets, all_excluded_allergens, query_halls, query_meals
                ):
                    continue
                results_map[item.id] = item
                scores[item.id] = 1.0 - (i * 0.02)

    # 3. Semantic search WITH pre-filtering (reusing precomputed embedding)
    if should_embed and precomputed_embedding is not None:
        semantic_items = semantic_search(
            query=query,
            db=db,
            limit=limit * 2,
            similarity_threshold=0.22,
            required_diets=query_diets if query_diets else None,
            excluded_allergens=all_excluded_allergens if all_excluded_allergens else None,
            dining_halls=query_halls if query_halls else None,
            meals=query_meals if query_meals else None,
            current_date=resolved_date,
            query_embedding=precomputed_embedding,
        )
        for i, item in enumerate(semantic_items):
            if item.id not in results_map:
                results_map[item.id] = item
                scores[item.id] = 0.85 - (i * 0.02)
            else:
                scores[item.id] += 0.3

    # 4. Apply goal/craving-based SOFT score boosts
    if results_map:
        for item_id, item in results_map.items():
            if sort_by == "calories_desc" and item.calories is not None:
                # Boost richer/more indulgent items for "big back" / treat cravings
                scores[item_id] += min(item.calories / 600.0, 0.5)
                continue

            if goal_min_protein is not None and item.protein_g is not None:
                if item.protein_g >= goal_min_protein:
                    scores[item_id] += 0.25
                elif item.protein_g >= goal_min_protein * 0.75:
                    scores[item_id] += 0.1

            if goal_max_calories is not None and item.calories is not None:
                if item.calories <= goal_max_calories:
                    scores[item_id] += 0.25
                elif item.calories <= goal_max_calories * 1.25:
                    scores[item_id] += 0.1

    # 5. Sort by score and return top results
    sorted_ids = sorted(results_map.keys(), key=lambda x: scores.get(x, 0), reverse=True)
    final_results = [results_map[id_] for id_ in sorted_ids[:limit]]

    # 6. Apply hall/meal filters as final hard constraints
    if query_halls or query_meals:
        filtered = [
            item
            for item in final_results
            if _passes_hard_constraints(item, query_diets, all_excluded_allergens, query_halls, query_meals)
        ]
        final_results = filtered

    return final_results


def _passes_hard_constraints(
    item: DiningHallMenu,
    required_diets: List[str],
    excluded_allergens: List[str],
    allowed_halls: Optional[List[str]] = None,
    allowed_meals: Optional[List[str]] = None,
) -> bool:
    """Check if an item passes all hard constraints (diets, allergies, halls, meals)."""
    if allowed_halls:
        allowed_halls_lower = {h.lower() for h in allowed_halls}
        if not item.dining_hall or item.dining_hall.lower() not in allowed_halls_lower:
            return False

    if allowed_meals:
        if not item.availability_today:
            return False
        item_meals = [m.lower() for m in item.availability_today]
        if not any(
            any(req.lower() in im for im in item_meals)
            for req in allowed_meals
        ):
            return False

    if required_diets:
        from app.core.retrieval import DIET_SEARCH_ALIASES

        if not item.diet_types:
            return False
        item_diets = set(d.lower() for d in item.diet_types)
        for required in required_diets:
            aliases = DIET_SEARCH_ALIASES.get(required.strip().lower(), [required.strip().lower()])
            if not any(alias.lower() in item_diets for alias in aliases):
                return False

    if excluded_allergens and item.allergens:
        item_allergens = set(a.lower() for a in item.allergens)
        excluded_set = set(a.lower() for a in excluded_allergens)
        if item_allergens & excluded_set:
            return False

    return True