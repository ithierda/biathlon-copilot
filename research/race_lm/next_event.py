"""Step 3: train the race GPT and compare it with trees on the same information.

    uv run --group research python -m research.race_lm.next_event
"""

from __future__ import annotations

import json
import time

import numpy as np
import torch
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor
from sklearn.metrics import roc_auc_score

from .autoencoder import whiten
from .baselines import (
    PAIRS,
    RESULTS,
    boosting,
    log_loss,
    mrr,
    prior_rates,
    race_bootstrap,
    retrieval_ranks,
    scaled_vectors,
    shot_table,
)
from .sequences import ROOT, SKI, Sequences, build
from .transformer import Config, RaceGPT, tensors, time_groups, train

MODELS = ROOT / "research" / "models"         # not committed
SEEDS = range(3)
TIME_WEIGHT = 0.3
# name -> (config, weight of the duration loss, seeds)
VARIANTS = {
    "gpt": (Config(), TIME_WEIGHT, SEEDS),
    "gpt_hits_only": (Config(), 0.0, SEEDS),
    "gpt_memoryless": (Config(mask="memoryless"), TIME_WEIGHT, SEEDS),
    "gpt_no_mask": (Config(mask="none"), TIME_WEIGHT, range(1)),
}


def past_summary(seqs: Sequences, data: dict[str, torch.Tensor]) -> np.ndarray:
    """(n, length, features): what trees need to know about the past of each event.

    For each group of events (ski, first prone shot, ...): running mean, last value, count.
    Plus misses, the last event, what comes next, the discipline and the past level.
    """
    value, known = data["value"].numpy(), data["timed"].numpy()
    group = time_groups(seqs)
    columns = []

    def before(a: np.ndarray) -> np.ndarray:
        return np.concatenate([np.zeros((len(a), 1)), np.cumsum(a, 1)[:, :-1]], 1)

    for g in range(5):
        mine = (group == g) & known
        count, total = before(mine), before(value * mine)
        last = np.zeros_like(value)
        for t in range(1, value.shape[1]):
            last[:, t] = np.where(mine[:, t - 1], value[:, t - 1], last[:, t - 1])
        columns += [total / np.maximum(count, 1), last, count]
    miss = seqs.hit == 0
    for kind in (1, 2):
        columns.append(before(miss & (seqs.kind == kind)))
    columns += [data["measures"][..., i].numpy() for i in (0, 2)]
    length = value.shape[1]
    columns += [seqs.kind, seqs.shot_nr, np.tile(np.arange(length), (len(value), 1))]
    for name in ("context", "level"):
        columns += [np.repeat(c[:, None], length, 1) for c in data[name].numpy().T]
    return np.stack(columns, -1).astype(np.float32)


def predict(model: RaceGPT, data: dict[str, torch.Tensor]) -> tuple[np.ndarray, np.ndarray]:
    """(hit probability, duration as a log-ratio) for every event."""
    with torch.no_grad():
        hit, duration = model(data)
    return hit.sigmoid().numpy(), (duration * data["scale"]).numpy()


def season_recognition(model: RaceGPT, seqs: Sequences, data: dict[str, torch.Tensor]) -> dict:
    """Preview of step 4: does the state of the network already tell athletes apart?

    The past shooting level is hidden, otherwise the network would be handed the answer.
    """
    blind = {**data, "level": torch.zeros_like(data["level"])}
    real = (torch.tensor(seqs.kind) >= 0).float()[..., None]
    with torch.no_grad():
        states = (model.states(blind) * real).sum(1) / real.sum(1)
    train_rows = (seqs.meta["split"] == "train").to_numpy()
    codes = states.double().numpy()
    out = {}
    for name, v in (("raw", codes), ("whitened", whiten(codes, train_rows))):
        ranks = {s: retrieval_ranks(v, seqs.meta, *p)[0] for s, p in PAIRS.items()}
        out[name] = {"mrr_val": mrr(ranks["val"]), "mrr_test": mrr(ranks["test"]),
                     "top1_test": float((ranks["test"] == 1).mean())}
    return out


