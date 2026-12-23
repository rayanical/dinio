"""
Self-contained API regression tests using an isolated SQLite database
and FastAPI TestClient. No external database or OpenAI calls required.
"""

from datetime import date, timedelta
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.core import database as db_module
from app.core.config import umass_today
from app.main import app
from app.models import DiningHallMenu


@pytest.fixture()
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_dinio.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
    monkeypatch.delenv("INTERNAL_API_SECRET", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)

    db_module.reset_engine()
    db_module.ensure_schema()

    today = umass_today()
    yesterday = today - timedelta(days=1)

    session = db_module.SessionLocal()
    try:
        items = [
            DiningHallMenu(
                item="Grilled Chicken Breast",
                dining_hall="Worcester",
                last_updated=today,
                calories=280.0,
                protein_g=42.0,
                carbs_g=0.0,
                fat_g=6.0,
                allergens=None,
                diet_types=["Halal", "Gluten-Free"],
                availability_today=["lunch", "dinner"],
                ingredients=["chicken", "olive oil"],
            ),
            DiningHallMenu(
                item="Tofu Scramble",
                dining_hall="Worcester",
                last_updated=today,
                calories=240.0,
                protein_g=22.0,
                carbs_g=10.0,
                fat_g=12.0,
                allergens=["Soy"],
                diet_types=["Plant Based", "Vegetarian"],
                availability_today=["breakfast", "lunch"],
                ingredients=["tofu", "turmeric", "spinach"],
            ),
            DiningHallMenu(
                item="Peanut Pad Thai",
                dining_hall="Berkshire",
                last_updated=today,
                calories=520.0,
                protein_g=18.0,
                carbs_g=68.0,
                fat_g=20.0,
                allergens=["Peanuts", "Soy"],
                diet_types=["Vegetarian"],
                availability_today=["dinner"],
                ingredients=["rice noodles", "peanuts", "tofu"],
            ),
            DiningHallMenu(
                item="Black Bean Bowl",
                dining_hall="Franklin",
                last_updated=today,
                calories=410.0,
                protein_g=20.0,
                carbs_g=60.0,
                fat_g=9.0,
                allergens=None,
                diet_types=["Plant Based", "Gluten-Free"],
                availability_today=["lunch", "dinner"],
                ingredients=["black beans", "brown rice", "salsa"],
            ),
            DiningHallMenu(
                item="Stale Yesterday Soup",
                dining_hall="Hampshire",
                last_updated=yesterday,
                calories=190.0,
                protein_g=8.0,
                carbs_g=24.0,
                fat_g=6.0,
                allergens=None,
                diet_types=["Vegetarian"],
                availability_today=["lunch"],
                ingredients=["tomato", "basil"],
            ),
        ]
        session.add_all(items)
        session.commit()
    finally:
        session.close()

    with TestClient(app) as test_client:
        yield test_client

    db_module.reset_engine()


def test_health_and_root(client):
    assert client.get("/").status_code == 200
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


def test_profile_goals_and_food_log_lifecycle(client):
    uid = "user-test-1"

    # Missing user returns 404 (not 500) on both profile and daily summary.
    assert client.get(f"/api/users/profile/{uid}").status_code == 404
    assert client.get(f"/api/users/{uid}/daily-summary").status_code == 404

    # Create profile
    profile_payload = {
        "user_id": uid,
        "email": "student@umass.edu",
        "diets": ["Vegan"],
        "allergies": ["Peanuts"],
        "goal": "Gain Muscle / Weight",
        "dislikes": "Olives",
        "liked_cuisines": ["East Asian"],
    }
    res = client.post("/api/users/profile", json=profile_payload)
    assert res.status_code == 200

    # Update custom calorie/protein goals
    patch_res = client.patch(f"/api/users/{uid}/goals", json={"calories": 2900, "protein": 180})
    assert patch_res.status_code == 200
    assert patch_res.json() == {"status": "success", "calories": 2900, "protein": 180}

    # Updating profile preserves custom calorie/protein targets
    profile_payload["dislikes"] = "Mushrooms"
    assert client.post("/api/users/profile", json=profile_payload).status_code == 200

    today_str = umass_today().isoformat()
    summary = client.get(f"/api/users/{uid}/daily-summary", params={"date": today_str}).json()
    assert summary["calories"]["target"] == 2900
    assert summary["protein"]["target"] == 180

    # Log food with 4 macros and delete
    log_res = client.post(
        f"/api/users/{uid}/log-food",
        json={
            "item_name": "Tofu Scramble",
            "meal_type": "Breakfast",
            "calories": 240,
            "protein": 22,
            "carbs": 10,
            "fat": 12,
            "date": today_str,
        },
    )
    assert log_res.status_code == 200
    log_id = log_res.json()["id"]

    summary_after = client.get(f"/api/users/{uid}/daily-summary", params={"date": today_str}).json()
    assert summary_after["calories"]["total"] == 240
    assert summary_after["protein"]["total"] == 22
    assert summary_after["carbs"]["total"] == 10
    assert summary_after["fat"]["total"] == 12
    assert len(summary_after["history"]) == 1

    del_res = client.delete(f"/api/users/{uid}/log-food/{log_id}")
    assert del_res.status_code == 200

    summary_empty = client.get(f"/api/users/{uid}/daily-summary", params={"date": today_str}).json()
    assert summary_empty["calories"]["total"] == 0


