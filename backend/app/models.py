from sqlalchemy import ARRAY, JSON, Column, Date, Float, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from sqlalchemy.types import TypeDecorator

from app.core.database import Base

try:
    from pgvector.sqlalchemy import Vector

    PGVECTOR_AVAILABLE = True
except ImportError:
    PGVECTOR_AVAILABLE = False
    Vector = None


class StringArray(TypeDecorator):
    """Native PostgreSQL text[] with transparent JSON fallback for SQLite tests."""

    impl = JSON
    cache_ok = True

    def load_dialect_impl(self, dialect):
        if dialect.name == "postgresql":
            return dialect.type_descriptor(ARRAY(String))
        return dialect.type_descriptor(JSON())


class EmbeddingVector(TypeDecorator):
    """pgvector(1536) on PostgreSQL with JSON fallback for SQLite tests."""

    impl = JSON
    cache_ok = True

    def load_dialect_impl(self, dialect):
        if dialect.name == "postgresql" and PGVECTOR_AVAILABLE and Vector is not None:
            return dialect.type_descriptor(Vector(1536))
        return dialect.type_descriptor(JSON())


class User(Base):
    __tablename__ = "users"

    id = Column(String, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)

    goals = relationship("Goal", back_populates="user")
    dietary_constraints = relationship("DietaryConstraint", back_populates="user")
    diet_history = relationship("DietHistory", back_populates="user")
    personal_menus = relationship("PersonalMenu", back_populates="user")


class Goal(Base):
    __tablename__ = "goals"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    goal = Column(String, nullable=False)
    success_metric = Column(String, nullable=True)
    progress = Column(String, nullable=True)
    calories_target = Column(Integer, nullable=True)
    protein_target = Column(Integer, nullable=True)
    user = relationship("User", back_populates="goals")


class DietaryConstraint(Base):
    __tablename__ = "dietary_constraints"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    constraint = Column(String, nullable=False)
    constraint_type = Column(String, nullable=False)
    user = relationship("User", back_populates="dietary_constraints")


class DietHistory(Base):
    __tablename__ = "diet_history"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    date = Column(Date, nullable=False, index=True)
    item = Column(String, nullable=False)
    mealtime = Column(String, nullable=False)
    calories = Column(Float, nullable=False)
    protein_g = Column(Float, nullable=True)
    carbs_g = Column(Float, nullable=True)
    fat_g = Column(Float, nullable=True)
    allergens = Column(StringArray, nullable=False)
    diet_types = Column(StringArray, nullable=False)
    user = relationship("User", back_populates="diet_history")


class PersonalMenu(Base):
    __tablename__ = "personal_menu"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    item = Column(String, nullable=False)
    calories = Column(Float, nullable=True)
    allergens = Column(StringArray, nullable=True)
    diet_types = Column(StringArray, nullable=True)
    user = relationship("User", back_populates="personal_menus")


class DiningHallMenu(Base):
    __tablename__ = "dining_hall_menu"

    id = Column(Integer, primary_key=True, index=True)
    item = Column(String, nullable=False, index=True)
    dining_hall = Column(String, nullable=False, index=True)
    station = Column(String, nullable=True)
    last_updated = Column(Date, default=func.current_date(), nullable=False, index=True)

    calories = Column(Float, nullable=True)
    serving_size = Column(String, nullable=True)
    fat_g = Column(Float, nullable=True)
    sat_fat_g = Column(Float, nullable=True)
    trans_fat_g = Column(Float, nullable=True)
    cholesterol_mg = Column(Float, nullable=True)
    sodium_mg = Column(Float, nullable=True)
    carbs_g = Column(Float, nullable=True)
    fiber_g = Column(Float, nullable=True)
    sugars_g = Column(Float, nullable=True)
    protein_g = Column(Float, nullable=True)

    allergens = Column(StringArray, nullable=True)
    diet_types = Column(StringArray, nullable=True)
    availability_today = Column(StringArray, nullable=True)
    ingredients = Column(StringArray, nullable=True)

    embedding = Column(EmbeddingVector, nullable=True)

    __table_args__ = (UniqueConstraint("item", "dining_hall", name="uix_item_dining_hall"),)
