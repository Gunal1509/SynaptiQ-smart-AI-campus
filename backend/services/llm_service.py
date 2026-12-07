import os
import logging
from typing import Any, Dict, List, Optional, Tuple
import requests
from groq import Groq

logger = logging.getLogger(__name__)


class LLMService:
    """
    Unified LLM inference client prioritizing free local Ollama models
    with optional Groq Cloud fallback when LLM_PROVIDER=auto or groq.
    """

    def __init__(self) -> None:
        self.provider = os.getenv("LLM_PROVIDER", "ollama").strip().lower() or "ollama"
        self.ollama_base_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").strip().rstrip("/")
        self.ollama_model = os.getenv("OLLAMA_MODEL", "llama3.2").strip() or "llama3.2"
        self.ollama_timeout = int(os.getenv("OLLAMA_TIMEOUT", "120"))
        self.groq_model = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b").strip()

    def _get_groq_client(self) -> Optional[Groq]:
        api_key = os.getenv("GROQ_API_KEY", "").strip()
        if not api_key or api_key == "gsk_your_key_here":
            return None
        try:
            return Groq(api_key=api_key)
        except Exception as exc:
            logger.warning(f"Error initializing Groq client: {exc}")
            return None

    def check_ollama_status(self) -> Dict[str, Any]:
        """Inspect local/remote Ollama daemon and list installed models."""
        try:
            resp = requests.get(f"{self.ollama_base_url}/api/tags", timeout=2.5)
            resp.raise_for_status()
            data = resp.json() or {}
            models = [m.get("name", "") for m in data.get("models", []) if m.get("name")]

            active_model = self.ollama_model
            if models and active_model not in models:
                # Match prefix like 'llama3.2' against 'llama3.2:latest'
                prefix_match = next(
                    (m for m in models if m.split(":")[0] == active_model.split(":")[0]),
                    None,
                )
                active_model = prefix_match or models[0]

            return {
                "available": True,
                "base_url": self.ollama_base_url,
                "configured_model": self.ollama_model,
                "active_model": active_model,
                "installed_models": models,
                "model_pulled": len(models) > 0,
                "error": None,
            }
        except Exception as exc:
            return {
                "available": False,
                "base_url": self.ollama_base_url,
                "configured_model": self.ollama_model,
                "active_model": self.ollama_model,
                "installed_models": [],
                "model_pulled": False,
                "error": str(exc),
            }

    def get_status(self) -> Dict[str, Any]:
        """Return overall LLM provider health and active model metadata."""
        ollama = self.check_ollama_status()
        groq_configured = self._get_groq_client() is not None

        if self.provider in ("ollama", "auto") and ollama["available"] and ollama["model_pulled"]:
            return {
                "provider": "ollama",
                "model": ollama["active_model"],
                "online": True,
                "free_local": True,
                "ollama": ollama,
                "groq_configured": groq_configured,
            }

        if self.provider in ("groq", "auto") and groq_configured:
            return {
                "provider": "groq",
                "model": self.groq_model,
                "online": True,
                "free_local": False,
                "ollama": ollama,
                "groq_configured": groq_configured,
            }

        return {
            "provider": self.provider,
            "model": ollama["active_model"] if self.provider == "ollama" else self.groq_model,
            "online": False,
            "free_local": self.provider == "ollama",
            "ollama": ollama,
            "groq_configured": groq_configured,
        }

    def _call_ollama(
        self,
        messages: List[Dict[str, str]],
        max_tokens: int = 800,
        temperature: float = 0.3,
        response_format: Optional[str] = None,
    ) -> Tuple[str, str]:
        ollama = self.check_ollama_status()
        if not ollama["available"]:
            raise ConnectionError(
                f"Ollama server is not reachable at {self.ollama_base_url}. "
                f"Install Ollama and run 'ollama serve' + 'ollama pull {self.ollama_model}'."
            )
        if not ollama["model_pulled"]:
            raise RuntimeError(
                f"Ollama is running, but no models are installed yet. "
                f"Run 'ollama pull {self.ollama_model}' to download a free local model."
            )

        target_model = ollama["active_model"]
        payload: Dict[str, Any] = {
            "model": target_model,
            "messages": messages,
            "stream": False,
            "options": {
                "temperature": temperature,
                "num_predict": max_tokens,
            },
        }
        if response_format == "json":
            payload["format"] = "json"
        resp = requests.post(
            f"{self.ollama_base_url}/api/chat",
            json=payload,
            timeout=self.ollama_timeout,
        )
        resp.raise_for_status()
        body = resp.json() or {}
        content = (body.get("message") or {}).get("content", "").strip()
        if not content:
            raise RuntimeError(f"Ollama model '{target_model}' returned an empty response.")
        return content, target_model

    def _call_groq(
        self,
        messages: List[Dict[str, str]],
        max_tokens: int = 800,
        temperature: float = 0.3,
        response_format: Optional[str] = None,
    ) -> Tuple[str, str]:
        client = self._get_groq_client()
        if not client:
            raise RuntimeError("GROQ_API_KEY is not configured.")

        candidates = []
        for m in [self.groq_model, "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "allam-2-7b"]:
            if m and m not in candidates:
                candidates.append(m)

        last_err: Optional[Exception] = None
        for model_name in candidates:
            kwargs: Dict[str, Any] = {
                "model": model_name,
                "messages": messages,
                "max_tokens": max(max_tokens, 256),
                "temperature": temperature,
            }
            if response_format == "json":
                kwargs["response_format"] = {"type": "json_object"}
            try:
                response = client.chat.completions.create(**kwargs)
                content = (response.choices[0].message.content or "").strip()
                if content:
                    return content, model_name
            except Exception as exc:
                last_err = exc
                msg = str(exc).lower()
                if "model_not_found" in msg or "does not exist" in msg or "404" in msg:
                    logger.warning(f"Groq model '{model_name}' unavailable ({exc}); trying next model.")
                    continue
                raise

        raise RuntimeError(f"No configured Groq chat model returned a response ({last_err}).")

    def chat_completion(
        self,
        messages: List[Dict[str, str]],
        max_tokens: int = 800,
        temperature: float = 0.3,
        response_format: Optional[str] = None,
    ) -> Tuple[str, str, str]:
        """
        Execute chat completion using the configured provider.
        Returns (answer_text, provider_name, model_name).
        """
        if self.provider == "groq":
            text, model = self._call_groq(
                messages, max_tokens=max_tokens, temperature=temperature, response_format=response_format
            )
            return text, "groq", model

        if self.provider == "auto":
            try:
                text, model = self._call_ollama(
                    messages, max_tokens=max_tokens, temperature=temperature, response_format=response_format
                )
                return text, "ollama", model
            except Exception as ollama_err:
                logger.warning(f"Ollama unavailable in auto mode ({ollama_err}); trying Groq fallback.")
                text, model = self._call_groq(
                    messages, max_tokens=max_tokens, temperature=temperature, response_format=response_format
                )
                return text, "groq", model

        # Default: free local Ollama
        text, model = self._call_ollama(
            messages, max_tokens=max_tokens, temperature=temperature, response_format=response_format
        )
        return text, "ollama", model


llm_service = LLMService()
