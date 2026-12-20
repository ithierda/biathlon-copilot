"""Step 4: an athlete embedding trained so that races of the same athlete land close together.

A batch holds P athletes of one gender, each with two disjoint groups of races (two "views").
InfoNCE asks: given view A of an athlete, which of the P views B is the same person? The other
P - 1 athletes of the batch are the negatives. This is the loss of CLIP, with two groups of
races instead of an image and its caption.

Identity is used during training, so the honest linear rival is LDA, which uses it too.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import polars as pl
import torch
from torch import nn

from .transformer import Config, RaceGPT


@dataclass(frozen=True)
class Setting:
    encoder: str = "pretrained"     # pretrained | scratch | both (pretrained + 8) | measures
    dim: int = 32
    races: int = 4                  # races averaged in each view
    temperature: float = 0.1
    negatives: bool = True          # False: only attract, to show the collapse
    athletes: int = 64


class SequenceEncoder(nn.Module):
    """Mean state of the race GPT, with or without the 8 measures, then a linear projection."""

    def __init__(self, dim: int, weights: dict | None = None, with_measures: bool = False):
        super().__init__()
        self.gpt = RaceGPT(Config())
        if weights is not None:
            self.gpt.load_state_dict(weights)
        self.with_measures = with_measures
        self.project = nn.Linear(self.gpt.config.width + 8 * with_measures, dim)

    def forward(self, batch: dict[str, torch.Tensor]) -> torch.Tensor:
        real = (batch["next_kind"] != self.gpt.kind.num_embeddings - 1)[..., None]
        # The past shooting level would give the athlete away: it is always hidden here.
        batch = {**batch, "level": torch.zeros_like(batch["level"])}
        pooled = (self.gpt.states(batch) * real).sum(1) / real.sum(1)
        if self.with_measures:
            pooled = torch.cat([pooled, batch["hand"]], 1)
        return self.project(pooled)


class MeasuresEncoder(nn.Module):
    """Same loss on the 8 hand-made measures: what do full sequences add?"""

    def __init__(self, dim: int):
        super().__init__()
        self.network = nn.Sequential(nn.Linear(8, 64), nn.GELU(), nn.Dropout(0.1),
                                     nn.Linear(64, 64), nn.GELU(), nn.Linear(64, dim))

    def forward(self, batch: dict[str, torch.Tensor]) -> torch.Tensor:
        return self.network(batch["hand"])


def unit(x: torch.Tensor) -> torch.Tensor:
    return nn.functional.normalize(x, dim=-1)


def info_nce(a: torch.Tensor, b: torch.Tensor, temperature: float,
             negatives: bool = True) -> torch.Tensor:
    """a[i] and b[i] are the same athlete; every other row is somebody else.

    A classification among P candidates, both ways (A finds B, B finds A). The temperature
    sharpens the softmax: the lower it is, the more the closest rivals weigh.
    """
    similarity = unit(a) @ unit(b).T / temperature
    if not negatives:
        return -similarity.diagonal().mean()
    target = torch.arange(len(a), device=a.device)
    return (nn.functional.cross_entropy(similarity, target)
            + nn.functional.cross_entropy(similarity.T, target)) / 2


class Pairs:
    """Draws batches of (athletes, 2 views, races) row numbers from the training seasons."""

    def __init__(self, meta: pl.DataFrame, setting: Setting, seed: int):
        self.rng, self.setting = np.random.default_rng(seed), setting
        rows = meta.with_row_index("row").filter(pl.col("split") == "train")
        self.by_gender = [
            [part["row"].to_numpy().astype(np.int64) for _, part in group.group_by("ibu_id", maintain_order=True)
             if part.height >= 2 * setting.races]
            for _, group in rows.group_by("category", maintain_order=True)]

    def draw(self) -> np.ndarray:
        """One gender per batch: telling men from women would be too easy a negative."""
        pool = self.by_gender[self.rng.integers(len(self.by_gender))]
        size = min(self.setting.athletes, len(pool))
        chosen = self.rng.choice(len(pool), size, replace=False)
        m = self.setting.races
        return np.stack([self.rng.choice(pool[i], 2 * m, replace=False) for i in chosen]
                        ).reshape(size, 2, m)


def embed(encoder: nn.Module, data: dict[str, torch.Tensor]) -> np.ndarray:
    """One unit vector per race."""
    encoder.eval()
    with torch.no_grad():
        parts = [unit(encoder({k: v[i:i + 2048] for k, v in data.items()}))
                 for i in range(0, len(data["kind"]), 2048)]
    return torch.cat(parts).cpu().double().numpy()


def make_encoder(setting: Setting, weights: dict | None = None) -> nn.Module:
    if setting.encoder == "measures":
        return MeasuresEncoder(setting.dim)
    return SequenceEncoder(setting.dim, None if setting.encoder == "scratch" else weights,
                           with_measures=setting.encoder == "both")


def train(data: dict[str, torch.Tensor], meta: pl.DataFrame, setting: Setting, seed: int,
          validate, weights: dict | None = None, steps: int = 600, every: int = 100
          ) -> tuple[nn.Module, list]:
    """`data` already on its device. `validate(encoder)` -> score, higher is better.

    The best step on validation is kept, or the last one without negatives: there the point
    is to show where the loss leads.
    """
    # Pretrained weights need small steps, or they are forgotten before they help.
    lr = 1e-3 if setting.encoder == "measures" else 3e-4
    torch.manual_seed(seed)
    device = data["kind"].device
    encoder = make_encoder(setting, weights).to(device)
    optimizer = torch.optim.AdamW(encoder.parameters(), lr=lr, weight_decay=0.05)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, lr, total_steps=steps,
                                                   pct_start=0.1)
    pairs, best, kept, history = Pairs(meta, setting, seed), -np.inf, None, []
    for step in range(1, steps + 1):
        encoder.train()
        rows = pairs.draw()
        index = torch.tensor(rows.reshape(-1), device=device)
        z = unit(encoder({k: v[index] for k, v in data.items()}))
        views = z.view(*rows.shape, -1).mean(2)                      # (athletes, 2, dim)
        loss = info_nce(views[:, 0], views[:, 1], setting.temperature, setting.negatives)
        optimizer.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(encoder.parameters(), 1.0)
        optimizer.step()
        schedule.step()
        if step % every == 0:
            score = validate(encoder)
            history.append([step, loss.item(), score])
            if score > best or not setting.negatives:
                best = score
                kept = {k: v.clone() for k, v in encoder.state_dict().items()}
    encoder.load_state_dict(kept)
    return encoder.eval(), history
