from __future__ import annotations

import asyncio
import json
from typing import Any, Protocol

from app.utils.security import redact_secrets


class GeminiError(Exception):
    """Base error for Gemini client failures."""


class GeminiConfigError(GeminiError):
    """Raised when GEMINI_API_KEY is missing."""


class GeminiTimeoutError(GeminiError):
    """Raised when Gemini request times out."""


class GeminiRateLimitError(GeminiError):
    """Raised when Gemini quota/rate limits are hit."""


class GeminiUnavailableError(GeminiError):
    """Raised for transient Gemini API failures or malformed outputs."""


class GeminiBackend(Protocol):
    @property
    def is_configured(self) -> bool: ...

    @property
    def model_name(self) -> str: ...

    async def generate_text(
        self,
        *,
        system_instruction: str,
        user_prompt: str,
        temperature: float | None = None,
        max_output_tokens: int | None = None,
        response_mime_type: str | None = None,
    ) -> str: ...

    async def generate_json(
        self,
        *,
        system_instruction: str,
        user_prompt: str,
        temperature: float | None = None,
        max_output_tokens: int | None = None,
    ) -> dict[str, Any]: ...


class GoogleGeminiService:
    """Official google-genai SDK wrapper with timeouts, bounded retries, and secret redaction."""

    def __init__(
        self,
        api_key: str,
        model_name: str = "gemini-3.5-flash-lite",
        temperature: float = 0.2,
        max_output_tokens: int = 700,
        timeout_seconds: float = 20.0,
        max_retries: int = 1,
    ) -> None:
        self._api_key = (api_key or "").strip()
        self._model_name = model_name
        self._temperature = temperature
        self._max_output_tokens = max_output_tokens
        self._timeout_seconds = timeout_seconds
        self._max_retries = max_retries
        self._client: Any | None = None

    @property
    def is_configured(self) -> bool:
        return len(self._api_key) > 0

    @property
    def model_name(self) -> str:
        return self._model_name

    def _get_client(self):
        if not self.is_configured:
            raise GeminiConfigError(
                "Gemini API key is not configured on the AI service."
            )
        if self._client is None:
            from google import genai
            from google.genai import types

            timeout_ms = max(1000, int(self._timeout_seconds * 1000))
            self._client = genai.Client(
                api_key=self._api_key,
                http_options=types.HttpOptions(timeout=timeout_ms),
            )
        return self._client

    def _call_sync(
        self,
        *,
        system_instruction: str,
        user_prompt: str,
        temperature: float,
        max_output_tokens: int,
        response_mime_type: str | None,
    ) -> str:
        from google.genai import types

        client = self._get_client()
        config_kwargs: dict[str, Any] = {
            "system_instruction": system_instruction,
            "temperature": temperature,
            "max_output_tokens": max_output_tokens,
        }
        if response_mime_type:
            config_kwargs["response_mime_type"] = response_mime_type

        response = client.models.generate_content(
            model=self._model_name,
            contents=user_prompt,
            config=types.GenerateContentConfig(**config_kwargs),
        )
        text = getattr(response, "text", None)
        if not isinstance(text, str) or not text.strip():
            raise GeminiUnavailableError("Gemini returned an empty response.")
        return text.strip()

    async def generate_text(
        self,
        *,
        system_instruction: str,
        user_prompt: str,
        temperature: float | None = None,
        max_output_tokens: int | None = None,
        response_mime_type: str | None = None,
    ) -> str:
        if not self.is_configured:
            raise GeminiConfigError(
                "Gemini API key is not configured on the AI service."
            )

        temp = self._temperature if temperature is None else temperature
        tokens = self._max_output_tokens if max_output_tokens is None else max_output_tokens
        last_error: Exception | None = None

        for attempt in range(self._max_retries + 1):
            try:
                return await asyncio.wait_for(
                    asyncio.to_thread(
                        self._call_sync,
                        system_instruction=system_instruction,
                        user_prompt=user_prompt,
                        temperature=temp,
                        max_output_tokens=tokens,
                        response_mime_type=response_mime_type,
                    ),
                    timeout=self._timeout_seconds + 1.0,
                )
            except asyncio.TimeoutError as exc:
                last_error = GeminiTimeoutError(
                    f"Gemini generation timed out after {self._timeout_seconds:.1f}s."
                )
            except GeminiError as exc:
                last_error = exc
            except Exception as exc:
                safe_msg = redact_secrets(str(exc), self._api_key)
                lowered = safe_msg.lower()
                if "429" in lowered or "quota" in lowered or "rate limit" in lowered:
                    last_error = GeminiRateLimitError(
                        "Gemini API rate limit or quota exceeded."
                    )
                elif "timeout" in lowered or "timed out" in lowered:
                    last_error = GeminiTimeoutError("Gemini request timed out.")
                else:
                    last_error = GeminiUnavailableError(
                        f"Gemini upstream request failed: {safe_msg[:180]}"
                    )

            # Do not retry deterministic config or quota/rate-limit errors
            if isinstance(last_error, (GeminiConfigError, GeminiRateLimitError)):
                break
            if attempt < self._max_retries:
                await asyncio.sleep(0.25 * (attempt + 1))

        assert last_error is not None
        raise last_error

    async def generate_json(
        self,
        *,
        system_instruction: str,
        user_prompt: str,
        temperature: float | None = None,
        max_output_tokens: int | None = None,
    ) -> dict[str, Any]:
        raw = await self.generate_text(
            system_instruction=system_instruction,
            user_prompt=user_prompt,
            temperature=temperature,
            max_output_tokens=max_output_tokens,
            response_mime_type="application/json",
        )
        cleaned = raw.strip()
        if cleaned.startswith("```"):
            lines = cleaned.splitlines()
            if len(lines) >= 3:
                cleaned = "\n".join(lines[1:-1]).strip()

        try:
            parsed = json.loads(cleaned)
        except json.JSONDecodeError as exc:
            raise GeminiUnavailableError("Gemini returned invalid JSON output.") from exc

        if not isinstance(parsed, dict):
            raise GeminiUnavailableError("Gemini JSON output was not an object.")
        return parsed
