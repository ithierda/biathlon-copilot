"""Monte-Carlo race engine: draw each athlete's race thousands of times, then count.

    finish = start gap + ski time + range time + misses x cost of one miss

* ski time   = typical ski time x exp(slope x athlete skill + race-day noise)
* range time = visits x (typical visit + athlete offset) + noise
* misses     = per bout, hit rate ~ Beta(p x kappa, (1 - p) x kappa), then Binomial(5)

Deliberately simple: the same formula runs in the browser for "Et si" (D3). Not modelled:
DNF, tactics in the last loop, falls, wax. The backtest measures what that costs.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .data import SHOTS_PER_BOUT
from .model import Ratings


@dataclass
class RaceSpec:
    discipline: str
    category: str
    positions: str                  # e.g. "PPSS"
    entries: list[tuple[str, float]]  # (ibu_id, start gap in seconds; 0 except in pursuit)


@dataclass
class SimResult:
    ids: list[str]
    total: np.ndarray    # (n, k) finish times
    misses: np.ndarray   # (n, k) total misses
    ski: np.ndarray      # (n, k) ski times
    rank: np.ndarray     # (n, k) 1 = winner

    def summary(self) -> list[dict]:
        n = self.rank.shape[0]
        winner_t = self.total.min(axis=1, keepdims=True)
        behind = self.total - winner_t
        ski_rank = self.ski.argsort(axis=1).argsort(axis=1) + 1
        out = []
        for j, i in enumerate(self.ids):
            r = self.rank[:, j]
            out.append({
                "ibu_id": i,
                "p_win": float((r == 1).sum() / n),
                "p_podium": float((r <= 3).sum() / n),
                "p_top10": float((r <= 10).sum() / n),
                "rank_median": float(np.median(r)),
                "rank_p10": float(np.percentile(r, 10)),
                "rank_p90": float(np.percentile(r, 90)),
                "misses_mean": float(self.misses[:, j].mean()),
                "p_clean": float((self.misses[:, j] == 0).sum() / n),
                "ski_rank_median": float(np.median(ski_rank[:, j])),
                "behind_median_s": float(np.median(behind[:, j])),
            })
        return out


def simulate(r: Ratings, spec: RaceSpec, n: int = 10000, seed: int = 0) -> SimResult:
    rng = np.random.default_rng(seed)
    key = f"{spec.discipline}/{spec.category}"
    ids = [i for i, _ in spec.entries]
    k = len(ids)
    gap = np.array([g for _, g in spec.entries], dtype=float)
    A = [r.get(i) for i in ids]
    skill = np.array([a.ski for a in A])
    rng_off = np.array([a.range_s for a in A])

    slope = r.ski_slope.get(spec.discipline, 1.0)
    sd = r.ski_sd.get(spec.discipline, 0.02)
    ski = r.ski_ref_s[key] * np.exp(slope * skill + sd * rng.standard_normal((n, k)))

    visits = len(spec.positions)
    range_t = visits * (r.range_ref_s[spec.discipline] + rng_off) \
        + np.sqrt(visits) * r.range_sd_s * rng.standard_normal((n, k))

    misses = np.zeros((n, k), dtype=np.int64)
    kappa = r.kappa
    for pos in spec.positions:
        p = np.array([a.p_prone if pos == "P" else a.p_standing for a in A])
        p = np.clip(p, 1e-3, 1 - 1e-3)
        pb = rng.beta(p * kappa, (1 - p) * kappa, size=(n, k))
        misses += rng.binomial(SHOTS_PER_BOUT, 1 - pb)

    total = gap + ski + range_t + r.penalty_s[key] * misses
    rank = total.argsort(axis=1).argsort(axis=1) + 1
    return SimResult(ids, total, misses, ski, rank)
