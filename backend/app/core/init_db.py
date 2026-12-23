import logging
from collections import defaultdict

from app.core.config import umass_today
from app.core.database import SessionLocal, ensure_schema
from app.core.scraper import scrape_all_menus
from app.models import DiningHallMenu

logger = logging.getLogger(__name__)


def map_scraper_data_to_schema(scraped_items):
    grouped = defaultdict(
        lambda: {
            "item": None,
            "dining_hall": None,
            "station": None,
            "calories": None,
            "serving_size": None,
            "fat_g": None,
            "sat_fat_g": None,
            "trans_fat_g": None,
            "cholesterol_mg": None,
            "sodium_mg": None,
            "carbs_g": None,
            "fiber_g": None,
            "sugars_g": None,
            "protein_g": None,
            "allergens": set(),
            "diet_types": set(),
            "availability_today": set(),
            "ingredients": set(),
        }
    )

    for item in scraped_items:
        if not item.get("name") or not item.get("dining_hall"):
            continue
        key = (item["name"], item["dining_hall"])

        if grouped[key]["item"] is None:
            grouped[key]["item"] = item["name"]
            grouped[key]["dining_hall"] = item["dining_hall"]
            grouped[key]["station"] = item.get("station") if item.get("station") != "Unknown" else None
            grouped[key]["calories"] = item.get("calories")
            grouped[key]["serving_size"] = item.get("serving_size")
            grouped[key]["fat_g"] = item.get("fat_g")
            grouped[key]["sat_fat_g"] = item.get("sat_fat_g")
            grouped[key]["trans_fat_g"] = item.get("trans_fat_g")
            grouped[key]["cholesterol_mg"] = item.get("cholesterol_mg")
            grouped[key]["sodium_mg"] = item.get("sodium_mg")
            grouped[key]["carbs_g"] = item.get("carbs_g")
            grouped[key]["fiber_g"] = item.get("fiber_g")
            grouped[key]["sugars_g"] = item.get("sugars_g")
            grouped[key]["protein_g"] = item.get("protein_g")

        allergens_str = (item.get("allergens") or "").strip()
        if allergens_str:
            grouped[key]["allergens"].update(
                a.strip() for a in allergens_str.split(",") if a.strip()
            )

        ingredients_str = (item.get("ingredients") or "").strip()
        if ingredients_str:
            grouped[key]["ingredients"].update(
                i.strip() for i in ingredients_str.split(",") if i.strip()
            )

        if item.get("diets"):
            grouped[key]["diet_types"].update(item["diets"])

        meal = (item.get("meal") or "").strip()
        if meal:
            grouped[key]["availability_today"].add(meal.lower())

    result = []
    for data in grouped.values():
        result.append(
            {
                "item": data["item"],
                "dining_hall": data["dining_hall"],
                "station": data["station"],
                "calories": data["calories"],
                "serving_size": data["serving_size"],
                "fat_g": data["fat_g"],
                "sat_fat_g": data["sat_fat_g"],
                "trans_fat_g": data["trans_fat_g"],
                "cholesterol_mg": data["cholesterol_mg"],
                "sodium_mg": data["sodium_mg"],
                "carbs_g": data["carbs_g"],
                "fiber_g": data["fiber_g"],
                "sugars_g": data["sugars_g"],
                "protein_g": data["protein_g"],
                "allergens": sorted(data["allergens"]) if data["allergens"] else None,
                "diet_types": sorted(data["diet_types"]) if data["diet_types"] else None,
                "availability_today": sorted(data["availability_today"]) if data["availability_today"] else None,
                "ingredients": sorted(data["ingredients"]) if data["ingredients"] else None,
            }
        )

    return result


def init_database():
    ensure_schema()

    db = SessionLocal()
    try:
        scraped_items = scrape_all_menus()
        if not scraped_items:
            logger.warning("Scraper returned 0 items; skipping database update.")
            return {"added": 0, "updated": 0}

        mapped_items = map_scraper_data_to_schema(scraped_items)
        added_count = 0
        updated_count = 0
        today = umass_today()

        for item_data in mapped_items:
            existing_item = (
                db.query(DiningHallMenu)
                .filter(
                    DiningHallMenu.item == item_data["item"],
                    DiningHallMenu.dining_hall == item_data["dining_hall"],
                )
                .first()
            )

            if existing_item:
                for key, value in item_data.items():
                    setattr(existing_item, key, value)
                existing_item.last_updated = today
                updated_count += 1
            else:
                new_item = DiningHallMenu(**item_data)
                new_item.last_updated = today
                db.add(new_item)
                added_count += 1

        db.commit()
        logger.info("Menu refresh complete: added=%d updated=%d date=%s", added_count, updated_count, today)
        return {"added": added_count, "updated": updated_count}
    except Exception:
        db.rollback()
        logger.exception("Failed to refresh dining menus")
        raise
    finally:
        db.close()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    init_database()
