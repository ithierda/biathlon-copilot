"""Step 2: does a non-linear autoencoder describe an athlete better than PCA?

Input: the 8 measures of one race. Three networks share the same training loop:
- linear: no activation. It can only learn the PCA subspace, so it checks the loop;
- ae:     one hidden layer on each side, rebuilds its input;
- dae:    same network, rebuilds the clean input from a noisy copy.

Noise is chosen on the validation season. A first sweep also tried 16 hidden units and noise 1.0:
validation preferred 64 units and at most 0.5 almost everywhere, so only those remain.

    uv run --group research python -m research.race_lm.autoencoder
"""

from __future__ import annotations

import json
from collections.abc import Callable
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context

import numpy as np
import torch
from sklearn.decomposition import PCA
from torch import nn

from .baselines import FEATURES, PAIRS, RESULTS, retrieval_ranks, scaled_vectors
from .sequences import build

DIMS = (2, 3, 4, 6)
WIDTH = 64
NOISES = (0.25, 0.5)
SEEDS = 5


class SeedLinear(nn.Module):
    """nn.Linear for several independent networks at once: one weight matrix per seed."""

    def __init__(self, seeds: int, inputs: int, outputs: int):
        super().__init__()
        bound = inputs ** -0.5                       # same initial range as nn.Linear
        self.weight = nn.Parameter(torch.empty(seeds, inputs, outputs).uniform_(-bound, bound))
        self.bias = nn.Parameter(torch.empty(seeds, 1, outputs).uniform_(-bound, bound))

    def forward(self, x: torch.Tensor) -> torch.Tensor:      # (rows, in) or (seeds, rows, in)
        return x @ self.weight + self.bias


class Autoencoder(nn.Module):
    def __init__(self, seeds: int, inputs: int, code: int, width: int | None):
        super().__init__()
        if width is None:
            self.encoder = SeedLinear(seeds, inputs, code)
            self.decoder = SeedLinear(seeds, code, inputs)
        else:
            self.encoder = nn.Sequential(
                SeedLinear(seeds, inputs, width), nn.GELU(), SeedLinear(seeds, width, code))
            self.decoder = nn.Sequential(
                SeedLinear(seeds, code, width), nn.GELU(), SeedLinear(seeds, width, inputs))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.decoder(self.encoder(x))


def train(x: np.ndarray, x_val: np.ndarray, code: int, width: int | None = None,
          noise: float = 0.0, seeds: int = SEEDS, epochs: int = 300, patience: int = 30
          ) -> Autoencoder:
    """Adam on the mean squared error; each seed keeps its best validation epoch.

    The networks do not interact: the loss is a sum over seeds, so each one only receives its
    own gradient, and each one draws its own batches and its own noise.
    """
    torch.manual_seed(0)
    x, x_val = (torch.tensor(a, dtype=torch.float32) for a in (x, x_val))
    model = Autoencoder(seeds, x.shape[1], code, width)
    optimizer = torch.optim.Adam(model.parameters(), lr=4e-3)
    best = torch.full((seeds,), float("inf"))
    waited = torch.zeros(seeds)
    kept = [p.detach().clone() for p in model.parameters()]
    for _ in range(epochs):
        order = torch.rand(seeds, len(x)).argsort(1)
        for batch in order.split(512, 1):
            clean = x[batch]
            noisy = clean + noise * torch.randn_like(clean) if noise else clean
            loss = ((model(noisy) - clean) ** 2).mean((1, 2)).sum()
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
        with torch.no_grad():
            score = ((model(x_val) - x_val) ** 2).mean((1, 2))
            better = score < best - 1e-5
            best = torch.where(better, score, best)
            waited = torch.where(better, 0, waited + 1)
            for saved, p in zip(kept, model.parameters(), strict=True):
                saved[better] = p[better]
        if (waited >= patience).all():
            break
    with torch.no_grad():
        for saved, p in zip(kept, model.parameters(), strict=True):
            p.copy_(saved)
    return model.eval()


