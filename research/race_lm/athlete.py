"""Step 4: train the contrastive embedding and compare it with simple rivals.

    uv run --group research python -m research.race_lm.athlete [--reuse]   (after next_event)

--reuse scores the encoders already saved in research/models instead of training them again.

Every method gives one vector per race; the profile of a season is their mean. Contrastive
vectors have length 1 and are compared by angle, as in the loss.
"""

from __future__ import annotations

import argparse
import json
import time
from collections import Counter

import numpy as np
import torch
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis

from .autoencoder import whiten
from .baselines import (
    PAIRS,
    RESULTS,
    mrr,
    retrieval_ranks,
    scaled_vectors,
    season_means,
    season_profiles,
)
from .contrastive import Setting, embed, make_encoder, train
from .next_event import MODELS
from .sequences import build
from .transformer import Config, RaceGPT, tensors

SEEDS = range(3)
SETTINGS = {
    "measures": Setting("measures"),
    "pretrained": Setting("pretrained"),
    "scratch": Setting("scratch"),
    "both": Setting("both"),
    "no_negatives": Setting("measures", negatives=False),
}


def directions(vectors: np.ndarray, meta) -> np.ndarray:
    """Season means brought back to length 1, so that distance ranks like the cosine."""
    means = season_means(vectors, meta)
    return means / np.linalg.norm(means, axis=1, keepdims=True)


def gpt_states(weights: dict, data: dict[str, torch.Tensor]) -> np.ndarray:
    model = RaceGPT(Config())
    model.load_state_dict(weights)
    model.eval()
    real = (data["next_kind"] < 3)[..., None]
    blind = {**data, "level": torch.zeros_like(data["level"])}
    with torch.no_grad():
        return ((model.states(blind) * real).sum(1) / real.sum(1)).double().numpy()


def lda(x: np.ndarray, who: np.ndarray, rows: np.ndarray, score) -> tuple[np.ndarray, int]:
    """Directions with the most variance between athletes and the least within one athlete.

    The shrinkage of the covariance is estimated (Ledoit-Wolf), the dimension is validated.
    """
    best = None
    for k in (4, 8, 16, 32):
        if k > x.shape[1]:
            break
        model = LinearDiscriminantAnalysis(solver="eigen", shrinkage="auto", n_components=k)
        codes = model.fit(x[rows], who[rows]).transform(x)
        if best is None or score(codes) > best[0]:
            best = score(codes), codes, k
    return best[1], best[2]


