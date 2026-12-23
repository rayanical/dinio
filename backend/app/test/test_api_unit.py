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
        assert "".join(e["text"] for e in events if e["type"] == "delta") == "Try Grilled Chicken Breast at Worcester."


def test_followup_stream_filter_strips_marker_across_chunks():
    from app.core.agent import _FollowupStreamFilter

    filt = _FollowupStreamFilter()
    chunks = [
        "Try **Waffles** at Worcester.\n\n",
        "- Good breakfast pick\nFOLL",
        "OWUPS: [\"Check Franklin\", \"Show high protein\"]",
    ]
    visible = "".join(filt.feed(c) for c in chunks)
    tail, suggestions = filt.finish()
    full_text = visible + tail
    assert "FOLLOWUPS" not in full_text
    assert full_text == "Try **Waffles** at Worcester.\n\n- Good breakfast pick"
    assert suggestions == ["Check Franklin", "Show high protein"]


def test_agent_multi_round_parallel_and_chained_tool_calls(client, monkeypatch):
    """Prove 3-round parallel + chained tool calling: propose_meal_log + search_menu -> find_similar_dishes + rank_best_hall -> stream + followups."""
    import json
    from datetime import datetime
    from types import SimpleNamespace
    from app.core.config import UMASS_TIMEZONE

    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-fake")
    morning_9am = datetime(2026, 12, 23, 9, 0, tzinfo=UMASS_TIMEZONE)

    def make_tool_chunk(idx, tc_id, name, args_str):
        return SimpleNamespace(
            choices=[
                SimpleNamespace(
                    delta=SimpleNamespace(
                        content=None,
                        tool_calls=[
                            SimpleNamespace(
                                index=idx,
                                id=tc_id,
                                function=SimpleNamespace(name=name, arguments=args_str),
                            )
                        ],
                    )
                )
            ]
        )

    def make_text_chunk(text_val):
        return SimpleNamespace(
            choices=[
                SimpleNamespace(
                    delta=SimpleNamespace(content=text_val, tool_calls=None)
                )
            ]
        )

    recorded_rounds = []

    class FakeCompletions:
        def create(self, **kwargs):
            round_num = len(recorded_rounds)
            recorded_rounds.append(kwargs["messages"])

            if round_num == 0:
                # Round 1: parallel propose_meal_log + time-aware open-hall breakfast search
                return iter([
                    make_tool_chunk(
                        0,
                        "call_log",
                        "propose_meal_log",
                        json.dumps({"items": [{"dish_query": "Grilled Chicken Breast", "servings": 2, "dining_hall": "Worcester"}]}),
                    ),
                    make_tool_chunk(
                        1,
                        "call_search",
                        "search_menu",
                        json.dumps({"meals": ["breakfast"], "open_now_only": True}),
                    ),
                ])

            if round_num == 1:
                # Inspect Round 1 tool results to chain dish_id into Round 2!
                tool_msgs = [m for m in kwargs["messages"] if m["role"] == "tool"]
                search_res = json.loads(tool_msgs[1]["content"])
                first_id = search_res["items"][0]["id"]
                assert all(i["dining_hall"] != "Berkshire" for i in search_res["items"])
                return iter([
                    make_tool_chunk(0, "call_sim", "find_similar_dishes", json.dumps({"dish_id": first_id, "limit": 2})),
                    make_tool_chunk(1, "call_rank", "rank_best_hall", json.dumps({"meal": "Breakfast"})),
                ])

            # Round 3: final streamed answer with model-generated followups
            return iter([
                make_text_chunk("Tap Confirm & Log for 2x Grilled Chicken Breast. "),
                make_text_chunk("For breakfast rn, Worcester has Tofu Scramble.\n"),
                make_text_chunk('FOLLOWUPS: ["Compare lunch options", "Check my daily log"]'),
            ])

    fake_client = SimpleNamespace(chat=SimpleNamespace(completions=FakeCompletions()))

    with patch("app.core.dining_schedule.current_umass_datetime", return_value=morning_9am), patch(
        "app.core.agent.get_openai_client", return_value=fake_client
    ):
        resp = client.post(
            "/api/chat",
            json={
                "query": "I just ate 2x grilled chicken at Worcester, where should I eat rn and what's similar?",
                "stream_events": True,
            },
        )

    assert resp.status_code == 200
    assert len(recorded_rounds) == 3

    events = [json.loads(line) for line in resp.text.strip().splitlines() if line.strip()]
    types = [e["type"] for e in events]
    assert "log_proposal" in types
    assert "items" in types
    assert "delta" in types
    assert "followups" in types

    proposal = next(e["proposal"] for e in events if e["type"] == "log_proposal")
    assert proposal["items"][0]["item"] == "Grilled Chicken Breast"
    assert proposal["items"][0]["servings"] == 2.0
    assert proposal["items"][0]["calories"] == 560.0

    full_reply = "".join(e["text"] for e in events if e["type"] == "delta")
    assert "FOLLOWUPS" not in full_reply
    assert "Tofu Scramble" in full_reply

    followups = next(e["suggestions"] for e in events if e["type"] == "followups")
    assert followups == ["Compare lunch options", "Check my daily log"]


