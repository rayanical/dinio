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
        page.get_by_placeholder(re.compile("Ask menus")).fill(user_query)
        page.get_by_role("button", name=re.compile("Send")).click()

        expect(page.get_by_text(user_query)).to_be_visible()
        expect(page.get_by_text("This is a mocked AI response")).to_be_visible()

    def test_chat_log_proposal_and_followups(self, page: Page):
        mock_authenticated_session(page)
        ndjson_lines = [
            json.dumps(
                {
                    "type": "log_proposal",
                    "proposal": {
                        "meal": "Dinner",
                        "items": [
                            {
                                "id": 55,
                                "item": "Grilled Chicken Breast",
                                "dining_hall": "Worcester",
                                "servings": 2,
                                "unit_calories": 280,
                                "unit_protein_g": 42,
                                "unit_carbs_g": 0,
                                "unit_fat_g": 6,
                                "calories": 560,
                                "protein_g": 84,
                                "carbs_g": 0,
                                "fat_g": 12,
                            }
                        ],
                    },
                }
            ),
            json.dumps({"type": "delta", "text": "Matched Grilled Chicken Breast — tap Confirm & Log."}),
            json.dumps({"type": "followups", "suggestions": ["Check Berkshire instead"]}),
        ]
        page.route(
            "**/api/ai-chat",
            lambda route: route.fulfill(
                status=200,
                content_type="application/x-ndjson",
                body="\n".join(ndjson_lines) + "\n",
            ),
        )
        page.route(
            "**/api/backend/users/*/log-food",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"status": "success", "id": 55}),
            ),
        )

        page.goto(f"{BASE_URL}/chat")
        page.get_by_placeholder(re.compile("Ask menus")).fill("I just ate 2 servings of grilled chicken at Worcester")
        page.get_by_role("button", name=re.compile("Send")).click()

        expect(page.get_by_text("Ready to Log")).to_be_visible()
        expect(page.get_by_role("button", name="Check Berkshire instead")).to_be_visible()
        page.get_by_role("button", name="Confirm & Log").click()
        expect(page.get_by_text("Logged to Dinner")).to_be_visible()

    def test_chat_profile_preference_confirmation_card(self, page: Page):
        mock_authenticated_session(page)
        ndjson_lines = [
            json.dumps(
                {
                    "type": "profile_proposal",
                    "proposal": {
                        "summary": "Add Tofu to your saved dislikes",
                        "changes": {"add_dislikes": ["Tofu"]},
                    },
                }
            ),
            json.dumps({"type": "delta", "text": "Got it—want me to save Tofu to your dislikes?"}),
        ]
        page.route(
            "**/api/ai-chat",
            lambda route: route.fulfill(
                status=200,
                content_type="application/x-ndjson",
                body="\n".join(ndjson_lines) + "\n",
            ),
        )
        page.route(
            "**/api/backend/users/*/preferences",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"status": "success", "dislikes": "Tofu"}),
            ),
        )

        page.goto(f"{BASE_URL}/chat")
        page.get_by_placeholder(re.compile("Ask menus")).fill("ew I don't like tofu")
        page.get_by_role("button", name=re.compile("Send")).click()

        expect(page.get_by_text("Update Preferences?")).to_be_visible()
        expect(page.get_by_text("+ Dislike: Tofu")).to_be_visible()
        page.get_by_role("button", name="Save Preference").click()
        expect(page.get_by_text("Saved to Profile")).to_be_visible()

    def test_plate_tray_and_similar_dishes_on_search(self, page: Page):
        mock_authenticated_session(page)
        sample_dish = {
            "id": 77,
            "item": "Lemon Pepper Chicken Thigh",
            "dining_hall": "Worcester",
            "station": "Grill",
            "calories": 320,
            "protein_g": 36,
            "carbs_g": 2,
            "fat_g": 18,
            "availability_today": ["dinner"],
            "diet_types": ["Halal"],
            "allergens": [],
        }
        similar_dish = {
            "id": 78,
            "item": "Herb Roasted Turkey Breast",
            "dining_hall": "Berkshire",
            "station": "Carvery",
            "calories": 240,
            "protein_g": 38,
            "carbs_g": 1,
            "fat_g": 8,
            "availability_today": ["dinner"],
            "diet_types": ["Gluten-Free"],
            "allergens": [],
        }
        page.route(
            "**/api/backend/food/options*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"dining_halls": ["Worcester", "Berkshire"], "meals": ["Dinner"], "diets": ["Halal"]}),
            ),
        )
        page.route(
            "**/api/backend/food/search*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps([sample_dish]),
            ),
        )
        page.route(
            "**/api/backend/food/77/similar*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps([similar_dish]),
            ),
        )
        page.route(
            "**/api/backend/users/*/log-food",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"status": "success", "id": 77}),
            ),
        )

        page.goto(f"{BASE_URL}/search")
        expect(page.get_by_text("Lemon Pepper Chicken Thigh")).to_be_visible()

        page.get_by_role("button", name="Similar").click()
        expect(page.get_by_text("Herb Roasted Turkey Breast")).to_be_visible()

        page.get_by_role("button", name="Plate").first.click()
        plate_btn = page.get_by_role("button", name=re.compile(r"Open My Plate \(1 items\)"))
        expect(plate_btn).to_be_visible()

        # Verify on 375x812 mobile /chat that the plate indicator does not cover the chat composer.
        page.set_viewport_size({"width": 375, "height": 812})
        page.goto(f"{BASE_URL}/chat")
        expect(page.get_by_role("button", name=re.compile(r"Open My Plate \(1 items\)"))).to_be_visible()
        composer = page.get_by_placeholder(re.compile("Ask menus"))
        composer.click()
        composer.fill("High protein dinner")
        expect(composer).to_have_value("High protein dinner")

        page.get_by_role("button", name=re.compile(r"Open My Plate \(1 items\)")).click()
        expect(page.get_by_text("My Plate (1)")).to_be_visible()
        page.get_by_role("button", name="Log Plate").click()
        expect(page.get_by_text("Logged 1 item", exact=False)).to_be_visible()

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
