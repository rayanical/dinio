import os

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.routes import chat, food, meal_builder, users
from app.core.config import get_allowed_origins
from app.core.database import get_db

app = FastAPI(title="MinuteEats API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_allowed_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

if os.getenv("DEV_MODE", "0") == "1":
    from app.api.routes import test

    app.include_router(test.router, prefix="/api/test", tags=["Test"])

app.include_router(chat.router, prefix="/api/chat", tags=["Chat"])
app.include_router(users.router, prefix="/api/users", tags=["Users"])
app.include_router(food.router, prefix="/api/food", tags=["Food"])
app.include_router(meal_builder.router, prefix="/api/meal-builder", tags=["Meal Builder"])


@app.get("/")
def root():
    return {"message": "MinuteEats API is running", "runtime": "serverless"}


@app.get("/api/health")
def health(db: Session = Depends(get_db)):
    db.execute(text("SELECT 1"))
    return {"status": "ok"}