# --- evaluation ------------------------------------------------------------------------

_DATA: dict = {}


def _load() -> None:
    torch.set_num_threads(1)             # one small network per process
    seqs = build()
    _DATA.update(x=scaled_vectors(seqs), meta=seqs.meta, split=seqs.meta["split"].to_numpy())


def whiten(codes: np.ndarray, train_rows: np.ndarray) -> np.ndarray:
    """Centre, decorrelate, unit variance: the axes of a learnt code have no natural scale."""
    centred = codes - codes[train_rows].mean(0)
    values, vectors = np.linalg.eigh(np.cov(centred[train_rows].T))
    return centred @ vectors / np.sqrt(np.maximum(values, 1e-8))


SPACES = ("profile", "averaged_codes", "averaged_codes_whitened", "rebuilt_races")


def season_means(values: np.ndarray) -> np.ndarray:
    """Replace each race row by the mean row of that athlete's season."""
    meta = _DATA["meta"]
    _, group = np.unique((meta["ibu_id"] + meta["season"]).to_numpy(), return_inverse=True)
    total = np.zeros((group.max() + 1, values.shape[1]))
    np.add.at(total, group, values)
    return (total / np.bincount(group)[:, None])[group]


Map = Callable[[np.ndarray], np.ndarray]


def evaluate(encode: Map, decode: Map) -> dict:
    """Reconstruction error, and athlete recognition with several ways to compare seasons.

    - profile: average the 8 measures over the season, encode, decode. The season is really
      described by k numbers: the fair comparison with PCA, and the one we conclude on.
    - averaged_codes: encode each race, average the codes, decode.
    - averaged_codes_whitened: same, comparing the codes themselves.
    - rebuilt_races: encode and decode each race, then average. Kept as a warning: with a
      curved decoder the average leaves the k-dimensional surface and carries more than k
      numbers, which flatters the network.

    PCA is linear, so the first, second and fourth are the same thing for it.
    """
    x, split = _DATA["x"], _DATA["split"]
    codes = encode(x)
    rebuilt = decode(codes)
    vectors = {"profile": decode(encode(season_means(x))),
               "averaged_codes": decode(season_means(codes)),
               "averaged_codes_whitened": whiten(codes, split == "train"),
               "rebuilt_races": rebuilt}
    return {"mse": {s: float(((rebuilt - x)[split == s] ** 2).mean()) for s in ("val", "test")},
            **{space: {s: retrieval_ranks(vectors[space], _DATA["meta"], *p)[0].tolist()
                       for s, p in PAIRS.items()} for space in SPACES}}


def run(job: tuple) -> tuple[tuple, list[dict]]:
    """Train one setting with every seed; one evaluation per seed."""
    code, width, noise = job
    x, split = _DATA["x"], _DATA["split"]
    model = train(x[split == "train"], x[split == "val"], code, width, noise)

    def of_seed(network: nn.Module, seed: int) -> Map:
        def apply(values: np.ndarray) -> np.ndarray:
            with torch.no_grad():
                return network(torch.tensor(values, dtype=torch.float32))[seed].double().numpy()
        return apply

    return job, [evaluate(of_seed(model.encoder, s), of_seed(model.decoder, s))
                 for s in range(SEEDS)]


def run_pca(code: int) -> dict:
    pca = PCA(code).fit(_DATA["x"][_DATA["split"] == "train"])
    return evaluate(pca.transform, pca.inverse_transform)


def mrr(ranks) -> float:
    return float((1 / np.asarray(ranks)).mean())


def summary(runs: list[dict]) -> dict:
    """Mean over seeds (and spread) of every score."""
    out = {"mse": {s: float(np.mean([r["mse"][s] for r in runs])) for s in ("val", "test")},
           "mse_test_range": [f([r["mse"]["test"] for r in runs]) for f in (min, max)]}
    for space in SPACES:
        ranks = {s: np.array([r[space][s] for r in runs]) for s in PAIRS}
        per_seed = (ranks["test"] == 1).mean(1)
        out[space] = {**{f"mrr_{s}": mrr(ranks[s]) for s in PAIRS},
                      "top1_test": float(per_seed.mean()),
                      "top1_test_range": [float(per_seed.min()), float(per_seed.max())]}
    return out


