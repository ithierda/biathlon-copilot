"""Parsing helpers for IBU API string fields (times, ranks, shooting strings)."""

from __future__ import annotations

from dataclasses import dataclass


def parse_time(value: str | None) -> float | None:
    """'1:11:17.9' / '20:11.9' / '44.9' / '+5:25.8' / '0.0' -> seconds. None if not a time."""
    if value is None:
        return None
    s = str(value).strip().lstrip("+")
    if not s or not s[0].isdigit():
        return None
    try:
        parts = [float(p) for p in s.split(":")]
    except ValueError:
        return None
    seconds = 0.0
    for p in parts:
        seconds = seconds * 60 + p
    return round(seconds, 1)


def parse_rank(value: str | int | None) -> int | None:
    """'1' / '=17' -> int. Ties are prefixed with '='."""
    if value is None:
        return None
    s = str(value).strip().lstrip("=")
    return int(s) if s.isdigit() else None


@dataclass(frozen=True)
class Bout:
    """One shooting stage: misses for individual races, penalties+spares for relays."""

    index: int  # 1-based
    position: str | None  # 'P' (prone) or 'S' (standing)
    misses: int  # targets missed with the first 5 rounds
    penalties: int  # penalty loops (relays: targets still standing after spares)
    spares: int | None  # relays only: spare rounds used


def parse_shootings(value: str | None, positions: str | None, relay: bool) -> list[Bout]:
    """Parse 'Shootings' into bouts.

    Individual races: '1+0+2+0' -> misses per bout (each miss = one penalty).
    Relays: '0+1 0+3' -> per bout 'penalties+spares'. With 5 targets and up to
    3 spares, first-5-rounds misses = penalties + spares.
    """
    if not value:
        return []
    pos = positions or ""
    out: list[Bout] = []
    if relay:
        for i, tok in enumerate(value.split(), start=1):
            pen, spa = (int(x) for x in tok.split("+"))
            out.append(Bout(i, pos[i - 1] if i <= len(pos) else None, pen + spa, pen, spa))
    else:
        for i, tok in enumerate(value.split("+"), start=1):
            if not tok.strip().isdigit():
                continue
            m = int(tok)
            out.append(Bout(i, pos[i - 1] if i <= len(pos) else None, m, m, None))
    return out