def main() -> None:
    seqs = build()
    chosen = json.loads((RESULTS / "step1.json").read_text())["next_shot"]["chosen"]
    strength = chosen["prior_strength"]
    data = tensors(seqs, strength)
    split = seqs.meta["split"].to_numpy()
    MODELS.mkdir(exist_ok=True)

    models, history = {}, {}
    for name, (config, weight, seeds) in VARIANTS.items():
        for seed in seeds:
            start = time.time()
            model, log = train(data, split, config, weight, seed)
            models[name, seed], history[f"{name}/{seed}"] = model, log
            torch.save(model.state_dict(), MODELS / f"{name}_{seed}.pt")
            print(f"{name}/{seed}: {len(log)} epochs, {time.time() - start:.0f} s, "
                  f"val {min(h[1] for h in log):.4f}", flush=True)
    outputs = {key: predict(m, data) for key, m in models.items()}

    # --- hit or miss ---
    seq, t = np.nonzero(seqs.is_shot)
    y = seqs.hit[seq, t]
    tr, va, te = (split[seq] == s for s in ("train", "val", "test"))
    race = seqs.meta["race_id"].to_numpy()
    past = past_summary(seqs, data)
    x1 = shot_table(seqs, prior_rates(seqs, strength))[0]
    x2 = past[seq, t]
    trees1 = boosting(*chosen["boosting_leaves_rounds"]).fit(x1[tr], y[tr])
    trees2 = HistGradientBoostingClassifier(
        learning_rate=0.03, max_leaf_nodes=8, max_iter=600, min_samples_leaf=200,
        early_stopping=True, n_iter_no_change=30, random_state=0,
    ).fit(x2[tr], y[tr], X_val=x2[va], y_val=y[va])
    hits = {"athlete_rate": [1 / (1 + np.exp(-x1[:, 0]))],
            "trees": [trees1.predict_proba(x1)[:, 1]],
            "trees_rich": [trees2.predict_proba(x2)[:, 1]],
            **{n: [outputs[n, s][0][seq, t] for s in v[2]] for n, v in VARIANTS.items()}}
    loss = {n: np.mean([log_loss(y[te], p[te]) for p in ps], 0) for n, ps in hits.items()}
    hit_scores = {n: {
        "log_loss": float(loss[n].mean()),
        "log_loss_seeds": [float(log_loss(y[te], p[te]).mean()) for p in ps],
        "auc": float(np.mean([roc_auc_score(y[te], p[te]) for p in ps])),
        **{f"minus_{ref}": {"mean": float((loss[n] - loss[ref]).mean()),
                            "ci95": race_bootstrap(loss[n] - loss[ref], race[seq][te])}
           for ref in ("athlete_rate", "trees", "gpt_memoryless")},
    } for n, ps in hits.items()}

    # --- how long ---
    seq, t = np.nonzero(data["timed"].numpy())
    z, scale = data["value"].numpy()[seq, t], data["scale"].numpy()[seq, t]
    target = z * scale
    tr, va, te = (split[seq] == s for s in ("train", "val", "test"))
    x = past[seq, t]
    trees = HistGradientBoostingRegressor(
        loss="absolute_error", learning_rate=0.1, max_leaf_nodes=16, max_iter=300,
        min_samples_leaf=100, early_stopping=True, n_iter_no_change=15, random_state=0,
    ).fit(x[tr], z[tr], X_val=x[va], y_val=z[va])
    group = time_groups(seqs)[seq, t]
    mean_so_far = past[seq, t, 3 * group] * scale
    durations = {"field_median": [np.zeros(len(z))], "mean_so_far": [mean_so_far],
                 "trees_rich": [trees.predict(x) * scale],
                 **{n: [outputs[n, s][1][seq, t] for s in v[2]]
                    for n, v in VARIANTS.items() if v[1] > 0}}
    parts = {"ski_lap_2_and_later": te & (group == 0) & (t > 0), "shots": te & (group > 0)}
    time_scores = {}
    for part, rows in parts.items():
        error = {n: np.mean([np.abs(p[rows] - target[rows]) for p in ps], 0)
                 for n, ps in durations.items()}
        time_scores[part] = {n: {
            "mae_pct": float(100 * e.mean()),
            "minus_trees_pct": {"mean": float(100 * (e - error["trees_rich"]).mean()),
                                "ci95": [100 * v for v in race_bootstrap(
                                    e - error["trees_rich"], race[seq][rows])]},
        } for n, e in error.items()}

    # --- where it looks, on races with four shootings ---
    model = models["gpt", 0]
    long = np.flatnonzero((split == "test") & (seqs.kind[:, -1] == SKI))
    for block in model.blocks:
        block.attention.keep_weights = True
    with torch.no_grad():
        model({k: v[long] for k, v in data.items()})
    attention = np.stack([b.attention.weights.mean((0, 1)).numpy() for b in model.blocks])

    hand = scaled_vectors(seqs)
    ranks = {s: retrieval_ranks(hand, seqs.meta, *p)[0] for s, p in PAIRS.items()}
    previews = [season_recognition(models["gpt", s], seqs, data) for s in SEEDS]
    report = {
        "parameters": sum(p.numel() for p in model.parameters()),
        "next_shot": hit_scores, "next_duration": time_scores,
        "recognition_preview": {
            "hand_made_8": {"mrr_val": mrr(ranks["val"]), "mrr_test": mrr(ranks["test"]),
                            "top1_test": float((ranks["test"] == 1).mean())},
            **{f"gpt_{v}": {k: float(np.mean([p[v][k] for p in previews])) for k in previews[0][v]}
               for v in ("raw", "whitened")}},
        "history": history, "attention": np.round(attention, 4).tolist(),
    }
    (RESULTS / "step3.json").write_text(json.dumps(report) + "\n")

    from .figures import step3
    step3(report, RESULTS)
    for n, s in hit_scores.items():
        print(f"{n:15} logloss {s['log_loss']:.5f} auc {s['auc']:.4f}", *(
            f"| -{ref} {1000 * s[f'minus_{ref}']['mean']:+.2f} "
            f"[{1000 * s[f'minus_{ref}']['ci95'][0]:+.2f},{1000 * s[f'minus_{ref}']['ci95'][1]:+.2f}]"
            for ref in ("athlete_rate", "trees", "gpt_memoryless")))
    for part, scores in time_scores.items():
        for n, s in scores.items():
            print(part, f"{n:15} MAE {s['mae_pct']:.3f} %  vs trees "
                  f"{s['minus_trees_pct']['mean']:+.3f} {np.round(s['minus_trees_pct']['ci95'], 3)}")
    print(json.dumps(report["recognition_preview"], indent=1))


if __name__ == "__main__":
    main()
