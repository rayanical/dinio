from functools import lru_cache
import os
from typing import Any, Dict, Optional

from openai import OpenAI

from app.core.config import OPENAI_API_KEY, OPENAI_MODEL


@lru_cache(maxsize=1)
def get_openai_client() -> OpenAI:
    api_key = os.getenv("OPENAI_API_KEY") or OPENAI_API_KEY
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY is not configured")
    return OpenAI(api_key=api_key)


def get_chat_model() -> str:
    return os.getenv("OPENAI_MODEL") or OPENAI_MODEL


def is_reasoning_family(model: str) -> bool:
    m = model.lower()
    return m.startswith(("gpt-6", "gpt-5", "o1", "o3", "o4"))


def build_completion_params(
    max_tokens: int,
    temperature: Optional[float] = None,
    reasoning_effort: str = "none",
    model: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Build model-compatible OpenAI Chat Completions kwargs.
    GPT-6/GPT-5/o-series reject custom temperature and legacy max_tokens.
    """
    resolved_model = model or get_chat_model()
    params: Dict[str, Any] = {"model": resolved_model}
    if is_reasoning_family(resolved_model):
        params["max_completion_tokens"] = max_tokens
        if reasoning_effort:
            params["reasoning_effort"] = reasoning_effort
    else:
        params["max_tokens"] = max_tokens
        if temperature is not None:
            params["temperature"] = temperature
    return params
