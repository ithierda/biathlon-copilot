"""Figures of the study (static PNG, light background, labels in French like the docs)."""

from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import polars as pl

INK, MUTED, GRID, AXIS = "#191919", "#666666", "#e7e7e7", "#c2c2c2"
BLUE, ORANGE = "#257de0", "#f47230"
plt.rcParams.update({
    "font.size": 10, "text.color": INK, "axes.labelcolor": MUTED, "xtick.color": MUTED,
    "ytick.color": INK, "axes.edgecolor": AXIS, "axes.spines.top": False,
    "axes.spines.right": False, "axes.titlelocation": "left", "axes.titlesize": 12,
    "axes.titleweight": "bold", "savefig.dpi": 160, "savefig.bbox": "tight",
})


def french(value: float, digits: int) -> str:
    return f"{value:.{digits}f}".replace(".", ",").replace("-", "−")


def next_shot(report: dict, out: Path) -> None:
    names = {"position": "Moyenne couché / debout", "athlete_rate": "Niveau de l'athlète",
             "logistic": "Régression logistique", "boosting": "Arbres (boosting)"}
    scores = report["next_shot"]["test_scores"]
    fig, ax = plt.subplots(figsize=(7.5, 2.8))
    for y, key in enumerate(names):
        s = scores[key]
        low, high = (1000 * v for v in s["ci95"])
        mid = 1000 * s["log_loss_minus_athlete_rate"]
        ax.plot([low, high], [y, y], color=BLUE, lw=2, solid_capstyle="round")
        ax.plot(mid, y, "o", color=BLUE, ms=8)
        ax.text(1.02, y, f"AUC {french(s['auc'], 3)}", transform=ax.get_yaxis_transform(),
                va="center", color=MUTED)
    ax.axvline(0, color=AXIS, lw=1, zorder=0)
    ax.set_yticks(range(len(names)), names.values())
    ax.set_ylim(len(names) - 0.5, -0.5)
    ax.tick_params(axis="y", length=0)
    ax.grid(axis="x", color=GRID, lw=0.8)
    ax.set_axisbelow(True)
    ax.set_xlabel("Écart de log-loss avec le niveau de l'athlète, × 1000 (à gauche = mieux)")
    ax.set_title("Prédire le prochain tir")
    fig.savefig(out)
    plt.close(fig)


def recognise(report: dict, out: Path) -> None:
    scores = report["recognise_athlete"]["scores"]
    names = {"ski_only": "Vitesse à ski seule", "pca_2": "ACP, 2 dimensions",
             "pca_3": "ACP, 3 dimensions", "pca_4": "ACP, 4 dimensions",
             "pca_6": "ACP, 6 dimensions", "all_8_features": "Les 8 mesures"}
    fig, ax = plt.subplots(figsize=(7.5, 3.2))
    values = [100 * scores[k]["test"]["top1"] for k in names]
    ax.barh(range(len(names)), values, height=0.55, color=BLUE)
    for y, v in enumerate(values):
        ax.text(v + 0.8, y, f"{v:.0f} %", va="center")
    chance = 100 * scores["pca_2"]["test"]["chance_top1"]
    ax.axvline(chance, color=INK, lw=1)
    ax.text(chance + 0.6, len(names) - 0.42, f"hasard : {french(chance, 1)} %", color=MUTED,
            va="center", fontsize=9)
    ax.set_yticks(range(len(names)), names.values())
    ax.set_ylim(len(names) - 0.2, -0.6)
    ax.tick_params(axis="y", length=0)
    ax.set_xlim(0, max(values) * 1.15)
    ax.set_xlabel("Athlètes retrouvés au premier rang, de 2024-25 à 2025-26 (%)")
    ax.set_title("Reconnaître un athlète d'une saison à l'autre")
    fig.savefig(out)
    plt.close(fig)


