"""Step 1: the simple methods any neural network has to beat.

Task A, next shot: probability that the next shot hits, from what happened before it.
Task B, who is it: recognise an athlete from one season to the next through a profile vector.

    uv run --group research python -m research.race_lm.baselines
"""

from __future__ import annotations

import json

import numpy as np
import polars as pl
from sklearn.decomposition import PCA
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from .sequences import PRONE, ROOT, SHOTS, SKI, STANDING, Sequences, build, check_against_official

RESULTS = ROOT / "research" / "results"
SEED = 0
PRIOR_STRENGTH = (25, 50, 100, 200, 400)     # pseudo-shots, chosen on validation
MIN_RACES = 5                                # per season, to give an athlete a profile


# --- Task A: next shot -----------------------------------------------------------------

def prior_rates(seqs: Sequences, strength: float) -> np.ndarray:
    """(n, 2) prone / standing hit rate before each race, shrunk to the training mean.

    Only races that started strictly earlier count, so the rate is known at the start.
    """
    out = np.zeros((seqs.meta.height, 2))
    train = (seqs.meta["split"] == "train").to_numpy()
    for j, kind in enumerate((PRONE, STANDING)):
        mask = seqs.kind == kind
        hits, shots = ((seqs.hit == 1) & mask).sum(1), mask.sum(1)
        mean = hits[train].sum() / shots[train].sum()
        past = seqs.meta.select("ibu_id", "start").with_columns(
            h=pl.Series(hits), n=pl.Series(shots))
        # meta is sorted by start, and an athlete runs at most one race at a time.
        past = past.select(
            h=pl.col("h").cum_sum().over("ibu_id") - pl.col("h"),
            n=pl.col("n").cum_sum().over("ibu_id") - pl.col("n"))
        out[:, j] = ((past["h"].to_numpy() + strength * mean)
                     / (past["n"].to_numpy() + strength))
    return out


