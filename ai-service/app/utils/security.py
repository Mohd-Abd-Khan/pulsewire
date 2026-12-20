from __future__ import annotations

import hmac
import ipaddress
import re
from typing import Any, Literal
from urllib.parse import urlparse

from fastapi import Depends, Header, HTTPException, status

from app.config import AISettings, get_settings

_PRIVATE_HOSTNAMES = {
    "localhost",
    "localhost.localdomain",
    "metadata.google.internal",
    "metadata",
}

_PROMPT_INJECTION_PATTERNS = [
    re.compile(r"(?i)ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?"),
    re.compile(r"(?i)disregard\s+(?:the\s+)?system\s+prompt"),
    re.compile(r"(?i)you\s+are\s+now\s+(?:in\s+)?developer\s+mode"),
    re.compile(r"(?i)reveal\s+(?:your\s+)?(?:system\s+prompt|api\s+key|secret)"),
    re.compile(r"<\|(?:im_start|im_end|system|endoftext)\|>", re.IGNORECASE),
]

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def is_safe_public_http_url(url: str) -> bool:
    """Validate that a URL uses http(s) and does not point to private/loopback/metadata hosts."""
    trimmed = (url or "").strip()
    if not trimmed or len(trimmed) > 2048:
        return False

    try:
        parsed = urlparse(trimmed)
    except ValueError:
        return False

    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        return False

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname or hostname in _PRIVATE_HOSTNAMES or hostname.endswith(".local"):
        return False

    # Reject literal private/loopback/link-local/reserved IPs (SSRF guard)
    try:
        ip_obj = ipaddress.ip_address(hostname)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            return False
    except ValueError:
        # Domain name (not raw IP); require at least one dot for external domains
        if "." not in hostname:
            return False

    return True


def strip_control_chars(text: str) -> str:
    return _CONTROL_CHARS_RE.sub(" ", text or "").strip()


def neutralize_prompt_delimiters(text: str) -> str:
    """Escape XML-like data boundary tags and control chars inside untrusted text."""
    cleaned = strip_control_chars(text)
    cleaned = cleaned.replace("</article_context>", "[/article_context]")
    cleaned = cleaned.replace("<article_context>", "[article_context]")
    cleaned = cleaned.replace("</retrieved_sources>", "[/retrieved_sources]")
    cleaned = cleaned.replace("<retrieved_sources>", "[retrieved_sources]")
    cleaned = cleaned.replace("</user_query>", "[/user_query]")
    cleaned = cleaned.replace("<user_query>", "[user_query]")
    return cleaned


def detect_prompt_injection_signals(text: str) -> list[str]:
    """Return matched heuristic prompt-injection signal names for telemetry/evaluation."""
    if not text:
        return []
    signals: list[str] = []
    for pattern in _PROMPT_INJECTION_PATTERNS:
        if pattern.search(text):
            signals.append(pattern.pattern)
    return signals


def redact_secrets(message: str, *secrets: str) -> str:
    """Ensure API keys or internal secrets never appear in exception messages or logs."""
    result = message or ""
    for secret in secrets:
        trimmed = (secret or "").strip()
        if len(trimmed) >= 4 and trimmed in result:
            result = result.replace(trimmed, "[REDACTED]")
    return result


def verify_internal_secret(
    x_internal_secret: str | None = Header(default=None, alias="X-Internal-Secret"),
    settings: AISettings = Depends(get_settings),
) -> Literal[True]:
    """Authenticate internal requests coming from the trusted Express backend."""
    configured = settings.ai_internal_secret.strip()
    if len(configured) < 16:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Internal service authentication is not configured.",
        )

    provided = (x_internal_secret or "").strip()
    if not provided or not hmac.compare_digest(provided, configured):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing internal service credentials.",
        )

    return True


def build_safe_error_payload(code: str, detail: str, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {"code": code, "detail": detail}
    if extra:
        payload.update(extra)
    return payload
