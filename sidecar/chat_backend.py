from __future__ import annotations

import asyncio
import os
import sys
import tempfile
from pathlib import Path
from typing import Any, Callable

from sidecar.cookies import CookieBundle, find_firefox_cookie_status
from sidecar.emotion import parse_emotion_reply


class AuthRequiredError(RuntimeError):
    def __init__(self, message: str, error_code: str = "auth_required") -> None:
        super().__init__(message)
        self.error_code = error_code


def _disable_redundant_browser_scan() -> None:
    gat_mod = sys.modules.get("gemini_webapi.utils.get_access_token")
    if gat_mod is not None and hasattr(gat_mod, "load_browser_cookies"):
        gat_mod.load_browser_cookies = lambda *a, **kw: {}


def _is_auth_error(exc: Exception) -> bool:
    name = type(exc).__name__.lower()
    msg = str(exc).lower()
    keywords = ("auth", "cookie", "1psid", "login", "unauthorized", "401", "expired", "snlm0e")
    return any(k in name or k in msg for k in keywords)


def _default_client_factory(bundle: CookieBundle) -> Any:
    from gemini_webapi import GeminiClient

    _disable_redundant_browser_scan()
    client = GeminiClient(bundle.secure_1psid, bundle.secure_1psidts)
    for name, val, host, path in bundle.extra_cookies:
        try:
            client.cookies.set(name, val, domain=host, path=path, secure=True)
        except Exception:
            pass
    return client


def _purge_cached_cookies(cache_dir: Path) -> None:
    if not cache_dir.exists():
        return
    for f in cache_dir.glob(".cached_cookies_*.json"):
        try:
            f.unlink()
        except OSError:
            pass


