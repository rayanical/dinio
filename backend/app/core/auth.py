import hmac
import os
from typing import Optional

from fastapi import Header, HTTPException


def verify_internal_user(
    expected_user_id: Optional[str] = None,
    x_internal_secret: Optional[str] = Header(default=None),
    x_authenticated_user_id: Optional[str] = Header(default=None),
) -> Optional[str]:
    """
    Validate forwarded Better Auth identity when INTERNAL_API_SECRET is configured.

    When INTERNAL_API_SECRET is unset (local development or isolated unit tests),
    verification is skipped so direct local testing remains simple.
    """
    secret = os.getenv("INTERNAL_API_SECRET")
    if not secret:
        return x_authenticated_user_id or expected_user_id

    if not x_internal_secret or not hmac.compare_digest(x_internal_secret, secret):
        raise HTTPException(status_code=401, detail="Unauthorized internal request")

    if expected_user_id and x_authenticated_user_id != expected_user_id:
        raise HTTPException(status_code=403, detail="Forbidden: user mismatch")

    return x_authenticated_user_id
