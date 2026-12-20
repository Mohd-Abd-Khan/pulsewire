from __future__ import annotations

import json
import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.api.routes import router
from app.config import AISettings, get_settings
from app.container import AIServiceContainer, build_service_container


def _configure_logging(level_name: str) -> logging.Logger:
    logger = logging.getLogger("pulsewire.ai")
    if not logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(message)s"))
        logger.addHandler(handler)
    logger.setLevel(getattr(logging, level_name.upper(), logging.INFO))
    return logger


def create_app(
    settings: AISettings | None = None,
    container: AIServiceContainer | None = None,
) -> FastAPI:
    active_settings = settings or get_settings()
    active_container = container or build_service_container(active_settings)
    logger = _configure_logging(active_settings.log_level)

    app = FastAPI(
        title="PulseWire AI + RAG Internal Service",
        version="1.0.0",
        docs_url=None if active_settings.environment == "production" else "/docs",
        redoc_url=None,
    )
    app.state.container = active_container

    # Override dependency resolution so tests injecting custom settings work cleanly
    app.dependency_overrides[get_settings] = lambda: active_settings

    @app.middleware("http")
    async def structured_request_logging(request: Request, call_next):
        request_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
        start = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            duration_ms = round((time.perf_counter() - start) * 1000, 2)
            logger.exception(
                json.dumps(
                    {
                        "event": "ai_request_error",
                        "requestId": request_id,
                        "method": request.method,
                        "path": request.url.path,
                        "durationMs": duration_ms,
                    }
                )
            )
            return JSONResponse(
                status_code=500,
                content={"detail": "Internal AI service error."},
                headers={"X-Request-ID": request_id},
            )

        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        if active_settings.environment != "test":
            logger.info(
                json.dumps(
                    {
                        "event": "ai_request",
                        "requestId": request_id,
                        "method": request.method,
                        "path": request.url.path,
                        "statusCode": response.status_code,
                        "durationMs": duration_ms,
                    }
                )
            )
        response.headers["X-Request-ID"] = request_id
        return response

    app.include_router(router)
    return app


app = create_app()
