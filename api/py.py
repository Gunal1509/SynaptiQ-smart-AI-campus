import os
import sys
from pathlib import Path
from urllib.parse import parse_qsl, urlencode

BACKEND_DIR = str(Path(__file__).resolve().parent.parent / "backend")
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

os.environ.setdefault("USE_LIGHTWEIGHT_EMBEDDINGS", "true")
os.environ.setdefault("LLM_PROVIDER", "groq")

from main import app as fastapi_app  # noqa: E402


class VercelPathPrefixMiddleware:
    """Restore rewritten /api/py/... path and clean query_string before dispatching to FastAPI."""

    def __init__(self, inner_app):
        self.inner_app = inner_app

    async def __call__(self, scope, receive, send):
        if scope.get("type") == "http":
            raw_qs = scope.get("query_string", b"").decode("utf-8", errors="ignore")
            pairs = parse_qsl(raw_qs, keep_blank_values=True)
            path_override = None
            kept_pairs = []
            for k, v in pairs:
                if k == "__path" and path_override is None:
                    path_override = v
                else:
                    kept_pairs.append((k, v))

            scope = dict(scope)
            if path_override is not None:
                scope["path"] = "/" + path_override.lstrip("/")
                scope["raw_path"] = scope["path"].encode("utf-8")
                scope["query_string"] = urlencode(kept_pairs).encode("utf-8")
            else:
                orig_path = scope.get("path", "/")
                if orig_path.startswith("/api/py"):
                    new_path = orig_path[len("/api/py"):] or "/"
                    scope["path"] = new_path
                    scope["raw_path"] = new_path.encode("utf-8")

        await self.inner_app(scope, receive, send)


app = VercelPathPrefixMiddleware(fastapi_app)
