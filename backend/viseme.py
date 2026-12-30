"""Lightweight grapheme/phoneme-to-viseme mapper for real-time lip sync."""

import re
from typing import TypedDict


class VisemeCue(TypedDict):
    timeMs: float
    durationMs: float
    viseme: str
    weight: float


# Oculus/ARKit-compatible viseme buckets
_DIGRAPHS: dict[str, str] = {
    "th": "TH",
    "sh": "CH",
    "ch": "CH",
    "ph": "FF",
    "wh": "U",
    "oo": "U",
    "ee": "I",
    "ea": "I",
    "ai": "E",
    "ay": "E",
    "ou": "O",
    "ow": "O",
    "au": "aa",
    "aw": "aa",
}

_CHARS: dict[str, str] = {
    "a": "aa",
    "e": "E",
    "i": "I",
    "y": "I",
    "o": "O",
    "u": "U",
    "p": "PP",
    "b": "PP",
    "m": "PP",
    "f": "FF",
    "v": "FF",
    "s": "SS",
    "z": "SS",
    "c": "SS",
    "t": "DD",
    "d": "DD",
    "n": "nn",
    "l": "nn",
    "r": "RR",
    "k": "kk",
    "g": "kk",
    "q": "kk",
    "j": "CH",
    "w": "U",
    "h": "aa",
    "x": "SS",
}

_VOWELS = {"aa", "E", "I", "O", "U"}


def word_to_visemes(word: str) -> list[str]:
    cleaned = re.sub(r"[^a-z]", "", word.lower())
    if not cleaned:
        return []

    visemes: list[str] = []
    i = 0
    n = len(cleaned)
    while i < n:
        if i + 1 < n and cleaned[i : i + 2] in _DIGRAPHS:
            v = _DIGRAPHS[cleaned[i : i + 2]]
            i += 2
        else:
            v = _CHARS.get(cleaned[i], "sil")
            i += 1
        if v != "sil" and (not visemes or visemes[-1] != v):
            visemes.append(v)
    return visemes


def build_viseme_timeline(
    word_boundaries: list[dict],
) -> list[VisemeCue]:
    """Convert edge-tts WordBoundary events into timed viseme cues."""
    cues: list[VisemeCue] = []
    for wb in word_boundaries:
        start_ms = float(wb["offset_ms"])
        dur_ms = max(float(wb["duration_ms"]), 40.0)
        visemes = word_to_visemes(wb["text"])
        if not visemes:
            continue

        step = dur_ms / len(visemes)
        for idx, viseme in enumerate(visemes):
            cues.append(
                {
                    "timeMs": round(start_ms + idx * step, 1),
                    "durationMs": round(step, 1),
                    "viseme": viseme,
                    "weight": 0.92 if viseme in _VOWELS else 0.72,
                }
            )
    return cues
