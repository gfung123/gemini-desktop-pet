from __future__ import annotations

import asyncio
import contextlib
import hmac
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from sidecar.chat_backend import AuthRequiredError, GeminiChatBackend


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=8000)
    system_prompt: str | None = Field(default=None, max_length=4000)


def create_app(
    token: str,
    backend: GeminiChatBackend | None = None,
) -> FastAPI:
    active_backend = backend if backend is not None else GeminiChatBackend()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        async def _bg_init() -> None:
            try:
                await active_backend.init()
            except Exception:
                pass

        init_task = asyncio.create_task(_bg_init())
        # Yield control once so instant local failures/successes populate status before first request
        await asyncio.sleep(0)
        try:
            yield
        finally:
            init_task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await init_task
            await active_backend.close()

    app = FastAPI(title="Gemini Pet Sidecar", lifespan=lifespan)

    def verify_auth(authorization: str | None = Header(default=None)) -> None:
        if not token:
            return
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(status_code=401, detail="Missing Bearer token")
        provided = authorization.split(" ", 1)[1].strip()
        if not hmac.compare_digest(provided, token):
            raise HTTPException(status_code=401, detail="Invalid Bearer token")

    @app.get("/health")
    async def health(_: None = Depends(verify_auth)) -> dict[str, Any]:
        return active_backend.status()

    @app.post("/reload-cookies")
    async def reload_cookies(_: None = Depends(verify_auth)) -> dict[str, Any]:
        return await active_backend.reload()

    @app.post("/reset")
    async def reset_chat(_: None = Depends(verify_auth)) -> dict[str, Any]:
        await active_backend.reset()
        return {"ok": True}

    @app.post("/chat")
    async def chat(
        req: ChatRequest,
        _: None = Depends(verify_auth),
    ) -> Any:
        try:
            return await active_backend.chat(req.message, req.system_prompt)
        except AuthRequiredError as exc:
            return JSONResponse(
                status_code=401,
                content={"error_code": exc.error_code, "detail": str(exc)},
            )
        except Exception as exc:
            return JSONResponse(
                status_code=502,
                content={"error_code": "upstream_error", "detail": str(exc)},
            )

    return app