def test_patch_goals_creates_goal_when_profile_had_empty_goal(client):
    uid = "user-no-goal"
    res = client.post(
        "/api/users/profile",
        json={
            "user_id": uid,
            "email": "nogoal@umass.edu",
            "diets": [],
            "allergies": [],
            "goal": "",
            "dislikes": "",
            "liked_cuisines": [],
        },
    )
    assert res.status_code == 200

    # Previously crashed with IntegrityError because Goal.goal was NOT NULL.
    patch_res = client.patch(f"/api/users/{uid}/goals", json={"calories": 2100, "protein": 130})
    assert patch_res.status_code == 200
    assert patch_res.json()["calories"] == 2100


def test_food_search_allergen_null_safety_and_vegan_alias(client):
    # Vegan maps to Plant Based and should include allergen-free items (allergens=NULL).
    res = client.get(
        "/api/food/search",
        params={"diets": ["Vegan"], "allergies": ["Peanuts"]},
    )
    assert res.status_code == 200
    names = {item["item"] for item in res.json()}
    assert "Black Bean Bowl" in names
    assert "Tofu Scramble" in names
    assert "Peanut Pad Thai" not in names
    assert "Stale Yesterday Soup" not in names


def test_food_search_falls_back_to_latest_date_when_today_empty(client):
    # Querying a future date with no scraped menu falls back to the latest available date.
    session = db_module.SessionLocal()
    try:
        future = umass_today() + timedelta(days=5)
        from app.core.retrieval import resolve_menu_date

        resolved = resolve_menu_date(session, future)
        assert resolved == umass_today()
    finally:
        session.close()


