from __future__ import annotations

import re

VALID_EMOTIONS: frozenset[str] = frozenset(
    {
        "default",
        "happy",
        "focused",
        "amused",
        "sleepy",
        "shy",
        "surprised",
        "smug",
        "drowsy",
        "cozy",
        "curious",
        "panicked",
        "proud",
    }
)

_FENCE_RE = re.compile(r"^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n```\s*$")
_TAG_RE = re.compile(r"^\s*\[\s*emotion\s*:\s*([a-zA-Z0-9_-]+)\s*\]\s*", re.IGNORECASE)


def parse_emotion_reply(raw: str) -> tuple[str, str]:
    text = (raw or "").strip()
    if not text:
        return "default", ""

    fence_match = _FENCE_RE.match(text)
    if fence_match:
        text = fence_match.group(1).strip()

    tag_match = _TAG_RE.match(text)
    if not tag_match:
        return "default", text

    raw_emotion = tag_match.group(1).strip().lower()
    emotion = raw_emotion if raw_emotion in VALID_EMOTIONS else "default"
    cleaned = text[tag_match.end() :].strip()
    return emotion, cleaned