def shot_table(seqs: Sequences, rates: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(X, y, seq): one row per shot, features known just before it is fired."""
    n, length = seqs.kind.shape
    prone = seqs.kind == PRONE
    miss = (seqs.hit == 0).astype(float)
    before = np.cumsum(miss, 1) - miss                         # misses so far in the race
    ski = seqs.kind == SKI
    last_lap = np.zeros((n, length))
    bout_start = np.zeros((n, length))
    tempo = np.zeros((n, length))
    current_lap, at_start, pace = np.zeros(n), np.zeros(n), np.zeros(n)
    for t in range(length):
        current_lap = np.where(ski[:, t], seqs.value[:, t], current_lap)
        at_start = np.where(ski[:, t], before[:, t], at_start)
        pace = np.where(ski[:, t], 0.0, pace)
        last_lap[:, t], bout_start[:, t], tempo[:, t] = current_lap, at_start, pace
        pace = np.where(seqs.hit[:, t] >= 0, seqs.value[:, t], pace)
    previous_miss = np.roll(miss, 1, 1)
    previous_miss[:, 0] = 0
    rate = np.where(prone, rates[:, :1], rates[:, 1:])
    disciplines = seqs.meta["discipline"].to_numpy()
    static = [(disciplines == d).astype(float) for d in ("SP", "PU", "MS", "IN", "SI")]
    static.append((seqs.meta["category"] == "SW").to_numpy().astype(float))
    features = [
        np.log(rate / (1 - rate)), prone.astype(float),
        *[(seqs.shot_nr == k).astype(float) for k in range(1, SHOTS + 1)],
        previous_miss, before - bout_start, before, last_lap, tempo,
        np.cumsum(ski, 1).astype(float),
        *[np.repeat(s[:, None], length, 1) for s in static],
    ]
    seq, t = np.nonzero(seqs.is_shot)
    return np.stack([f[seq, t] for f in features], 1), seqs.hit[seq, t], seq


def log_loss(y: np.ndarray, p: np.ndarray) -> np.ndarray:
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return -(y * np.log(p) + (1 - y) * np.log(1 - p))


def race_bootstrap(diff: np.ndarray, race: np.ndarray, draws: int = 2000) -> list[float]:
    """95 % interval of a mean difference, resampling whole races (shots are not independent)."""
    _, race = np.unique(race, return_inverse=True)
    total, count = np.bincount(race, diff), np.bincount(race)
    pick = np.random.default_rng(SEED).integers(0, len(total), (draws, len(total)))
    means = total[pick].sum(1) / count[pick].sum(1)
    return [float(v) for v in np.percentile(means, [2.5, 97.5])]


def boosting(leaves: int, rounds: int) -> HistGradientBoostingClassifier:
    return HistGradientBoostingClassifier(
        learning_rate=0.03, max_leaf_nodes=leaves, max_iter=rounds, min_samples_leaf=200,
        early_stopping=False, random_state=SEED)


def next_shot(seqs: Sequences) -> dict:
    split = seqs.meta["split"].to_numpy()
    tables = {k: shot_table(seqs, prior_rates(seqs, k)) for k in PRIOR_STRENGTH}
    _, y, seq = tables[PRIOR_STRENGTH[0]]
    train, val, test = (split[seq] == s for s in ("train", "val", "test"))

    def rate(k):
        logit = tables[k][0][:, 0]
        return 1 / (1 + np.exp(-logit))

    strength = min(PRIOR_STRENGTH, key=lambda k: log_loss(y[val], rate(k)[val]).mean())
    x = tables[strength][0]
    prone = x[:, 1] == 1
    position = np.where(prone, y[train & prone].mean(), y[train & ~prone].mean())

    logistic = make_pipeline(StandardScaler(), LogisticRegression(max_iter=1000))
    logistic.fit(x[train], y[train])

    grid = [(leaves, rounds) for leaves in (4, 8, 16) for rounds in (50, 100, 200, 400)]
    fitted = {g: boosting(*g).fit(x[train], y[train]) for g in grid}
    best = min(grid, key=lambda g: log_loss(
        y[val], fitted[g].predict_proba(x[val])[:, 1]).mean())

    predictions = {
        "position": position,
        "athlete_rate": rate(strength),
        "logistic": logistic.predict_proba(x)[:, 1],
        "boosting": fitted[best].predict_proba(x)[:, 1],
    }
    race = seqs.meta["race_id"].to_numpy()[seq][test]
    reference = log_loss(y[test], predictions["athlete_rate"][test])
    scores = {}
    for name, p in predictions.items():
        loss = log_loss(y[test], p[test])
        scores[name] = {
            "log_loss": float(loss.mean()),
            "brier": float(((p[test] - y[test]) ** 2).mean()),
            "auc": float(roc_auc_score(y[test], p[test])),
            "log_loss_minus_athlete_rate": float((loss - reference).mean()),
            "ci95": race_bootstrap(loss - reference, race),
        }
    return {"shots": {"train": int(train.sum()), "val": int(val.sum()), "test": int(test.sum())},
            "chosen": {"prior_strength": strength, "boosting_leaves_rounds": list(best)},
            "test_scores": scores}


# --- Task B: recognise an athlete ------------------------------------------------------

PAIRS = {"val": ("2324", "2425"), "test": ("2425", "2526")}     # (known season, asked season)
FEATURES = ("ski", "ski_fade", "first_shot_P", "first_shot_S", "tempo_P", "tempo_S",
            "hit_P", "hit_S")


def race_vectors(seqs: Sequences) -> np.ndarray:
    """(n, 8) hand-made summary of one race. NaN when nothing was measured."""
    def mean(mask):
        count = mask.sum(1)
        total = (seqs.value * mask).sum(1)
        return np.divide(total, count, out=np.full(len(count), np.nan), where=count > 0)

    ski = (seqs.kind == SKI) & seqs.known
    laps = (seqs.kind == SKI).sum(1)
    last = laps[:, None] == np.cumsum(seqs.kind == SKI, 1)
    first = np.cumsum(seqs.kind == SKI, 1) == 1
    shot = {k: (seqs.kind == k) & seqs.known for k in (PRONE, STANDING)}
    opening = seqs.shot_nr == 1
    hit = [((seqs.hit == 1) & (seqs.kind == k)).sum(1) / (seqs.kind == k).sum(1)
           for k in (PRONE, STANDING)]
    return np.stack([
        mean(ski), mean(ski & last) - mean(ski & first),
        mean(shot[PRONE] & opening), mean(shot[STANDING] & opening),
        mean(shot[PRONE] & ~opening), mean(shot[STANDING] & ~opening), *hit], 1)


def season_profiles(vectors: np.ndarray, meta: pl.DataFrame, season: str) -> dict:
    """ibu_id -> mean race vector, for athletes with enough races that season."""
    rows = meta.with_row_index("row").filter(pl.col("season") == season)
    return {key[0]: np.nanmean(vectors[part["row"].to_numpy()], 0)
            for key, part in rows.group_by("ibu_id", maintain_order=True)
            if part.height >= MIN_RACES}


def season_means(values: np.ndarray, meta: pl.DataFrame) -> np.ndarray:
    """Replace each race row by the mean row of that athlete's season."""
    _, group = np.unique((meta["ibu_id"] + meta["season"]).to_numpy(), return_inverse=True)
    total = np.zeros((group.max() + 1, values.shape[1]))
    np.add.at(total, group, values)
    return (total / np.bincount(group)[:, None])[group]


def retrieval_ranks(vectors: np.ndarray, meta: pl.DataFrame, gallery: str, query: str
                    ) -> tuple[np.ndarray, np.ndarray]:
    """(rank of the right athlete, number of candidates), one entry per athlete asked.

    Rank last season's profiles by distance to this season's; where is the same athlete?

    Candidates share the athlete's gender: telling men from women is not the question.
    """
    known, asked = (season_profiles(vectors, meta, s) for s in (gallery, query))
    gender = {i: c for i, c in meta.select("ibu_id", "category").iter_rows()}
    ranks, sizes = [], []
    for athlete, profile in asked.items():
        if athlete not in known:
            continue
        rivals = [a for a in known if gender[a] == gender[athlete]]
        distance = np.linalg.norm(np.stack([known[a] for a in rivals]) - profile, axis=1)
        ranks.append(1 + int((distance < distance[rivals.index(athlete)]).sum()))
        sizes.append(len(rivals))
    return np.array(ranks), np.array(sizes)


def mrr(ranks) -> float:
    return float((1 / np.asarray(ranks)).mean())


def retrieval(vectors: np.ndarray, meta: pl.DataFrame, gallery: str, query: str) -> dict:
    ranks, sizes = retrieval_ranks(vectors, meta, gallery, query)
    return {"athletes": len(ranks), "candidates": float(sizes.mean()),
            "top1": float((ranks == 1).mean()), "top5": float((ranks <= 5).mean()),
            "mrr": float((1 / ranks).mean()),
            "chance_top1": float((1 / sizes).mean()),
            "chance_top5": float((np.minimum(5, sizes) / sizes).mean())}


def scaled_vectors(seqs: Sequences) -> np.ndarray:
    """Race vectors with gaps filled and unit variance, both learnt on the training split."""
    raw = race_vectors(seqs)
    train = (seqs.meta["split"] == "train").to_numpy()
    raw = np.where(np.isnan(raw), np.nanmedian(raw[train], 0), raw)
    return StandardScaler().fit(raw[train]).transform(raw)


def recognise(seqs: Sequences) -> tuple[dict, np.ndarray, PCA]:
    scaled = scaled_vectors(seqs)
    train = (seqs.meta["split"] == "train").to_numpy()
    pca = PCA().fit(scaled[train])
    codes = pca.transform(scaled)
    spaces = {"ski_only": scaled[:, :1], "all_8_features": scaled,
              **{f"pca_{k}": codes[:, :k] for k in (2, 3, 4, 6)}}
    scores = {name: {s: retrieval(v, seqs.meta, *p) for s, p in PAIRS.items()}
              for name, v in spaces.items()}
    return ({"scores": scores,
             "pca_explained": [float(v) for v in pca.explained_variance_ratio_],
             "pca_loadings": {f"PC{i + 1}": dict(zip(FEATURES, map(float, row), strict=True))
                              for i, row in enumerate(pca.components_[:3])}}, codes, pca)


def main() -> None:
    seqs = build()
    b, codes, _ = recognise(seqs)
    report = {
        "sequences": dict(seqs.meta.group_by("split").len().sort("split").iter_rows()),
        "athletes": seqs.meta["ibu_id"].n_unique(),
        "checks": check_against_official(),
        "next_shot": next_shot(seqs),
        "recognise_athlete": b,
    }
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "step1.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({k: v for k, v in report.items() if k != "checks"}, indent=1))

    from .figures import step1
    step1(report, codes, seqs.meta, RESULTS)


if __name__ == "__main__":
    main()
