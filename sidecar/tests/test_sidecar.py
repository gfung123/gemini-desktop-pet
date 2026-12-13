from __future__ import annotations

import sqlite3
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from sidecar.app import create_app
from sidecar.chat_backend import GeminiChatBackend
from sidecar.cookies import CookieBundle, find_firefox_cookie_status, load_firefox_cookies
from sidecar.emotion import parse_emotion_reply


def _create_cookies_db(db_path: Path, rows: list[tuple[str, str, str, str, int]]) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            """
            CREATE TABLE moz_cookies (
                name TEXT,
                value TEXT,
                host TEXT,
                path TEXT,
                expiry INTEGER
            )
            """
        )
        conn.executemany(
            "INSERT INTO moz_cookies (name, value, host, path, expiry) VALUES (?, ?, ?, ?, ?)",
            rows,
        )
        conn.commit()
    finally:
        conn.close()


def test_parse_emotion_tag_valid_and_fallback() -> None:
    emotion, text = parse_emotion_reply("[emotion:happy] 你好呀！今天過得怎樣？")
    assert emotion == "happy"
    assert text == "你好呀！今天過得怎樣？"

    emotion, text = parse_emotion_reply("  [EMOTION:  Shy ]  嗚…別這樣盯著我看啦")
    assert emotion == "shy"
    assert text == "嗚…別這樣盯著我看啦"

    emotion, text = parse_emotion_reply("[emotion:angry] 哼，我不理你了")
    assert emotion == "default"
    assert text == "哼，我不理你了"

    emotion, text = parse_emotion_reply("沒有標記的一般回覆")
    assert emotion == "default"
    assert text == "沒有標記的一般回覆"

    emotion, text = parse_emotion_reply("```\n[emotion:surprised] 哇！發現星星了！\n```")
    assert emotion == "surprised"
    assert text == "哇！發現星星了！"
    assert "[emotion:" not in text


def test_find_firefox_cookies_standard_and_msstore(tmp_path: Path) -> None:
    now_ms = int(time.time() * 1000)
    future_ms = now_ms + 3_600_000
    past_ms = now_ms - 3_600_000

    appdata = tmp_path / "Roaming"
    localappdata = tmp_path / "Local"

    # Missing Firefox entirely -> missing_firefox
    bundle, err_code = find_firefox_cookie_status(
        appdata_dir=appdata, localappdata_dir=localappdata
    )
    assert bundle is None
    assert err_code == "missing_firefox"

    # Standard profile exists but has only expired cookie -> not_logged_in
    std_db = appdata / "Mozilla" / "Firefox" / "Profiles" / "abc.default-release" / "cookies.sqlite"
    _create_cookies_db(
        std_db,
        [("__Secure-1PSID", "expired_val", ".google.com", "/", past_ms)],
    )
    bundle, err_code = find_firefox_cookie_status(
        appdata_dir=appdata, localappdata_dir=localappdata
    )
    assert bundle is None
    assert err_code == "not_logged_in"

    # MS Store profile has a valid cookie -> detected and returned
    ms_db = (
        localappdata
        / "Packages"
        / "Mozilla.Firefox_n80bbvh6b1yt2"
        / "LocalCache"
        / "Roaming"
        / "Mozilla"
        / "Firefox"
        / "Profiles"
        / "store.default-release"
        / "cookies.sqlite"
    )
    _create_cookies_db(
        ms_db,
        [
            ("__Secure-1PSID", "ms_psid_1234567890", ".google.com", "/", future_ms),
            ("__Secure-1PSIDTS", "ms_psidts_1234567890", ".google.com", "/", future_ms),
            ("NID", "extra_nid", ".google.com", "/", future_ms),
        ],
    )
    bundle, err_code = find_firefox_cookie_status(
        appdata_dir=appdata, localappdata_dir=localappdata
    )
    assert err_code is None
    assert bundle is not None
    assert bundle.secure_1psid == "ms_psid_1234567890"
    assert bundle.secure_1psidts == "ms_psidts_1234567890"
    assert "store.default-release" in bundle.source
    assert load_firefox_cookies(appdata_dir=appdata, localappdata_dir=localappdata) == bundle


class _FakeChatSession:
    def __init__(self, responses: list[object]) -> None:
        self._responses = responses
        self.prompts: list[str] = []

    async def send_message(self, prompt: str, **_kwargs):
        self.prompts.append(prompt)
        nxt = self._responses.pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return SimpleNamespace(text=nxt)