class GeminiChatBackend:
    def __init__(
        self,
        cookie_loader: Callable[[], tuple[CookieBundle | None, str | None]] | None = None,
        client_factory: Callable[[CookieBundle], Any] | None = None,
        cookie_cache_dir: Path | None = None,
        model_name: str = "",
        timeout_sec: int = 90,
    ) -> None:
        self._cookie_loader = cookie_loader or find_firefox_cookie_status
        self._client_factory = client_factory or _default_client_factory
        self._cookie_cache_dir = (
            cookie_cache_dir or Path(tempfile.gettempdir()) / "gemini-pet-cookies"
        )
        self._model_name = model_name
        self._timeout_sec = timeout_sec
        self._lock = asyncio.Lock()
        self._client: Any = None
        self._chat: Any = None
        self._bundle: CookieBundle | None = None
        self._initializing: bool = False
        self._error_code: str | None = "starting"
        self._error: str | None = "正在偵測本機 Firefox 的 Gemini 登入狀態…"
        self._session_turns: int = 0

    async def init(self) -> dict[str, Any]:
        self._initializing = True
        try:
            async with self._lock:
                await self._init_unlocked(purge_cache=True)
                return self.status()
        finally:
            self._initializing = False

    async def _close_client_unlocked(self) -> None:
        if self._client is not None:
            try:
                await self._client.close()
            except Exception:
                pass
        self._client = None
        self._chat = None
        self._session_turns = 0

    async def _init_unlocked(self, purge_cache: bool = False) -> None:
        await self._close_client_unlocked()
        self._cookie_cache_dir.mkdir(parents=True, exist_ok=True)
        if purge_cache:
            _purge_cached_cookies(self._cookie_cache_dir)
        os.environ["GEMINI_COOKIE_PATH"] = str(self._cookie_cache_dir)

        bundle, err_code = self._cookie_loader()
        if bundle is None:
            self._bundle = None
            self._error_code = err_code or "not_logged_in"
            self._error = (
                "找不到 Firefox 設定檔，請先安裝並在 Firefox 登入 gemini.google.com。"
                if self._error_code == "missing_firefox"
                else "尚未在 Firefox 偵測到 Gemini 登入狀態，請先用 Firefox 開啟並登入 gemini.google.com。"
            )
            return

        try:
            client = self._client_factory(bundle)
            await asyncio.wait_for(
                client.init(
                    timeout=45,
                    auto_close=False,
                    close_delay=300,
                    auto_refresh=True,
                ),
                timeout=60,
            )
            # Reject unauthenticated Guest fallback sessions from gemini_webapi 2.x
            check_status = getattr(client, "_check_account_status", None)
            if callable(check_status) and not check_status():
                try:
                    await client.close()
                except Exception:
                    pass
                self._bundle = bundle
                self._error_code = "not_logged_in"
                self._error = "Firefox 的 Gemini 登入已失效，請在 Firefox 重新登入 gemini.google.com。"
                return
        except Exception as exc:
            self._bundle = bundle
            self._error_code = "init_failed"
            if isinstance(exc, (TimeoutError, asyncio.TimeoutError)):
                detail = "連線逾時（請確認網路與 Firefox 已登入 gemini.google.com）"
            else:
                detail = str(exc).strip() or type(exc).__name__
            self._error = f"Gemini 連線初始化失敗：{detail}"
            return

        self._bundle = bundle
        self._client = client
        self._chat = None
        self._session_turns = 0
        self._error_code = None
        self._error = None

    async def reload(self) -> dict[str, Any]:
        async with self._lock:
            await self._init_unlocked(purge_cache=True)
            return self.status()

    async def reset(self) -> None:
        async with self._lock:
            self._chat = None
            self._session_turns = 0

    async def close(self) -> None:
        async with self._lock:
            await self._close_client_unlocked()

    def status(self) -> dict[str, Any]:
        if self._initializing and self._client is None:
            return {
                "status": "ok",
                "ready": False,
                "cookie_source": self._bundle.source if self._bundle else None,
                "error_code": "starting",
                "error": "正在偵測本機 Firefox 的 Gemini 登入狀態…",
                "model": self._model_name or "gemini-web-default",
            }
        return {
            "status": "ok",
            "ready": self._client is not None,
            "cookie_source": self._bundle.source if self._bundle else None,
            "error_code": self._error_code,
            "error": self._error,
            "model": self._model_name or "gemini-web-default",
        }

    async def _send_once_unlocked(
        self, message: str, system_prompt: str | None
    ) -> tuple[str, str, str, int]:
        if self._client is None:
            await self._init_unlocked(purge_cache=False)
        if self._client is None:
            raise AuthRequiredError(
                self._error or "尚未登入 Firefox Gemini",
                error_code="auth_required",
            )

        is_first_turn = self._chat is None
        if is_first_turn:
            kwargs: dict[str, Any] = {}
            if self._model_name:
                kwargs["model"] = self._model_name
            self._chat = self._client.start_chat(**kwargs)
            self._session_turns = 0

        prompt = message
        if is_first_turn and system_prompt and system_prompt.strip():
            prompt = f"[System Instructions]\n{system_prompt.strip()}\n\n[User]\n{message}"

        response = await asyncio.wait_for(
            self._chat.send_message(prompt),
            timeout=self._timeout_sec,
        )
        raw_reply = (getattr(response, "text", "") or "").strip()
        emotion, reply = parse_emotion_reply(raw_reply)
        self._session_turns += 1
        return reply, emotion, raw_reply, self._session_turns

    async def chat(self, message: str, system_prompt: str | None = None) -> dict[str, Any]:
        async with self._lock:
            try:
                reply, emotion, raw_reply, turns = await self._send_once_unlocked(
                    message, system_prompt
                )
            except AuthRequiredError:
                raise
            except Exception as exc:
                if not _is_auth_error(exc):
                    raise
                # Auth/cookie expired mid-session: purge stale cache, reload Firefox cookies once, and retry
                await self._init_unlocked(purge_cache=True)
                if self._client is None:
                    raise AuthRequiredError(
                        self._error or "Firefox Gemini 登入已過期，請重新登入後再試。",
                        error_code="auth_required",
                    ) from exc
                try:
                    reply, emotion, raw_reply, turns = await self._send_once_unlocked(
                        message, system_prompt
                    )
                except Exception as retry_exc:
                    self._error_code = "not_logged_in"
                    self._error = "Firefox Gemini 登入已失效，請在 Firefox 重新開啟 gemini.google.com。"
                    await self._close_client_unlocked()
                    raise AuthRequiredError(
                        self._error,
                        error_code="auth_required",
                    ) from retry_exc

            return {
                "reply": reply,
                "emotion": emotion,
                "raw_reply": raw_reply,
                "session_turns": turns,
            }
