"""Step 5: what did the embedding learn, are there groups, can the probabilities be trusted?

    uv run --group research python -m research.race_lm.evaluate   (after athlete)

Nothing is trained here: the networks of steps 3 and 4 are loaded from research/models.
"""

from __future__ import annotations

import json

import numpy as np
import polars as pl
import torch
from scipy.stats import spearmanr
from sklearn.cluster import KMeans
from sklearn.linear_model import RidgeCV
from sklearn.manifold import TSNE
from sklearn.metrics import adjusted_rand_score, silhouette_score
from sklearn.model_selection import cross_val_predict

from .athlete import SEEDS, SETTINGS, directions
from .baselines import (
    FEATURES,
    PAIRS,
    RESULTS,
    boosting,
    prior_rates,
    retrieval_ranks,
    scaled_vectors,
    season_profiles,
    shot_table,
)
from .contrastive import embed, make_encoder, unit
from .next_event import MODELS, predict
from .sequences import ROOT, build
from .transformer import Config, RaceGPT, tensors

SEASON = "2526"                 # test season: no network was trained on it
KS = range(2, 9)
GROUPS = 4                      # for the description only, see `clustering`
NEIGHBOURS = 5
SITE_FILE = ROOT / "web" / "public" / "data" / "similar.json"


def centred(x: np.ndarray, gender: np.ndarray) -> np.ndarray:
    """Remove the mean of each gender, otherwise the first "groups" are women and men."""
    return np.stack([row - x[gender == g].mean(0) for row, g in zip(x, gender, strict=True)])


# --- are there groups? ---------------------------------------------------------------------

class FakeSeason:
    """Athletes drawn from a continuum, with the spread and the race noise of the real ones.

    They go through the network like real athletes. Simply drawing Gaussian points among the
    embeddings would be misleading: the network bends the space, and that alone raises the
    silhouette.
    """

    def __init__(self, races: list[np.ndarray], gender: np.ndarray, rng):
        self.races, self.gender, self.rng = races, gender, rng
        self.means = np.stack([r.mean(0) for r in races])
        # Covariance of a season mean that is due to race-to-race noise.
        self.noise = np.mean([np.cov(r.T) / len(r) for r in races], 0)

    def draw(self, share: float = 0.0) -> list[np.ndarray]:
        """With `share` > 0, 4 real groups carry that share of the variance between athletes."""
        dims = self.means.shape[1]
        level = np.empty_like(self.means)
        for g in np.unique(self.gender):
            rows = self.gender == g
            values, axes = np.linalg.eigh(np.cov(self.means[rows].T) - self.noise)
            spread = (axes * np.clip(values, 0, None)) @ axes.T
            centres = self.rng.multivariate_normal(np.zeros(dims), spread, 4)
            centres -= centres.mean(0)
            centres *= np.sqrt(np.trace(spread) / (centres ** 2).sum(1).mean())
            level[rows] = (
                self.means[rows].mean(0)
                + np.sqrt(1 - share) * self.rng.multivariate_normal(
                    np.zeros(dims), spread, rows.sum())
                + np.sqrt(share) * centres[self.rng.integers(0, 4, rows.sum())])
        level += self.rng.multivariate_normal(np.zeros(dims), self.noise, len(level))
        return [r - m + new for r, m, new in zip(self.races, self.means, level, strict=True)]


def season_codes(encoder, races: list[np.ndarray]) -> np.ndarray:
    """Season profile of each athlete, from the 8 measures of each of their races."""
    with torch.no_grad():
        z = unit(encoder({"hand": torch.tensor(np.vstack(races), dtype=torch.float32)})).numpy()
    means = np.stack([part.mean(0) for part in
                      np.split(z, np.cumsum([len(r) for r in races])[:-1])])
    return means / np.linalg.norm(means, axis=1, keepdims=True)