def paired_gain(runs: list[dict], reference: dict, space: str, draws: int = 5000) -> dict:
    """MRR difference with PCA on the test season; 95 % interval by resampling athletes."""
    ours = (1 / np.array([r[space]["test"] for r in runs])).mean(0)
    diff = ours - 1 / np.array(reference[space]["test"])
    pick = np.random.default_rng(0).integers(0, len(diff), (draws, len(diff)))
    low, high = np.percentile(diff[pick].mean(1), [2.5, 97.5])
    return {"mrr_gain": float(diff.mean()), "ci95": [float(low), float(high)]}


def stability() -> dict:
    """Share of the variance of each measure that comes from the athlete, not from the race.

    One-way random effects (intraclass correlation) on the training seasons.
    """
    train_rows = _DATA["split"] == "train"
    x = _DATA["x"][train_rows]
    _, who = np.unique(_DATA["meta"]["ibu_id"].to_numpy()[train_rows], return_inverse=True)
    n = np.bincount(who)

    def share(v: np.ndarray) -> float:
        means = np.bincount(who, v) / n
        within = ((v - means[who]) ** 2).sum() / (len(v) - len(n))
        between = (n * (means - v.mean()) ** 2).sum() / (len(n) - 1)
        typical = (len(v) - (n ** 2).sum() / len(v)) / (len(n) - 1)
        athlete = max(0.0, (between - within) / typical)
        return float(athlete / (athlete + within))

    codes = PCA().fit_transform(x)
    return {"measures": {f: share(x[:, i]) for i, f in enumerate(FEATURES)},
            "pca_axes": [share(codes[:, i]) for i in range(codes.shape[1])]}


def main() -> None:
    jobs = [(k, w, n) for k in DIMS for w, n in [(None, 0.0), *((WIDTH, n) for n in (0.0, *NOISES))]]
    with ProcessPoolExecutor(4, mp_context=get_context("spawn"), initializer=_load) as pool:
        done = dict(pool.map(run, jobs, chunksize=1))
    _load()

    report: dict = {"stability": stability(), "dims": {}}
    for k in DIMS:
        pca = run_pca(k)

        def val_mrr(setting, k=k):
            return np.mean([mrr(r["profile"]["val"]) for r in done[k, *setting]])

        chosen = {"linear": (None, 0.0), "ae": (WIDTH, 0.0),
                  "dae": max(((WIDTH, n) for n in NOISES), key=val_mrr)}
        report["dims"][k] = {"pca": summary([pca])}
        for name, setting in chosen.items():
            runs = done[k, *setting]
            report["dims"][k][name] = {
                "width": setting[0], "noise": setting[1], **summary(runs),
                "vs_pca": {sp: paired_gain(runs, pca, sp) for sp in SPACES}}
    (RESULTS / "step2.json").write_text(json.dumps(report, indent=2) + "\n")

    from .figures import step2
    step2(report, RESULTS)
    print("stability", {k: round(v, 2) for k, v in report["stability"]["measures"].items()},
          [round(v, 2) for v in report["stability"]["pca_axes"]])
    for k, models in report["dims"].items():
        for name, r in models.items():
            gain = r.get("vs_pca", {})
            print(k, f"{name:6}", r.get("width"), r.get("noise"), f"mse {r['mse']['test']:.3f}",
                  *(f"| {sp} val {r[sp]['mrr_val']:.3f} test {r[sp]['mrr_test']:.3f} "
                    f"top1 {r[sp]['top1_test']:.3f} "
                    + (f"gain {gain[sp]['mrr_gain']:+.3f} "
                       f"[{gain[sp]['ci95'][0]:+.3f},{gain[sp]['ci95'][1]:+.3f}]" if gain else "")
                    for sp in SPACES))


if __name__ == "__main__":
    main()
