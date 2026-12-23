import logging
import os
import sys
from pathlib import Path

backend_dir = Path(__file__).resolve().parent.parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from app.core.init_db import init_database  # noqa: E402
from app.scripts.backfill_embeddings import main as backfill_embeddings  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logger = logging.getLogger(__name__)


def run_update_cycle():
    """Run the full scheduled data pipeline: Schema -> Scrape -> Backfill Embeddings."""
    logger.info("Starting scheduled menu update cycle")

    result = init_database()
    logger.info("Menu scrape completed: %s", result)

    if os.getenv("OPENAI_API_KEY"):
        logger.info("Backfilling embeddings for newly scraped items")
        backfill_embeddings(batch_size=50)
        logger.info("Embeddings backfill completed")
    else:
        logger.warning("OPENAI_API_KEY not set; skipping embedding backfill")


if __name__ == "__main__":
    run_update_cycle()