def cluster_scores(x: np.ndarray, rng) -> np.ndarray:
    """(k, 2): silhouette, and agreement of two k-means learnt on separate halves."""
    half = rng.permutation(len(x))
    out = []
    for k in KS:
        labels = KMeans(k, n_init=5, random_state=0).fit_predict(x)
        a, b = (KMeans(k, n_init=5, random_state=0).fit(x[part]).predict(x)
                for part in np.array_split(half, 2))
        out.append([silhouette_score(x, labels), adjusted_rand_score(a, b)])
    return np.array(out)


def clustering(encoder, races: list[np.ndarray], gender: np.ndarray, draws: int = 60) -> dict:
    """`encoder` reads the 8 measures: the only network that fake athletes can go through."""
    rng = np.random.default_rng(0)
    fake = FakeSeason(races, gender, rng)

    def many(make, n: int) -> np.ndarray:
        return np.array([cluster_scores(centred(season_codes(encoder, make()), gender), rng)
                         for _ in range(n)])

    real = many(lambda: races, 20).mean(0)
    null = many(fake.draw, draws)
    planted = many(lambda: fake.draw(0.5), 20)
    low, high = np.percentile(null, [2.5, 97.5], axis=0)
    return {"k": list(KS), **{name: {
        "real": real[:, i].tolist(),
        "no_groups_low": low[:, i].tolist(), "no_groups_high": high[:, i].tolist(),
        "planted": planted.mean(0)[:, i].tolist(),
        "planted_detected": (planted[:, :, i] > high[:, i]).mean(0).tolist(),
    } for i, name in enumerate(("silhouette", "half_agreement"))}}


# --- what is in the vectors? -----------------------------------------------------------------

def nearest(x: np.ndarray, gender: np.ndarray, k: int = NEIGHBOURS) -> np.ndarray:
    """(athletes, k) row numbers, same gender only."""
    similarity = x @ x.T
    similarity[gender[:, None] != gender[None]] = -np.inf
    np.fill_diagonal(similarity, -np.inf)
    return np.argsort(-similarity, axis=1)[:, :k]


def content(x: np.ndarray, from_sequences: np.ndarray, hand: np.ndarray, gender: np.ndarray, nation: np.ndarray) -> dict:
    rng = np.random.default_rng(0)
    z = centred(hand, gender)
    z /= z.std(0)
    close = nearest(x, gender)
    # How much closer than a random rival are the neighbours, measure by measure?
    rivals = np.stack([rng.choice(np.flatnonzero((gender == g) & (np.arange(len(x)) != i)), 30)
                       for i, g in enumerate(gender)])
    gap = np.abs(z[close] - z[:, None]).mean((0, 1)) / np.abs(z[rivals] - z[:, None]).mean((0, 1))
    probe = cross_val_predict(RidgeCV(np.logspace(-3, 3, 13)),
                              centred(from_sequences, gender), z, cv=10)
    # From the network that never saw the 8 measures: can they be read in its vectors?
    r2 = 1 - ((z - probe) ** 2).mean(0) / z.var(0)
    same = float((nation[close] == nation[:, None]).mean())
    chance = []
    for _ in range(500):
        shuffled = nation.copy()
        for g in np.unique(gender):
            shuffled[gender == g] = rng.permutation(shuffled[gender == g])
        chance.append((shuffled[close] == shuffled[:, None]).mean())
    return {"linear_probe_r2": dict(zip(FEATURES, r2.tolist(), strict=True)),
            "neighbour_gap": dict(zip(FEATURES, gap.tolist(), strict=True)),
            "same_nation": same, "same_nation_chance": float(np.mean(chance)),
            "same_nation_chance_high": float(np.percentile(chance, 97.5))}


# --- can the probabilities be trusted? ---------------------------------------------------------

