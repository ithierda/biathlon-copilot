"""Facts the data settles alone, priced from the simulations and settled from the results.

One evaluator serves both: it reads arrays of shape (n, k), n draws of k athletes. The
simulations give n = thousands; the official result is a single "draw" (n = 1). So a bet means
exactly the same thing when it is priced and when it is paid.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

KINDS = ("win", "podium", "top10", "clean", "ahead", "nation_podium", "winner_clean", "margin_under")
MARGIN = 0.08          # the bank's share: odds = (1 - MARGIN) / p
MIN_P, MAX_P = 0.01, 0.97
MIN_ODDS, MAX_ODDS = 1.05, 50.0

NATIONS = {"FRA": "France", "NOR": "Norvège", "SWE": "Suède", "GER": "Allemagne", "ITA": "Italie",
           "AUT": "Autriche", "SUI": "Suisse", "FIN": "Finlande", "CZE": "Tchéquie", "USA": "États-Unis",
           "CAN": "Canada", "SLO": "Slovénie", "POL": "Pologne", "UKR": "Ukraine", "EST": "Estonie",
           "BEL": "Belgique", "BUL": "Bulgarie", "LAT": "Lettonie", "SVK": "Slovaquie"}


@dataclass
class Draws:
    """n draws of a race of k athletes. DNF: rank and total are +inf."""
    ids: list[str]
    nats: list[str]
    rank: np.ndarray      # (n, k)
    misses: np.ndarray    # (n, k)
    total: np.ndarray     # (n, k) seconds
    started: np.ndarray   # (k,) bool: False = did not start (bets on them are void)

    def col(self, ibu_id: str) -> int | None:
        return self.ids.index(ibu_id) if ibu_id in self.ids else None


def happens(d: Draws, kind: str, p: dict) -> np.ndarray | None:
    """Bool array (n,): did the fact happen in each draw? None: void (refund)."""
    if kind in ("win", "podium", "top10", "clean"):
        j = d.col(p["a"])
        if j is None or not d.started[j]:
            return None
        r, done = d.rank[:, j], np.isfinite(d.total[:, j])
        return {"win": r == 1, "podium": r <= 3, "top10": r <= 10,
                "clean": done & (d.misses[:, j] == 0)}[kind]
    if kind == "ahead":
        a, b = d.col(p["a"]), d.col(p["b"])
        if a is None or b is None or not (d.started[a] and d.started[b]):
            return None
        ta, tb = d.total[:, a], d.total[:, b]
        if not (np.isfinite(ta) | np.isfinite(tb)).any():
            return None       # neither finished, in every draw: nothing to settle
        return np.isfinite(ta) & (ta < tb)     # a DNF is +inf: never ahead
    if kind == "nation_podium":
        cols = [j for j, x in enumerate(d.nats) if x == p["nat"] and d.started[j]]
        if not cols:
            return None
        return (d.rank[:, cols] <= 3).any(axis=1)
    if kind == "winner_clean":
        return ((d.rank == 1) & (d.misses == 0)).any(axis=1)
    if kind == "margin_under":
        t = np.sort(np.where(np.isfinite(d.total), d.total, np.inf), axis=1)
        return (t[:, 1] - t[:, 0]) < float(p["s"])
    raise ValueError(kind)


def odds(p: float) -> float:
    return round(min(MAX_ODDS, max(MIN_ODDS, (1 - MARGIN) / p)), 2)


def _short(name: str) -> str:
    """'OEBERG Elvira' -> 'Elvira Oeberg' (the site formats names the same way)."""
    parts = name.split()
    fam = [x for x in parts if x.isupper()]
    giv = [x for x in parts if x not in fam]
    return " ".join([*giv, *("-".join(y.capitalize() for y in x.split("-")) for x in fam)])


def label(kind: str, p: dict, names: dict[str, str]) -> str:
    a, b = names.get(p.get("a", ""), "?"), names.get(p.get("b", ""), "?")
    return {
        "win": f"{_short(a)} gagne",
        "podium": f"{_short(a)} sur le podium",
        "top10": f"{_short(a)} dans le top 10",
        "clean": f"{_short(a)} sans faute au tir",
        "ahead": f"{_short(a)} devant {_short(b)}",
        "nation_podium": f"{NATIONS.get(p.get('nat', ''), p.get('nat'))} sur le podium",
        "winner_clean": "Le vainqueur ne fait aucune faute",
        "margin_under": f"Moins de {p.get('s')} s entre le 1er et le 2e",
    }[kind]


def suggest(d: Draws, names: dict[str, str]) -> list[dict]:
    """The bets offered on one race, priced from its simulations."""
    k = len(d.ids)
    p_win = (d.rank == 1).mean(0)
    fav = [int(j) for j in np.argsort(-p_win)]
    asks: list[tuple[str, dict]] = []
    asks += [("win", {"a": d.ids[j]}) for j in fav[:8]]
    asks += [("podium", {"a": d.ids[j]}) for j in fav[:10]]
    asks += [("top10", {"a": d.ids[j]}) for j in fav[:12]]
    asks += [("clean", {"a": d.ids[j]}) for j in fav[:8]]
    asks += [("ahead", {"a": d.ids[fav[i]], "b": d.ids[fav[i + 1]]}) for i in range(0, min(8, k - 1), 2)]
    best_fra = next((j for j in fav if d.nats[j] == "FRA"), None)
    if best_fra is not None and best_fra != fav[0]:
        asks.append(("ahead", {"a": d.ids[best_fra], "b": d.ids[fav[0]]}))
    for nat in dict.fromkeys(d.nats[j] for j in fav[:15]):
        asks.append(("nation_podium", {"nat": nat}))
    asks += [("winner_clean", {}), ("margin_under", {"s": "5"})]
    out, seen = [], set()
    for kind, p in asks:
        key = (kind, frozenset(p.values())) if kind == "ahead" else (kind, tuple(sorted(p.items())))
        if key in seen:
            continue
        seen.add(key)
        hit = happens(d, kind, p)
        if hit is None:
            continue
        prob = float(hit.mean())
        if not MIN_P <= prob <= MAX_P:
            continue
        out.append({"kind": kind, "params": p, "label": label(kind, p, names),
                    "p_model": round(prob, 4), "odds": odds(prob)})
    return out


def market_id(race_id: str, kind: str, p: dict) -> str:
    return ":".join([race_id, kind, *(str(p[x]) for x in sorted(p))])
