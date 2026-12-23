"""
Nutrition Helpers.

Maps textual goals to calorie/protein targets and provides protein-density
metrics used by chat search, Best Hall ranking, and the Meal Builder.
"""
from __future__ import annotations

import math
from typing import Optional, Tuple

# Default targets used when no goal is provided or goal is unrecognized.
DEFAULT_CALORIES = 2200
DEFAULT_PROTEIN_G = 100
DEFAULT_CARBS_G = 275  # ~50% of 2200
DEFAULT_FAT_G = 73     # ~30% of 2200

# Simple mapping of goal keywords to targets (Cal, Pro, Carbs, Fat).
GOAL_PRESETS = {
    "lose weight": (1800, 140, 150, 60),    # High protein, lower carb/fat
    "weight loss": (1800, 140, 150, 60),
    "cutting": (1800, 160, 130, 55),        # Aggressive cut
    "maintain": (2200, 110, 275, 73),
    "maintenance": (2200, 110, 275, 73),
    "gain muscle": (2600, 160, 300, 85),    # Surplus
    "muscle gain": (2600, 160, 300, 85),
    "bulk": (2800, 180, 330, 90),           # Heavy surplus
}


def goal_to_targets(goal: Optional[str]) -> Tuple[int, int, int, int]:
    """Return (calories, protein, carbs, fat) targets for a textual goal."""
    if not goal:
        return DEFAULT_CALORIES, DEFAULT_PROTEIN_G, DEFAULT_CARBS_G, DEFAULT_FAT_G

    normalized = goal.strip().lower()
    if normalized in GOAL_PRESETS:
        return GOAL_PRESETS[normalized]

    if "lose" in normalized or "cut" in normalized:
        return GOAL_PRESETS["lose weight"]
    if "gain" in normalized or "bulk" in normalized:
        return GOAL_PRESETS["gain muscle"]
    if "maintain" in normalized or "maintenance" in normalized:
        return GOAL_PRESETS["maintain"]

    return DEFAULT_CALORIES, DEFAULT_PROTEIN_G, DEFAULT_CARBS_G, DEFAULT_FAT_G


def protein_per_100kcal(protein_g: Optional[float], calories: Optional[float]) -> float:
    """
    Grams of protein per 100 kcal.
    Returns 0.0 for trace condiments/garnishes (< 25 kcal) so 1g/4kcal herbs don't
    artificially dominate protein-density rankings.
    """
    if protein_g is None or calories is None or protein_g <= 0 or calories < 25:
        return 0.0
    return round((protein_g / calories) * 100.0, 1)


def protein_density_score(protein_g: Optional[float], calories: Optional[float]) -> float:
    """
    Ranking score for 'high protein' dishes that prioritizes protein density
    (g protein per 100 kcal) while favoring real portions over trace garnishes.
    Example: 20g/100kcal -> 20 * log2(21) ≈ 87.8 vs 25g/1000kcal -> 2.5 * log2(26) ≈ 11.8.
    """
    if protein_g is None or calories is None or protein_g < 4 or calories < 35:
        return 0.0
    density = (protein_g / calories) * 100.0
    # Smooth portion weight prevents 4g/25kcal snacks from beating 13g/82kcal chicken thighs
    # while still keeping density (g per 100 kcal) as the dominant factor.
    return round(density * math.log2(protein_g + 1.0), 2)


def is_high_protein_dish(protein_g: Optional[float], calories: Optional[float]) -> bool:
    """
    True when a dish is genuinely protein-rich for a UMass Dining serving:
    either >= 18g protein in a single serving OR >= 8g protein with >= 6.5g per 100 kcal
    (>= 26% of calories from protein, e.g., 13.3g / 82 kcal chicken thigh).
    """
    if protein_g is None or calories is None or calories < 35:
        return False
    if protein_g >= 18:
        return True
    return protein_g >= 8 and protein_per_100kcal(protein_g, calories) >= 6.5