def calibration(y: np.ndarray, p: np.ndarray, race: np.ndarray, bins: int = 10) -> dict:
    rng = np.random.default_rng(0)
    which = np.searchsorted(np.quantile(p, np.linspace(0, 1, bins + 1)[1:-1]), p)
    size = np.bincount(which, minlength=bins)
    said = np.bincount(which, p) / size

    def error(outcome: np.ndarray) -> float:
        return float((size * np.abs(np.bincount(which, outcome) / size - said)).sum() / len(p))

    _, group = np.unique(race, return_inverse=True)
    shots = np.bincount(group)
    surprise = np.bincount(group, y - p) / shots
    luck = np.sqrt(np.bincount(group, p * (1 - p))) / shots
    return {"predicted": said.tolist(), "observed": (np.bincount(which, y) / size).tolist(),
            "brier": float(((y - p) ** 2).mean()),
            "bias": float((p - y).mean()), "calibration_error": error(y),
            # What a perfect forecaster would get, from luck alone.
            "calibration_error_luck": float(np.mean([error(rng.random(len(p)) < p)
                                                     for _ in range(200)])),
            "race_surprise_std": float(surprise.std()),
            "race_surprise_std_luck": float(np.sqrt((luck ** 2).mean()))}


def for_site(people: list[dict], z: np.ndarray, close: np.ndarray, votes: np.ndarray,
             points: np.ndarray) -> dict:
    """What the page "Athlètes similaires" shows: ranks and neighbours, no vectors."""
    ski, _, first_p, first_s, tempo_p, tempo_s, hit_p, hit_s = z.T
    # Lower is better for all five: ski, first shot, tempo, prone, standing.
    qualities = np.stack([ski, first_p + first_s, tempo_p + tempo_s, -hit_p, -hit_s], 1)
    gender = np.array([p["category"] for p in people])
    ranks = np.empty(qualities.shape, int)
    for g in np.unique(gender):
        rows = gender == g
        ranks[rows] = qualities[rows].argsort(0).argsort(0) + 1
    return {"season": SEASON, "athletes": [
        {"id": p["id"], "name": p["name"], "nat": p["nat"],
         "gender": "W" if p["category"] == "SW" else "M", "races": p["races"],
         "ranks": ranks[i].tolist(), "x": float(points[i, 0]), "y": float(points[i, 1]),
         "near": [{"id": people[j]["id"], "votes": int(v)}
                  for j, v in zip(close[i], votes[i], strict=True)]}
        for i, p in enumerate(people)]}


