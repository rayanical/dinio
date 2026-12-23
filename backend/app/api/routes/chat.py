import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.auth import verify_internal_user
from app.core.config import umass_today
from app.core.database import get_db
from app.core.rag import rag_answer_stream, rag_event_stream

router = APIRouter()
logger = logging.getLogger(__name__)


class ManualFilters(BaseModel):
    dining_halls: Optional[List[str]] = None
    meals: Optional[List[str]] = None


class ChatRequest(BaseModel):
    query: Optional[str] = None
    messages: Optional[List[Dict[str, Any]]] = None
    user_id: Optional[str] = None
    filters: Optional[ManualFilters] = None
    stream_events: bool = False


def _extract_message_text(message: Dict[str, Any]) -> str:
    parts = message.get("parts")
    if isinstance(parts, list):
        return "".join(
            p.get("text", "") for p in parts if isinstance(p, dict) and p.get("type") == "text"
        ).strip()
    content = message.get("content")
    if isinstance(content, str):
        return content.strip()
    return ""


@router.post("")
@router.post("/")
def chat(
    req: ChatRequest,
    db: Session = Depends(get_db),
    x_internal_secret: Optional[str] = Header(default=None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
):
    verified_user_id = verify_internal_user(
        expected_user_id=req.user_id,
        x_internal_secret=x_internal_secret,
        x_authenticated_user_id=x_authenticated_user_id,
    )
    effective_user_id = verified_user_id or req.user_id

    query: Optional[str] = None
    history_text: Optional[str] = None
    history_messages: Optional[List[Dict[str, str]]] = None

    manual_filters: Optional[Dict[str, Any]] = None
    if req.filters:
        manual_filters = {}
        if req.filters.dining_halls:
            manual_filters["dining_halls"] = req.filters.dining_halls
        if req.filters.meals:
            manual_filters["meals"] = req.filters.meals

    if req.messages:
        msgs = req.messages
        last_user = next((m for m in reversed(msgs) if m.get("role") == "user"), None)
        if last_user:
            query = _extract_message_text(last_user)

        prior = msgs[:-1][-8:] if len(msgs) > 1 else []
        lines: List[str] = []
        structured_history: List[Dict[str, str]] = []
        for m in prior:
            role = m.get("role", "assistant")
            if role not in ("user", "assistant"):
                continue
            text = _extract_message_text(m)
            if text:
                lines.append(f"{role.capitalize()}: {text}")
                structured_history.append({"role": role, "content": text})
        history_text = "\n".join(lines) if lines else None
        history_messages = structured_history or None

    if not query:
        query = (req.query or "").strip()

    if not query:
        raise HTTPException(status_code=400, detail="Query cannot be empty")

    stream_headers = {
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
    }

    try:
        if req.stream_events:
            event_gen = rag_event_stream(
                query,
                db,
                user_id=effective_user_id,
                history_text=history_text,
                history_messages=history_messages,
                manual_filters=manual_filters,
                current_date=umass_today(),
            )
            return StreamingResponse(
                event_gen,
                media_type="application/x-ndjson",
                headers=stream_headers,
            )

        stream_gen = rag_answer_stream(
            query,
            db,
            user_id=effective_user_id,
            history_text=history_text,
            history_messages=history_messages,
            manual_filters=manual_filters,
            current_date=umass_today(),
        )
        return StreamingResponse(stream_gen, media_type="text/plain", headers=stream_headers)
    except Exception as e:
        logger.exception("Chat streaming failed")
        return StreamingResponse(
            iter([f"Error processing query: {str(e)}"]),
            media_type="text/plain",
            status_code=500,
            headers=stream_headers,
        )