def test_meal_builder_respects_allergies_without_llm(client):
    uid = "user-meal-builder"
    client.post(
        "/api/users/profile",
        json={
            "user_id": uid,
            "email": "builder@umass.edu",
            "diets": [],
            "allergies": ["Peanuts"],
            "goal": "Gain Muscle / Weight",
            "dislikes": "",
            "liked_cuisines": [],
        },
    )

    res = client.post(
        "/api/meal-builder/suggest",
        json={"user_id": uid, "date": umass_today().isoformat(), "max_items": 3},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "success"
    assert len(body["meals"]) == 4

    all_suggested_items = {
        item["item"]
        for plan in body["meals"]
        for item in plan["items"]
    }
    assert "Grilled Chicken Breast" in all_suggested_items
    assert "Peanut Pad Thai" not in all_suggested_items


def test_chat_streaming_works_with_and_without_trailing_slash(client):
    def fake_generate(query, food_items, user_profile=None, history_text=None, daily_status=None):
        yield "Try "
        yield "Grilled Chicken Breast "
        yield "at Worcester."

    with patch("app.core.rag.generate_answer", side_effect=fake_generate):
        for path in ("/api/chat", "/api/chat/"):
            resp = client.post(
                path,
                json={"query": "high protein at Worcester", "filters": {"dining_halls": ["Worcester"]}},
            )
            assert resp.status_code == 200
            assert resp.text == "Try Grilled Chicken Breast at Worcester."

        # NDJSON event stream mode emits dynamic status, matched items, and deltas.
        import json

        ev_resp = client.post(
            "/api/chat",
            json={
                "query": "high protein at Worcester",
                "filters": {"dining_halls": ["Worcester"]},
                "stream_events": True,
            },
        )
        assert ev_resp.status_code == 200
        events = [json.loads(line) for line in ev_resp.text.strip().splitlines() if line.strip()]
        types = [e["type"] for e in events]
        assert "status" in types
        assert "items" in types
        assert "followups" in types
        assert "".join(e["text"] for e in events if e["type"] == "delta") == "Try Grilled Chicken Breast at Worcester."
        followup_ev = next(e for e in events if e["type"] == "followups")
        assert len(followup_ev["suggestions"]) >= 2


def test_chat_natural_language_meal_log_proposal(client):
    import json

    resp = client.post(
        "/api/chat",
        json={
            "query": "I just ate 2 servings of Grilled Chicken Breast at Worcester",
            "stream_events": True,
        },
    )
    assert resp.status_code == 200
    events = [json.loads(line) for line in resp.text.strip().splitlines() if line.strip()]
    proposal_ev = next((e for e in events if e["type"] == "log_proposal"), None)
    assert proposal_ev is not None
    items = proposal_ev["proposal"]["items"]
    assert len(items) == 1
    assert items[0]["item"] == "Grilled Chicken Breast"
    assert items[0]["dining_hall"] == "Worcester"
    assert items[0]["servings"] == 2.0
    assert items[0]["calories"] == 560.0
    assert items[0]["protein_g"] == 84.0
    assert any(e["type"] == "followups" for e in events)


def test_chat_multi_step_log_and_question_in_one_turn(client):
    import json
    from datetime import datetime
    from app.core.config import UMASS_TIMEZONE

    captured = {}

    def fake_generate(
        query,
        food_items,
        user_profile=None,
        history_text=None,
        daily_status=None,
        logged_summary=None,
    ):
        captured["query"] = query
        captured["items"] = [i.item for i in food_items]
        captured["logged_summary"] = logged_summary
        yield "Logged your chicken — for breakfast right now, try Tofu Scramble at Worcester!"

    morning_9am = datetime(2026, 12, 23, 9, 0, tzinfo=UMASS_TIMEZONE)
    with patch("app.core.dining_schedule.current_umass_datetime", return_value=morning_9am), patch(
        "app.core.rag.generate_answer", side_effect=fake_generate
    ):
        resp = client.post(
            "/api/chat",
            json={
                "query": "I just ate Grilled Chicken Breast at Worcester. Oh and what's best place to eat rn i want big back food?",
                "stream_events": True,
            },
        )
    assert resp.status_code == 200
    events = [json.loads(line) for line in resp.text.strip().splitlines() if line.strip()]
    types = [e["type"] for e in events]
    assert "log_proposal" in types
    assert "items" in types
    assert "delta" in types
    assert "followups" in types
    assert captured["logged_summary"] is not None
    assert "Grilled Chicken Breast" in captured["logged_summary"]
    # At 9 AM ET, Berkshire is closed and only breakfast items at open halls should be returned.
    assert "Tofu Scramble" in captured["items"]
    assert "Peanut Pad Thai" not in captured["items"]


def test_right_now_breakfast_and_big_back_retrieval(client):
    from datetime import datetime
    from app.core.config import UMASS_TIMEZONE
    from app.core.retrieval import retrieve_food_items

    morning_9am = datetime(2026, 12, 23, 9, 0, tzinfo=UMASS_TIMEZONE)
    session = db_module.SessionLocal()
    try:
        with patch("app.core.dining_schedule.current_umass_datetime", return_value=morning_9am):
            items = retrieve_food_items(
                query="what's best place to eat rn i want big back food",
                db=session,
                user_profile={"diets": [], "allergies": [], "goal": "Lose Weight"},
                limit=10,
            )
        names = [i.item for i in items]
        assert "Tofu Scramble" in names
        # Berkshire dinner dish must not be recommended at 9 AM ET.
        assert "Peanut Pad Thai" not in names
    finally:
        session.close()


def test_best_hall_ranking_and_personalization(client):
    # Anonymous call returns all 4 halls ranked with a winner.
    resp = client.get("/api/food/best-hall", params={"meal": "dinner"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["personalized"] is False
    assert body["winner"] in {"Worcester", "Berkshire", "Franklin", "Hampshire"}
    assert len(body["rankings"]) == 4

    # Personalized call with Peanut allergy excludes Peanut Pad Thai at Berkshire.
    uid = "user-best-hall"
    client.post(
        "/api/users/profile",
        json={
            "user_id": uid,
            "email": "besthall@umass.edu",
            "diets": [],
            "allergies": ["Peanuts"],
            "goal": "Gain Muscle / Weight",
            "dislikes": "",
            "liked_cuisines": [],
        },
    )
    pers = client.get(
        "/api/food/best-hall",
        params={"meal": "dinner"},
        headers={"X-Authenticated-User-Id": uid},
    )
    assert pers.status_code == 200
    pbody = pers.json()
    assert pbody["personalized"] is True
    berkshire = next(r for r in pbody["rankings"] if r["dining_hall"] == "Berkshire")
    assert berkshire["matching_dishes"] == 0
    assert pbody["winner"] == "Worcester"


def test_semantic_search_and_similar_dishes(client):
    # Semantic search falls back to SQL keyword matching on SQLite.
    sem = client.get("/api/food/semantic", params={"q": "Chicken"})
    assert sem.status_code == 200
    sem_items = sem.json()
    assert len(sem_items) >= 1
    assert sem_items[0]["item"] == "Grilled Chicken Breast"
    source_id = sem_items[0]["id"]

    # Similar endpoint returns other dishes excluding the source item.
    sim = client.get(f"/api/food/{source_id}/similar", params={"limit": 3})
    assert sim.status_code == 200
    sim_items = sim.json()
    assert len(sim_items) >= 1
    assert all(item["id"] != source_id for item in sim_items)

    # Missing ID returns 404.
    assert client.get("/api/food/999999/similar").status_code == 404


def test_weekly_trend_and_streak(client):
    uid = "user-weekly"
    client.post(
        "/api/users/profile",
        json={
            "user_id": uid,
            "email": "weekly@umass.edu",
            "diets": [],
            "allergies": [],
            "goal": "Maintain Weight",
            "dislikes": "",
            "liked_cuisines": [],
        },
    )
    today = umass_today()
    yesterday = today - timedelta(days=1)

    for d, cal, pro in [(today, 500, 40), (today, 300, 25), (yesterday, 700, 50)]:
        r = client.post(
            f"/api/users/{uid}/log-food",
            json={
                "item_name": "Test Dish",
                "meal_type": "Lunch",
                "calories": cal,
                "protein": pro,
                "date": d.isoformat(),
            },
        )
        assert r.status_code == 200

    res = client.get(f"/api/users/{uid}/weekly-trend", params={"days": 7})
    assert res.status_code == 200
    body = res.json()
    assert len(body["days"]) == 7
    assert body["streak_days"] == 2
    today_row = next(row for row in body["days"] if row["date"] == today.isoformat())
    assert today_row["calories"] == 800.0
    assert today_row["protein"] == 65.0
    assert today_row["item_count"] == 2


def test_food_stats_endpoint(client):
    resp = client.get("/api/food/stats")
    assert resp.status_code == 200
    body = resp.json()
    assert body["total_items"] == 4
    assert body["halls"]["Worcester"] == 2
    assert len(body["sample_items"]) > 0


def test_internal_secret_enforces_user_authorization(client, monkeypatch):
    monkeypatch.setenv("INTERNAL_API_SECRET", "super-secret-token")

    # Missing secret -> 401
    res_unauth = client.get("/api/users/profile/user-1")
    assert res_unauth.status_code == 401

    # Wrong user -> 403
    res_wrong_user = client.get(
        "/api/users/profile/user-1",
        headers={
            "X-Internal-Secret": "super-secret-token",
            "X-Authenticated-User-Id": "user-2",
        },
    )
    assert res_wrong_user.status_code == 403

    # Correct secret & matching user -> passes auth (404 because user doesn't exist yet)
    res_ok = client.get(
        "/api/users/profile/user-1",
        headers={
            "X-Internal-Secret": "super-secret-token",
            "X-Authenticated-User-Id": "user-1",
        },
    )
    assert res_ok.status_code == 404
