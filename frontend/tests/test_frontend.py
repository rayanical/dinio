"""
Frontend UI/UX and Responsiveness Tests.
"""

import json
import re
import time
from playwright.sync_api import Page, expect

from test_core_features import mock_authenticated_session

BASE_URL = "http://localhost:3000"


class TestDiningAssistantUI:
    def test_landing_page_content(self, page: Page):
        page.goto(BASE_URL)
        expect(page).to_have_title(re.compile("MinuteEats|UMass", re.IGNORECASE))
        expect(page.get_by_role("heading", name=re.compile("Your Personal Dining Companion"))).to_be_visible()

    def test_onboarding_wizard_flow(self, page: Page):
        mock_authenticated_session(page)
        page.goto(f"{BASE_URL}/onboarding")

        next_button = page.locator("main").get_by_role("button", name="Next")

        expect(page.get_by_role("heading", name=re.compile("Welcome to"))).to_be_visible()
        next_button.click()

        expect(page.get_by_text("Dietary preferences and allergies")).to_be_visible()
        page.get_by_role("button", name="Vegan").click()
        page.get_by_placeholder("e.g., Peanuts, Dairy").fill("Shellfish")
        next_button.click()

        expect(page.get_by_text("Primary health goal")).to_be_visible()
        page.get_by_role("button", name="Gain Muscle / Weight").click()
        next_button.click()

        expect(page.get_by_text("Cuisines you enjoy")).to_be_visible()
        page.get_by_role("button", name="East Asian").click()
        next_button.click()

        expect(page.get_by_text("Any foods you dislike?")).to_be_visible()
        page.get_by_placeholder("e.g., Olives").fill("Mushrooms")
        expect(page.get_by_role("button", name="Finish & Start Chatting")).to_be_visible()

    def test_nutritional_accuracy_display(self, page: Page):
        mock_authenticated_session(page)
        mock_data = [
            {
                "id": 9999,
                "item": "Precision Test Apple",
                "dining_hall": "Test Hall",
                "calories": 95.4,
                "protein_g": 0.6,
                "diet_types": ["Vegan"],
                "allergens": [],
                "availability_today": ["lunch"],
            }
        ]
        page.route(
            "**/api/backend/food/options*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"dining_halls": ["Test Hall"], "meals": ["Lunch"], "diets": ["Vegan"]}),
            ),
        )
        page.route(
            "**/api/backend/users/*/log?*",
            lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps([])),
        )
        page.route(
            "**/api/backend/food/search*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(mock_data),
            ),
        )

        page.goto(f"{BASE_URL}/dashboard/log")
        page.get_by_placeholder("Search food").fill("Precision Test Apple")
        page.get_by_role("button", name="Search").click()

        expect(page.get_by_text("Precision Test Apple")).to_be_visible()
        expect(page.get_by_text("95 kcal")).to_be_visible()
        expect(page.get_by_text("1g protein")).to_be_visible()

    def test_nfr_performance_load(self, page: Page):
        start = time.time()
        page.goto(BASE_URL)
        page.wait_for_selector("button:has-text('Get Started')")
        assert time.time() - start < 5.0

    def test_nfr_mobile_responsiveness_all_pages(self, page: Page):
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
                        "goal": "Maintain Weight",
                        "calories": {"total": 900, "target": 2200},
                        "protein": {"total": 65, "target": 110},
                        "carbs": {"total": 0, "target": 275},
                        "fat": {"total": 0, "target": 73},
                        "history": [
                            {"id": 1, "item": "Grilled Chicken Breast", "calories": 280, "protein": 42, "meal": "lunch"}
                        ],
                    }
                ),
            ),
        )
        page.route(
            "**/api/backend/users/profile/*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "status": "success",
                        "user_id": "test-user-1",
                        "email": "student@umass.edu",
                        "goal": "Maintain Weight",
                        "liked_cuisines": ["East Asian"],
                        "dislikes": "",
                        "dietary_constraints": [{"constraint": "Vegan", "constraint_type": "preference"}],
                    }
                ),
            ),
        )
        page.route(
            "**/api/backend/users/*/log?*",
            lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps([])),
        )
        page.route(
            "**/api/backend/food/options*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"dining_halls": ["Worcester"], "meals": ["Lunch"], "diets": ["Vegan"]}),
            ),
        )
        page.route(
            "**/api/backend/food/search*",
            lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps([])),
        )
        page.route(
            "**/api/backend/meal-builder/suggest",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"status": "success", "remaining": {"calories": 1300, "protein": 45}, "meals": []}),
            ),
        )
        page.route(
            "**/api/backend/food/best-hall*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "meal": "Dinner",
                        "meal_filtered": True,
                        "menu_date": "2026-12-23",
                        "personalized": True,
                        "winner": "Worcester",
                        "reason": "Worcester leads with 14 high-protein dishes out of 48 matches (Open until 12 AM).",
                        "rankings": [
                            {
                                "dining_hall": "Worcester",
                                "score": 92.4,
                                "is_open": True,
                                "status_label": "Open until 12 AM",
                                "hours_label": "7 AM - 12 AM",
                                "matching_dishes": 48,
                                "high_protein_count": 14,
                                "top_picks": [
                                    {"id": 1, "item": "Grilled Chicken Breast", "station": "Grill", "calories": 280, "protein_g": 42}
                                ],
                            },
                            {
                                "dining_hall": "Berkshire",
                                "score": 81.0,
                                "is_open": True,
                                "status_label": "Open until 12 AM",
                                "hours_label": "11 AM - 12 AM",
                                "matching_dishes": 40,
                                "high_protein_count": 11,
                                "top_picks": [],
                            },
                            {
                                "dining_hall": "Franklin",
                                "score": 70.0,
                                "is_open": True,
                                "status_label": "Open until 9 PM",
                                "hours_label": "7 AM - 9 PM",
                                "matching_dishes": 35,
                                "high_protein_count": 8,
                                "top_picks": [],
                            },
                            {
                                "dining_hall": "Hampshire",
                                "score": 68.0,
                                "is_open": True,
                                "status_label": "Open until 9 PM",
                                "hours_label": "7 AM - 9 PM",
                                "matching_dishes": 32,
                                "high_protein_count": 7,
                                "top_picks": [],
                            },
                        ],
                    }
                ),
            ),
        )
        page.route(
            "**/api/backend/users/*/weekly-trend*",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "status": "success",
                        "streak_days": 3,
                        "targets": {"calories": 2200, "protein": 110},
                        "days": [
                            {"date": "2026-12-17", "label": "Thu", "calories": 0, "protein": 0, "carbs": 0, "fat": 0, "item_count": 0},
                            {"date": "2026-12-18", "label": "Fri", "calories": 1800, "protein": 95, "carbs": 190, "fat": 55, "item_count": 4},
                            {"date": "2026-12-19", "label": "Sat", "calories": 0, "protein": 0, "carbs": 0, "fat": 0, "item_count": 0},
                            {"date": "2026-12-20", "label": "Sun", "calories": 0, "protein": 0, "carbs": 0, "fat": 0, "item_count": 0},
                            {"date": "2026-12-21", "label": "Mon", "calories": 2100, "protein": 115, "carbs": 210, "fat": 60, "item_count": 5},
                            {"date": "2026-12-22", "label": "Tue", "calories": 2050, "protein": 108, "carbs": 200, "fat": 62, "item_count": 5},
                            {"date": "2026-12-23", "label": "Wed", "calories": 900, "protein": 65, "carbs": 80, "fat": 25, "item_count": 2},
                        ],
                    }
                ),
            ),
        )

        page.set_viewport_size({"width": 375, "height": 812})
        for route in ("/", "/chat", "/dashboard", "/dashboard/log", "/meal-builder", "/profile", "/onboarding", "/search"):
            page.goto(f"{BASE_URL}{route}", wait_until="networkidle")
            scroll_width = page.evaluate("document.documentElement.scrollWidth")
            assert scroll_width <= 375, f"Horizontal overflow on {route}: {scroll_width}px"
