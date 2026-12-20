"""Match a spoken name to a closed list of choices by meaning (Gemini embeddings)."""
from __future__ import annotations

import logging
import os

import numpy as np
from google import genai
from google.genai import types

logger = logging.getLogger(__name__)

EMBED_MODEL = (os.getenv("GEMINI_EMBED_MODEL") or "gemini-embedding-001").strip()
ACCEPT = float(os.getenv("EMBED_ACCEPT", "0.85"))  # accept silently
ASK = float(os.getenv("EMBED_ASK", "0.70"))        # ask "did you mean...?"
MARGIN = 0.03                                      # best must beat 2nd by this

_cache: dict[str, np.ndarray] = {}


def _embed(texts: list[str]) -> list[np.ndarray]:
    if len(_cache) > 5000:
        _cache.clear()
    missing = [t for t in dict.fromkeys(texts) if t not in _cache]
    if missing:
        client = genai.Client(
            api_key=os.getenv("GEMINI_API_KEY"),
            http_options=types.HttpOptions(timeout=15000),
        )
        for i in range(0, len(missing), 100):
            batch = missing[i : i + 100]
            r = client.models.embed_content(
                model=EMBED_MODEL,
                contents=batch,
                config=types.EmbedContentConfig(task_type="SEMANTIC_SIMILARITY"),
            )
            for text, e in zip(batch, r.embeddings):
                v = np.array(e.values, dtype=np.float32)
                _cache[text] = v / (np.linalg.norm(v) or 1.0)
    return [_cache[t] for t in texts]


def match_choice(
    spoken: str, choices: list[tuple[str, list[str]]]
) -> tuple[str, str | None, list[str]]:
    """choices = [(value, [names...])]. Returns (status, value, options).
    status: "match" | "close" | "none"."""
    try:
        labels = [(v, n) for v, names in choices for n in names if n]
        if not labels:
            return "none", None, []
        vecs = _embed([n for _, n in labels] + [spoken])
        q, mat = vecs[-1], np.vstack(vecs[:-1])
        sims = mat @ q  # vectors are unit length, so this is cosine similarity

        best: dict[str, float] = {}
        for (value, _), s in zip(labels, sims):
            best[value] = max(best.get(value, -1.0), float(s))
        ranked = sorted(best.items(), key=lambda kv: kv[1], reverse=True)

        top_v, top_s = ranked[0]
        second_s = ranked[1][1] if len(ranked) > 1 else -1.0
        display = {v: names[0] if names else v for v, names in choices}

        if top_s >= ACCEPT and top_s - second_s >= MARGIN:
            return "match", top_v, []
        if top_s >= ASK:
            return "close", None, [display[v] for v, s in ranked[:3] if s >= ASK]
        return "none", None, []
    except Exception:
        logger.warning("Embedding match failed; treating as no match.", exc_info=True)
        return "none", None, []