def interval(diff: np.ndarray) -> dict:
    pick = np.random.default_rng(0).integers(0, len(diff), (5000, len(diff)))
    return {"mean": float(diff.mean()),
            "ci95": np.percentile(diff[pick].mean(1), [2.5, 97.5]).tolist()}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reuse", action="store_true")
    reuse = parser.parse_args().reuse
    seqs = build()
    meta, who = seqs.meta, seqs.meta["ibu_id"].to_numpy()
    train_rows = (meta["split"] == "train").to_numpy()
    strength = json.loads((RESULTS / "step1.json").read_text())["next_shot"]["chosen"][
        "prior_strength"]
    data = tensors(seqs, strength)
    hand = scaled_vectors(seqs)
    data["hand"] = torch.tensor(hand, dtype=torch.float32)
    weights = [torch.load(MODELS / f"gpt_{s}.pt") for s in SEEDS]

    def val_mrr(vectors: np.ndarray) -> float:
        return mrr(retrieval_ranks(vectors, meta, *PAIRS["val"])[0])

    # --- rivals ---
    states = [gpt_states(w, data) for w in weights]
    often = train_rows & np.isin(who, [a for a, n in Counter(who[train_rows]).items() if n >= 5])
    linear = {"lda_hand": [lda(hand, who, often, val_mrr)],
              "lda_both": [lda(np.hstack([hand, s]), who, often, val_mrr) for s in states]}
    spaces = {"hand_8": [hand], "gpt_states": [whiten(s, train_rows) for s in states],
              **{n: [codes for codes, _ in runs] for n, runs in linear.items()}}

    # --- contrastive ---
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    on_device = {k: v.to(device) for k, v in data.items()}
    val_rows = np.flatnonzero(meta["season"].is_in(PAIRS["val"]).to_numpy())
    val_meta = meta[val_rows]
    val_data = {k: v[torch.tensor(val_rows, device=device)] for k, v in on_device.items()}

    def validate(encoder) -> float:
        vectors = directions(embed(encoder, val_data), val_meta)
        return mrr(retrieval_ranks(vectors, val_meta, *PAIRS["val"])[0])

    history, races = {}, {}
    for name, setting in SETTINGS.items():
        for seed in SEEDS:
            start, path = time.time(), MODELS / f"athlete_{name}_{seed}.pt"
            if reuse:
                encoder = make_encoder(setting).to(device)
                encoder.load_state_dict(torch.load(path))
                log = json.loads((RESULTS / "step4.json").read_text())["history"][
                    f"{name}/{seed}"]
            else:
                encoder, log = train(on_device, meta, setting, seed, validate, weights[seed])
            races[name, seed] = embed(encoder, on_device)
            history[f"{name}/{seed}"] = log
            torch.save(encoder.state_dict(), path)
            print(f"{name}/{seed}: {time.time() - start:.0f} s, val",
                  [round(h[2], 3) for h in log], flush=True)
        spaces[name] = [directions(races[name, s], meta) for s in SEEDS]

    # --- scores ---
    gallery, query = (season_profiles(hand, meta, s) for s in PAIRS["test"])
    asked = [a for a in query if a in gallery]
    seen = np.isin(asked, who[train_rows])
    inverse, scores = {}, {}
    for name, runs in spaces.items():
        ranks = np.array([retrieval_ranks(v, meta, *PAIRS["test"])[0] for v in runs])
        inverse[name] = (1 / ranks).mean(0)
        scores[name] = {
            "dims": runs[0].shape[1], "mrr_val": float(np.mean([val_mrr(v) for v in runs])),
            "top1_test": float((ranks == 1).mean()), "top5_test": float((ranks <= 5).mean()),
            "mrr_test": mrr(ranks), "mrr_test_seeds": [mrr(r) for r in ranks],
            "top1_seen": float((ranks[:, seen] == 1).mean()),
            "top1_new": float((ranks[:, ~seen] == 1).mean()),
        }
    for name, score in scores.items():
        for rival in ("hand_8", "lda_hand", "lda_both"):
            score[f"minus_{rival}"] = interval(inverse[name] - inverse[rival])
    # Mean cosine between two races picked at random: 1 = everything on the same point.
    pick = np.random.default_rng(0).integers(0, len(who), (2, 20000))
    spread = {n: float(np.mean([(races[n, s][pick[0]] * races[n, s][pick[1]]).sum(1).mean()
                                for s in SEEDS])) for n in SETTINGS}
    report = {"athletes": {"asked": len(asked), "seen": int(seen.sum())}, "scores": scores,
              "lda_dims": {n: [k for _, k in runs] for n, runs in linear.items()},
              "mean_cosine": spread, "history": history}
    (RESULTS / "step4.json").write_text(json.dumps(report) + "\n")

    from .figures import step4
    step4(report, RESULTS)
    for n, s in scores.items():
        print(f"{n:13} dims {s['dims']:2} val {s['mrr_val']:.3f} | top1 {s['top1_test']:.3f} "
              f"top5 {s['top5_test']:.3f} mrr {s['mrr_test']:.3f} "
              f"| seen {s['top1_seen']:.2f} new {s['top1_new']:.2f}", *(
                  f"| -{r} {s[f'minus_{r}']['mean']:+.3f} {np.round(s[f'minus_{r}']['ci95'], 3)}"
                  for r in ("hand_8", "lda_hand", "lda_both")))
    print(report["athletes"], report["lda_dims"], spread)


if __name__ == "__main__":
    main()
