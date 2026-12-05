import os
from typing import Any, Dict, Optional
import jwt
import requests
from fastapi import Header, HTTPException, status


def _get_jwt_secret() -> str:
    secret = os.getenv("JWT_SECRET", "").strip()
    if not secret:
        raise RuntimeError("FATAL: JWT_SECRET environment variable is required.")
    return secret


def _verify_live_account(token: str) -> Dict[str, Any]:
    """Verify live account status and role against the Node/MySQL auth gateway (fail closed)."""
    node_url = os.getenv("NODE_INTERNAL_URL", "http://localhost:5000").strip().rstrip("/")
    if node_url and not node_url.startswith(("http://", "https://")):
        node_url = f"https://{node_url}"
    verify_timeout = float(os.getenv("AUTH_VERIFY_TIMEOUT", "15.0"))
    try:
        resp = requests.get(
            f"{node_url}/verify-token",
            headers={"Authorization": f"Bearer {token}"},
            timeout=verify_timeout,
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Account verification service temporarily unavailable.",
        )

    if resp.status_code == 200:
        data = resp.json() or {}
        user = data.get("user")
        if isinstance(user, dict) and user.get("email") and user.get("status") == "approved":
            return user
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is not approved or active.",
        )

    if resp.status_code in (401, 403):
        detail = "Authentication rejected."
        try:
            detail = (resp.json() or {}).get("message", detail)
        except Exception:
            pass
        raise HTTPException(status_code=resp.status_code, detail=detail)

    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Account verification failed.",
    )


def get_current_user(authorization: Optional[str] = Header(None)) -> Dict[str, Any]:
    """FastAPI dependency that verifies a Bearer JWT token and live account state."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token required.",
        )

    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token required.",
        )

    try:
        secret = _get_jwt_secret()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=str(exc),
        )

    try:
        payload = jwt.decode(token, secret, algorithms=["HS256"])
        if not payload.get("email"):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid authentication token payload.",
            )
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Please log in again.",
        )
    except jwt.InvalidTokenError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
        )

    return _verify_live_account(token)