def main() -> None:
    seqs = build()
    meta = seqs.meta
    chosen = json.loads((RESULTS / "step1.json").read_text())["next_shot"]["chosen"]
    data = tensors(seqs, chosen["prior_strength"])
    hand = scaled_vectors(seqs)
    data["hand"] = torch.tensor(hand, dtype=torch.float32)

    # --- one row per athlete of the season ---
    def load(name: str, seed: int):
        encoder = make_encoder(SETTINGS[name])
        encoder.load_state_dict(torch.load(MODELS / f"athlete_{name}_{seed}.pt",
                                           map_location="cpu"))
        return encoder.eval()

    def season_rows(v: np.ndarray) -> np.ndarray:
        return np.stack(list(season_profiles(v, meta, SEASON).values()))

    vectors = [directions(embed(load("both", seed), data), meta) for seed in SEEDS]
    sequences_only = season_rows(directions(embed(load("scratch", 0), data), meta))
    season = meta.filter(pl.col("season") == SEASON)
    about = {r["ibu_id"]: r for r in season.iter_rows(named=True)}
    races = dict(season.group_by("ibu_id").len().iter_rows())
    people = list(season_profiles(hand, meta, SEASON))
    profiles = [season_rows(v) for v in vectors]
    x = profiles[0]
    measures = season_rows(hand)
    gender = np.array([about[a]["category"] for a in people])
    nation = np.array([about[a]["nat"] for a in people])
    names = [about[a]["name"] for a in people]
    ids, in_season = meta["ibu_id"].to_numpy(), (meta["season"] == SEASON).to_numpy()
    races_of = [hand[in_season & (ids == a)] for a in people]
    z = centred(measures, gender)
    z /= z.std(0)

    close = [nearest(p, gender) for p in profiles]
    overlap = [len(set(a) & set(b)) / NEIGHBOURS for i in range(3) for j in range(i)
               for a, b in zip(close[i], close[j], strict=True)]
    # The neighbours that count: mean similarity over the 3 networks, and how many agree.
    ensemble = np.hstack(profiles) / np.sqrt(len(profiles))
    chosen_close = nearest(ensemble, gender)
    votes = np.array([[sum(j in c[i] for c in close) for j in row]
                      for i, row in enumerate(chosen_close)])
    flat = centred(x, gender)
    labels = KMeans(GROUPS, n_init=20, random_state=0).fit(flat)
    groups = []
    for g in range(GROUPS):
        rows = np.flatnonzero(labels.labels_ == g)
        order = np.linalg.norm(flat[rows] - labels.cluster_centers_[g], axis=1).argsort()
        groups.append({"size": len(rows), "women": int((gender[rows] == "SW").sum()),
                       "measures": dict(zip(FEATURES, z[rows].mean(0).round(2).tolist(),
                                            strict=True)),
                       "typical": [names[i] for i in rows[order[:6]]]})

    # --- who is not recognised? ---
    asked = [a for a in people if a in season_profiles(hand, meta, PAIRS["test"][0])]
    ranks = np.array([retrieval_ranks(v, meta, *PAIRS["test"])[0] for v in vectors])
    score = (1 / ranks).mean(0)
    row = {a: i for i, a in enumerate(people)}
    typical = np.array([np.linalg.norm(z[row[a]]) for a in asked])
    count = np.array([races[a] for a in asked])
    worst = np.argsort(-np.median(ranks, 0))[:8]
    failures = {
        "spearman_races": list(map(float, spearmanr(score, count))),
        "spearman_unusual": list(map(float, spearmanr(score, typical))),
        "top1_by_unusual_third": [float((ranks[:, part] == 1).mean())
                                  for part in np.array_split(typical.argsort(), 3)],
        "worst": [{"name": names[row[asked[i]]], "ranks": ranks[:, i].tolist(),
                   "races": int(count[i])} for i in worst]}

    # --- probabilities ---
    seq, t = np.nonzero(seqs.is_shot)
    y, split = seqs.hit[seq, t], meta["split"].to_numpy()[seq]
    tr, te = split == "train", split == "test"
    race = meta["race_id"].to_numpy()[seq][te]
    table = shot_table(seqs, prior_rates(seqs, chosen["prior_strength"]))[0]
    trees = boosting(*chosen["boosting_leaves_rounds"]).fit(table[tr], y[tr])
    model = RaceGPT(Config())
    model.load_state_dict(torch.load(MODELS / "gpt_hits_only_0.pt"))
    chances = {"trees": trees.predict_proba(table[te])[:, 1],
               "gpt": predict(model.eval(), data)[0][seq, t][te]}

    everyone = [{"id": people[i], "name": names[i], "nat": str(nation[i]), "category": str(gender[i]),
                 "races": races[people[i]], "measures": z[i].round(2).tolist(),
                 "neighbours": [names[j] for j in chosen_close[i]]} for i in range(len(people))]
    points = TSNE(perplexity=20, init="pca", random_state=0).fit_transform(
        centred(ensemble, gender))
    report = {
        "season": SEASON, "athletes": len(people),
        "clustering": clustering(load("measures", 0), races_of, gender),
        "groups": groups, "content": content(ensemble, sequences_only, measures, gender, nation),
        "neighbour_overlap_between_seeds": float(np.mean(overlap)), "failures": failures,
        "calibration": {n: calibration(y[te], p, race) for n, p in chances.items()},
        "map": points.round(2).tolist(), "people": everyone}
    (RESULTS / "step5.json").write_text(json.dumps(report, ensure_ascii=False) + "\n")

    site = for_site(everyone, z, chosen_close, votes, points.round(1))
    SITE_FILE.write_text(json.dumps(site, ensure_ascii=False, separators=(",", ":")) + "\n")

    from .figures import step5
    step5(report, RESULTS)


if __name__ == "__main__":
    main()