def athlete_map(report: dict, codes: np.ndarray, meta: pl.DataFrame, out: Path) -> None:
    rows = meta.with_row_index("row").filter(pl.col("season") == "2526")
    people = [(part["name"][0], part["category"][0], part.height,
               codes[part["row"].to_numpy(), :2].mean(0))
              for _, part in rows.group_by("ibu_id", maintain_order=True) if part.height >= 10]
    points = np.stack([p[3] for p in people])
    fig, ax = plt.subplots(figsize=(7.5, 5.5))
    for category, color, label in (("SW", BLUE, "Femmes"), ("SM", ORANGE, "Hommes")):
        at = [i for i, p in enumerate(people) if p[1] == category]
        ax.scatter(*points[at].T, s=52, color=color, edgecolor="white", lw=1, label=label)
    explained = report["recognise_athlete"]["pca_explained"]
    # Wording read from the loadings in step1.json; check it if the data change.
    ax.set_xlabel("← tire vite, skie vite          tire lentement, skie lentement →\n"
                  f"Axe 1 ({100 * explained[0]:.0f} % de la variance)")
    ax.set_ylabel(f"Axe 2 ({100 * explained[1]:.0f} %)\n"
                  "← plutôt skieur          plutôt tireur rapide →")
    ax.tick_params(axis="y", colors=MUTED)
    ax.grid(color=GRID, lw=0.8)
    ax.set_axisbelow(True)
    ax.legend(frameon=False, loc="upper left", bbox_to_anchor=(0, 1.0), ncols=2)
    ax.margins(0.1)
    ax.set_title("Profils moyens 2025-26 (ACP, au moins 10 courses)")
    label_outliers(ax, points, [p[0].title() for p in people])
    fig.savefig(out)
    plt.close(fig)


def label_outliers(ax, points: np.ndarray, names: list[str], count: int = 12) -> None:
    """Name the points furthest from the middle, only where the text covers nothing."""
    fig = ax.figure
    fig.canvas.draw()
    pixels = ax.transData.transform(points)
    taken = [ax.get_legend().get_window_extent()]
    z = (points - points.mean(0)) / points.std(0)
    for i in np.argsort(-np.linalg.norm(z, axis=1)):
        for shift, align in ((7, "left"), (-7, "right")):
            text = ax.annotate(names[i], points[i], xytext=(shift, 0), fontsize=8,
                               textcoords="offset points", va="center", ha=align)
            box = text.get_window_extent()
            covered = any(box.padded(4).contains(*xy) for j, xy in enumerate(pixels) if j != i)
            inside = ax.bbox.contains(box.x0, box.y0) and ax.bbox.contains(box.x1, box.y1)
            if inside and not covered and not any(box.overlaps(t) for t in taken):
                taken.append(box)
                break
            text.remove()
        if len(taken) > count:
            return


def step1(report: dict, codes: np.ndarray, meta: pl.DataFrame, results: Path) -> None:
    next_shot(report, results / "step1_next_shot.png")
    recognise(report, results / "step1_recognise.png")
    athlete_map(report, codes, meta, results / "step1_map.png")


def step2(report: dict, results: Path) -> None:
    dims = report["dims"]
    ks = [int(k) for k in dims]
    models = {"pca": ("ACP", INK), "ae": ("Autoencodeur", BLUE),
              "dae": ("Autoencodeur débruiteur", ORANGE)}
    panels = (
        ("Erreur de reconstruction (plus bas = mieux)", lambda r: r["mse"]["test"]),
        ("Athlètes retrouvés au premier rang (%)", lambda r: 100 * r["profile"]["top1_test"]),
    )
    fig, axes = plt.subplots(1, 2, figsize=(9.5, 3.6))
    for ax, (title, score) in zip(axes, panels, strict=True):
        for name, (label, color) in models.items():
            ax.plot(ks, [score(m[name]) for m in dims.values()], "o-", color=color, lw=2, ms=7,
                    mec="white", label=label)
        ax.set_title(title, fontsize=10.5)
        ax.set_xticks(ks)
        ax.set_xlabel("Dimensions du code")
        ax.set_ylim(0)
        ax.tick_params(axis="y", colors=MUTED)
        ax.grid(axis="y", color=GRID, lw=0.8)
        ax.set_axisbelow(True)
    handles, labels = axes[0].get_legend_handles_labels()
    fig.legend(handles, labels, frameon=False, loc="lower center", ncols=3,
               bbox_to_anchor=(0.5, -0.09))
    fig.tight_layout()
    fig.savefig(results / "step2_autoencoder.png")
    plt.close(fig)


def step3(report: dict, results: Path) -> None:
    _next_event_scores(report, results / "step3_scores.png")
    _attention_map(report, results / "step3_attention.png")


