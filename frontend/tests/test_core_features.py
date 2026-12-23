"""
Core Feature Tests.

Playwright integration tests covering custom meal logging, dashboard tracking,
streaming chat, and meal planning against the refactored Better Auth + same-origin
proxy routes.
"""

import json
import re
from playwright.sync_api import Page, expect

BASE_URL = "http://localhost:3000"

MOCK_SESSION = {
    "session": {
        "id": "sess-1",
        "userId": "test-user-1",
        "token": "mock-token",
        "expiresAt": "2099-01-01T00:00:00.000Z",
    },
    "user": {
        "id": "test-user-1",
        "email": "student@umass.edu",
        "name": "UMass Student",
    },
}


def mock_authenticated_session(page: Page) -> None:
    page.route(
        "**/api/auth/get-session*",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json",
            body=json.dumps(MOCK_SESSION),
        ),
    )


class TestCoreFeatures:
    def test_add_custom_meal(self, page: Page):
        mock_authenticated_session(page)
        page.route(
            "**/api/backend/food/options*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "dining_halls": ["Worcester", "Berkshire"],
                        "meals": ["Breakfast", "Lunch", "Dinner"],
                        "diets": ["Vegan", "Vegetarian"],
                    }
                ),
            ),
        )
        page.route(
            "**/api/backend/users/*/log-food",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"status": "success", "id": 999}),
            ),
        )
        page.route(
            "**/api/backend/users/*/log?*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps([]),
            ),
        )

        page.goto(f"{BASE_URL}/dashboard/log")
        page.get_by_role("button", name=re.compile("Add Custom Food")).click()
        page.get_by_placeholder("e.g. Homemade Sandwich").fill("Test Sandwich")
        page.get_by_label(re.compile("Calories")).fill("500")
        page.get_by_role("button", name="Add to Log").click()
        expect(page.get_by_text("Logged custom item: Test Sandwich", exact=False)).to_be_visible()

    def test_track_daily_intake(self, page: Page):
        mock_authenticated_session(page)
        page.route(
            "**/api/backend/users/*/daily-summary*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "status": "success",
                        "date": "2026-12-23",
                        "goal": "Gain Muscle / Weight",
                        "calories": {"total": 1200, "target": 2000},
                        "protein": {"total": 80, "target": 150},
                        "carbs": {"total": 100, "target": 250},
                        "fat": {"total": 40, "target": 70},
                        "history": [],
                    }
                ),
            ),
        )

        page.goto(f"{BASE_URL}/dashboard")
        expect(page.get_by_role("heading", name="Nutrition Dashboard")).to_be_visible()
        expect(page.get_by_text("1200", exact=False).first).to_be_visible()
        expect(page.get_by_text("60% of daily target")).to_be_visible()

    def test_dining_hall_chat(self, page: Page):
        mock_authenticated_session(page)
        page.route(
            "**/api/ai-chat",
            lambda route: route.fulfill(
                status=200,
                content_type="text/plain",
                body="This is a mocked AI response about Worcester.",
            ),
        )

        page.goto(f"{BASE_URL}/chat")
        user_query = "What is being served at Worcester?"
        page.get_by_placeholder(re.compile("Ask for meal plans")).fill(user_query)
        page.get_by_role("button", name=re.compile("Send")).click()

        expect(page.get_by_text(user_query)).to_be_visible()
        expect(page.get_by_text("This is a mocked AI response")).to_be_visible()

    def test_generate_meal_plan(self, page: Page):
        mock_authenticated_session(page)
        page.route(
            "**/api/backend/users/*/daily-summary*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "status": "success",
                        "calories": {"total": 500, "target": 2000},
                        "protein": {"total": 20, "target": 150},
                        "carbs": {"total": 0, "target": 250},
                        "fat": {"total": 0, "target": 70},
                    }
                ),
            ),
        )
        page.route(
            "**/api/backend/meal-builder/suggest",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "status": "success",
                        "remaining": {"calories": 1500, "protein": 130},
                        "meals": [
                            {
                                "label": "High Protein Power",
                                "totals": {"calories": 600, "protein": 50},
                                "items": [
                                    {
                                        "id": 101,
                                        "item": "Grilled Chicken",
                                        "dining_hall": "Worcester",
                                        "calories": 300,
                                        "protein": 40,
                                    }
                                ],
                            }
                        ],
                    }
                ),
            ),
        )
        page.route(
            "**/api/backend/users/*/log-food",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"status": "success", "id": 101}),
            ),
        )

        page.goto(f"{BASE_URL}/meal-builder")
        expect(page.get_by_role("heading", name="Meal Builder")).to_be_visible()
        expect(page.get_by_text("High Protein Power")).to_be_visible()
        expect(page.get_by_text("Grilled Chicken")).to_be_visible()

        page.get_by_role("button", name="Log Meal").click()
        expect(page.get_by_text("Logged meal: High Protein Power")).to_be_visible()