def test_agent_search_menu_relaxes_strict_min_protein_instead_of_blocking(client):
    from app.core.agent import _execute_search_menu

    session = db_module.SessionLocal()
    try:
        items, payload = _execute_search_menu(
            args={
                "dining_halls": ["Worcester"],
                "meals": ["dinner"],
                "min_protein": 60,
                "sort_by": "protein_desc",
            },
            db=session,
            user_profile=None,
            manual_filters=None,
            current_date=None,
        )
        assert len(items) == 1
        assert items[0].item == "Grilled Chicken Breast"
        assert "note" in payload
    finally:
        session.close()


def test_protein_density_scoring_and_override_and_exclusions(client):
    from app.core.agent import _execute_search_menu
    from app.core.nutrition import is_high_protein_dish, protein_density_score, protein_per_100kcal

    # 20g / 100kcal must dramatically outrank 25g / 1000kcal and 1g / 4kcal garnish.
    assert protein_per_100kcal(20, 100) == 20.0
    assert protein_per_100kcal(25, 1000) == 2.5
    assert protein_per_100kcal(1, 4) == 0.0
    assert protein_density_score(20, 100) > protein_density_score(25, 1000) * 5
    assert protein_density_score(1, 4) == 0.0
    assert is_high_protein_dish(13.3, 82.0) is True
    assert is_high_protein_dish(18.0, 520.0) is True  # >= 18g absolute
    assert is_high_protein_dish(12.0, 600.0) is False

    session = db_module.SessionLocal()
    try:
        # Explicit dinner tool arg MUST override a pinned Breakfast UI filter!
        items, _ = _execute_search_menu(
            args={
                "dining_halls": ["Worcester"],
                "meals": ["dinner"],
                "sort_by": "protein_density",
            },
            db=session,
            user_profile=None,
            manual_filters={"meals": ["Breakfast"]},
            current_date=None,
        )
        assert len(items) == 1
        assert items[0].item == "Grilled Chicken Breast"

        # exclude_keywords filters out foods the user already had earlier today.
        no_chicken, _ = _execute_search_menu(
            args={
                "meals": ["lunch"],
                "exclude_keywords": ["chicken"],
                "sort_by": "protein_density",
            },
            db=session,
            user_profile=None,
            manual_filters=None,
            current_date=None,
        )
        names = [i.item for i in no_chicken]
        assert "Grilled Chicken Breast" not in names
        assert "Tofu Scramble" in names
    finally:
        session.close()


def test_patch_user_preferences_and_profile_proposal_tool(client):
    from app.core.agent import _execute_propose_profile_update

    uid = "user-prefs-1"
    client.post(
        "/api/users/profile",
        json={
            "user_id": uid,
            "email": "prefs@umass.edu",
            "diets": [],
            "allergies": ["Peanuts"],
            "goal": "Maintain Weight",
            "dislikes": "Olives",
            "liked_cuisines": ["Mediterranean"],
        },
    )

    # Tool proposes adding Tofu to dislikes and skips already-saved Olives.
    prop, result = _execute_propose_profile_update(
        {
            "add_dislikes": ["Tofu", "Olives"],
            "protein_target": 170,
            "summary": "Add Tofu to dislikes and set protein goal to 170g",
        },
        user_profile={"diets": [], "allergies": ["Peanuts"], "dislikes": "Olives", "liked_cuisines": ["Mediterranean"]},
    )
    assert prop is not None
    assert prop["changes"]["add_dislikes"] == ["Tofu"]
    assert prop["changes"]["protein_target"] == 170
    assert result["status"] == "confirmation_card_shown"

    # Confirming via PATCH /preferences merges cleanly without wiping existing data.
    res = client.patch(f"/api/users/{uid}/preferences", json=prop["changes"])
    assert res.status_code == 200
    body = res.json()
    assert body["dislikes"] == "Olives, Tofu"
    assert body["allergies"] == ["Peanuts"]
    assert body["liked_cuisines"] == ["Mediterranean"]
    assert body["protein_target"] == 170

    # Removing a dislike works idempotently too.
    rem = client.patch(f"/api/users/{uid}/preferences", json={"remove_dislikes": ["Olives"]})
    assert rem.status_code == 200
    assert rem.json()["dislikes"] == "Tofu"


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