def _next_event_scores(report: dict, out: Path) -> None:
    hit, duration = report["next_shot"], report["next_duration"]["ski_lap_2_and_later"]
    panels = (
        ("Prochain tir : log-loss, écart × 1000\navec le niveau de l'athlète",
         {"trees": "Arbres (étape 1)", "trees_rich": "Arbres, passé détaillé",
          "gpt": "Transformer, tir + durées", "gpt_hits_only": "Transformer, tir seul"},
         lambda n: (1000 * hit[n]["minus_athlete_rate"]["mean"],
                    [1000 * v for v in hit[n]["minus_athlete_rate"]["ci95"]])),
        ("Prochain tour de ski : erreur en %,\nécart avec les arbres",
         {"mean_so_far": "Moyenne des tours passés", "trees_rich": "Arbres, passé détaillé",
          "gpt_memoryless": "Transformer sans mémoire", "gpt": "Transformer"},
         lambda n: (duration[n]["minus_trees_pct"]["mean"],
                    duration[n]["minus_trees_pct"]["ci95"])),
    )
    fig, axes = plt.subplots(1, 2, figsize=(10.5, 3.1))
    for ax, (title, names, score) in zip(axes, panels, strict=True):
        for y, name in enumerate(names):
            mid, interval = score(name)
            ax.plot(interval, [y, y], color=BLUE, lw=2, solid_capstyle="round")
            ax.plot(mid, y, "o", color=BLUE, ms=8)
        ax.axvline(0, color=AXIS, lw=1, zorder=0)
        ax.set_yticks(range(len(names)), names.values())
        ax.set_ylim(len(names) - 0.5, -0.5)
        ax.tick_params(axis="y", length=0)
        ax.grid(axis="x", color=GRID, lw=0.8)
        ax.set_axisbelow(True)
        ax.set_title(title, fontsize=10.5)
        ax.set_xlabel("← mieux")
    fig.tight_layout(w_pad=2)
    fig.savefig(out)
    plt.close(fig)


def _attention_map(report: dict, out: Path) -> None:
    from matplotlib.colors import LinearSegmentedColormap

    weights = np.array(report["attention"])
    blues = LinearSegmentedColormap.from_list("blues", ["#ffffff", "#84b9f3", BLUE, "#0e3d7e"])
    read = ["départ", *(["ski", *"12345"] * 4)]             # what each position has just read
    predicted = [*(["ski", *"12345"] * 4), "ski"]           # what it has to predict
    fig, axes = plt.subplots(1, len(weights), figsize=(11, 5.6))
    for i, (ax, w) in enumerate(zip(axes, weights, strict=True)):
        shown = np.where(np.tril(np.ones_like(w)) > 0, w, np.nan)
        image = ax.imshow(shown, cmap=blues, vmin=0, vmax=0.5)
        ax.set_title(f"Couche {i + 1}", fontsize=10.5)
        ax.set_xticks(range(25), read, rotation=90, fontsize=7)
        ax.set_yticks(range(25), predicted, fontsize=7)
        ax.set_xlabel("Événement regardé")
        ax.tick_params(length=0)
    axes[0].set_ylabel("Événement à prédire")
    fig.colorbar(image, ax=axes, shrink=0.6, label="Poids d'attention moyen")
    fig.savefig(out)
    plt.close(fig)


def step4(report: dict, results: Path) -> None:
    """Share of athletes found first, test season; grey = no training on identity."""
    names = {
        "hand_8": ("8 mesures brutes", MUTED),
        "gpt_states": ("États du transformer (étape 3)", MUTED),
        "lda_hand": ("LDA sur les 8 mesures", ORANGE),
        "lda_both": ("LDA sur mesures + états", ORANGE),
        "measures": ("Contrastif : 8 mesures", BLUE),
        "scratch": ("Contrastif : séquences, sans pré-entraînement", BLUE),
        "pretrained": ("Contrastif : séquences, pré-entraîné", BLUE),
        "both": ("Contrastif : séquences + 8 mesures", BLUE),
    }
    fig, ax = plt.subplots(figsize=(8.5, 3.8))
    for y, (name, (_, color)) in enumerate(names.items()):
        top1 = 100 * report["scores"][name]["top1_test"]
        ax.barh(y, top1, height=0.62, color=color)
        ax.text(top1 + 0.8, y, f"{top1:.0f} %", va="center", color=INK, fontsize=9)
    ax.set_yticks(range(len(names)), [label for label, _ in names.values()])
    ax.invert_yaxis()
    ax.tick_params(axis="y", length=0)
    ax.set_xlabel("Athlètes retrouvés au premier rang, d'une saison à l'autre (%)")
    ax.grid(axis="x", color=GRID, lw=0.8)
    ax.set_axisbelow(True)
    handles = [plt.Rectangle((0, 0), 1, 1, color=c) for c in (MUTED, ORANGE, BLUE)]
    ax.legend(handles, ["Sans identité", "Linéaire, avec identité", "Contrastif, avec identité"],
              frameon=False, loc="upper center", bbox_to_anchor=(0.3, 1.15), ncols=3)
    fig.savefig(results / "step4_recognise.png")
    plt.close(fig)