class _FakeClient:
    def __init__(self, responses: list[object]) -> None:
        self.cookies = SimpleNamespace(set=lambda *a, **k: None)
        self.sessions: list[_FakeChatSession] = []
        self._responses = responses
        self.closed = False

    async def init(self, **_kwargs) -> None:
        return None

    async def close(self) -> None:
        self.closed = True

    def start_chat(self, **_kwargs) -> _FakeChatSession:
        sess = _FakeChatSession(self._responses)
        self.sessions.append(sess)
        return sess


def test_sidecar_auth_middleware_rejects_missing_or_wrong_token() -> None:
    backend = GeminiChatBackend(
        cookie_loader=lambda: (None, "not_logged_in"),
        client_factory=lambda bundle: _FakeClient([]),
    )
    app = create_app(token="secret-token", backend=backend)
    with TestClient(app) as client:
        assert client.get("/health").status_code == 401
        assert client.get("/health", headers={"Authorization": "Bearer wrong"}).status_code == 401
        assert client.post("/chat", json={"message": "hi"}).status_code == 401


def test_sidecar_startup_never_crashes_when_cookies_missing() -> None:
    backend = GeminiChatBackend(
        cookie_loader=lambda: (None, "not_logged_in"),
        client_factory=lambda bundle: _FakeClient([]),
    )
    app = create_app(token="tok123", backend=backend)
    headers = {"Authorization": "Bearer tok123"}
    with TestClient(app) as client:
        res = client.get("/health", headers=headers)
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "ok"
        assert data["ready"] is False
        assert data["error_code"] == "not_logged_in"


def test_sidecar_chat_multi_turn_and_auto_reload_on_expiry() -> None:
    bundle = CookieBundle(
        secure_1psid="psid_ok_1234567890",
        secure_1psidts="psidts_ok_1234567890",
        source="firefox-sqlite:test",
    )
    created_clients: list[_FakeClient] = []
    call_plans = [
        [
            "[emotion:happy] 哈囉！我是 Gemini～",
            "[emotion:amused] 當然記得你剛剛打過招呼呀！",
            RuntimeError("AuthError: expired cookie __Secure-1PSID"),
        ],
        [
            "[emotion:shy] 重新連上線囉！",
            RuntimeError("AuthError: invalid cookie"),
        ],
        [
            RuntimeError("AuthError: still expired"),
        ],
    ]

    def make_client(_bundle: CookieBundle) -> _FakeClient:
        c = _FakeClient(call_plans.pop(0))
        created_clients.append(c)
        return c

    backend = GeminiChatBackend(
        cookie_loader=lambda: (bundle, None),
        client_factory=make_client,
    )
    app = create_app(token="tok-chat", backend=backend)
    headers = {"Authorization": "Bearer tok-chat"}

    with TestClient(app) as client:
        # Turn 1 includes system prompt
        r1 = client.post(
            "/chat",
            headers=headers,
            json={"message": "你好", "system_prompt": "你是星芒貓耳小夥伴"},
        )
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["emotion"] == "happy"
        assert d1["reply"] == "哈囉！我是 Gemini～"
        assert d1["session_turns"] == 1
        assert "你是星芒貓耳小夥伴" in created_clients[0].sessions[0].prompts[0]

        # Turn 2 reuses same session without repeating system prompt
        r2 = client.post(
            "/chat",
            headers=headers,
            json={"message": "你記得我嗎？", "system_prompt": "你是星芒貓耳小夥伴"},
        )
        assert r2.status_code == 200
        d2 = r2.json()
        assert d2["emotion"] == "amused"
        assert d2["session_turns"] == 2
        assert len(created_clients[0].sessions) == 1
        assert created_clients[0].sessions[0].prompts[1] == "你記得我嗎？"

        # Turn 3 triggers cookie expiry -> auto reload + single retry succeeds
        r3 = client.post(
            "/chat",
            headers=headers,
            json={"message": "還在嗎？", "system_prompt": "你是星芒貓耳小夥伴"},
        )
        assert r3.status_code == 200
        d3 = r3.json()
        assert d3["emotion"] == "shy"
        assert d3["reply"] == "重新連上線囉！"
        assert len(created_clients) == 2

        # Turn 4 fails both initial and reloaded retry -> 401 auth_required
        r4 = client.post(
            "/chat",
            headers=headers,
            json={"message": "再試一次"},
        )
        assert r4.status_code == 401
        assert r4.json()["error_code"] == "auth_required"