def step5(report: dict, results: Path) -> None:
    _athlete_maps(report, results / "step5_map.png")
    _clusters(report, results / "step5_clusters.png")
    _calibration(report, results / "step5_calibration.png")


def _athlete_maps(report: dict, out: Path) -> None:
    """The same map three times, coloured by one quality each; blue is always the good side."""
    from matplotlib.colors import LinearSegmentedColormap

    diverging = LinearSegmentedColormap.from_list("div", [ORANGE, "#dcdcdc", BLUE])
    points = np.array(report["map"])
    z = np.array([p["measures"] for p in report["people"]])
    panels = (("Vitesse à ski", -z[:, 0]), ("Rythme de tir", -z[:, 4:6].mean(1)),
              ("Réussite au tir", z[:, 6:8].mean(1)))
    fig, axes = plt.subplots(1, 3, figsize=(11, 4.1))
    for ax, (title, value) in zip(axes, panels, strict=True):
        image = ax.scatter(*points.T, c=value, cmap=diverging, vmin=-2, vmax=2, s=34,
                           edgecolor="white", lw=0.6)
        ax.set_title(title, fontsize=10.5)
        ax.set_xticks([])
        ax.set_yticks([])
        for spine in ax.spines.values():
            spine.set_visible(False)
    bar = fig.colorbar(image, ax=axes, shrink=0.7, ticks=[-2, 0, 2])
    bar.ax.set_yticklabels(["faible", "moyen", "fort"])
    fig.savefig(out)
    plt.close(fig)


def _clusters(report: dict, out: Path) -> None:
    result = report["clustering"]
    panels = (("silhouette", "Séparation des groupes (silhouette)"),
              ("half_agreement", "Mêmes groupes sur deux moitiés ? (Rand ajusté)"))
    fig, axes = plt.subplots(1, 2, figsize=(10, 3.5))
    for ax, (name, title) in zip(axes, panels, strict=True):
        r = result[name]
        ax.fill_between(result["k"], r["no_groups_low"], r["no_groups_high"], color=GRID, lw=0,
                        label="Athlètes fictifs, sans groupes (95 %)")
        ax.plot(result["k"], r["planted"], "o-", color=ORANGE, lw=2, ms=6, mec="white",
                label="Athlètes fictifs, 4 vrais groupes")
        ax.plot(result["k"], r["real"], "o-", color=BLUE, lw=2, ms=7, mec="white",
                label="Vrais athlètes")
        ax.set_title(title, fontsize=10.5)
        ax.set_xlabel("Nombre de groupes demandé")
        ax.grid(axis="y", color=GRID, lw=0.8)
        ax.set_axisbelow(True)
    handles, labels = axes[0].get_legend_handles_labels()
    fig.tight_layout(rect=(0, 0, 1, 0.9), w_pad=2)
    fig.legend(handles, labels, frameon=False, loc="upper center", ncols=3)
    fig.savefig(out)
    plt.close(fig)


def _calibration(report: dict, out: Path) -> None:
    fig, ax = plt.subplots(figsize=(4.8, 4.3))
    ax.plot([68, 94], [68, 94], color=AXIS, lw=1, label="Prévision parfaite")
    for name, label, color in (("trees", "Arbres", ORANGE), ("gpt", "Transformer", BLUE)):
        c = report["calibration"][name]
        ax.plot(100 * np.array(c["predicted"]), 100 * np.array(c["observed"]), "o-", color=color,
                lw=2, ms=7, mec="white", label=label)
    ax.set_xlabel("Réussite annoncée (%)")
    ax.set_ylabel("Réussite observée (%)")
    ax.grid(color=GRID, lw=0.8)
    ax.set_axisbelow(True)
    ax.legend(frameon=False, loc="upper left")
    fig.savefig(out)
    plt.close(fig)
