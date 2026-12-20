"""A GPT in miniature that reads a race event by event and predicts the next one.

Position 0 holds what is known at the start (discipline, gender, past shooting level of the
athlete); position i holds event i-1. The output at position i predicts event i: hit or miss
for a shot, and how long the event takes. Attention is written out by hand on purpose.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
import torch
from torch import nn

from .baselines import prior_rates
from .sequences import MAX_LEN, SHOTS, SKI, Sequences

DISCIPLINES = ("SP", "PU", "MS", "IN", "SI")
KINDS = 3
PAD_KIND = KINDS                    # also the "kind" of position 0


@dataclass(frozen=True)
class Config:
    width: int = 64
    heads: int = 4
    layers: int = 2
    dropout: float = 0.1
    mask: str = "causal"            # causal | memoryless (ablation) | none (leaks, demo only)


class SelfAttention(nn.Module):
    """softmax(Q K^T / sqrt(d)) V, with several heads side by side."""

    def __init__(self, config: Config):
        super().__init__()
        assert config.width % config.heads == 0
        self.heads = config.heads
        self.qkv = nn.Linear(config.width, 3 * config.width)
        self.out = nn.Linear(config.width, config.width)
        self.dropout = nn.Dropout(config.dropout)
        self.weights: torch.Tensor | None = None        # last attention map, for the figures
        self.keep_weights = False

    def forward(self, x: torch.Tensor, allowed: torch.Tensor) -> torch.Tensor:
        batch, length, width = x.shape
        # (batch, length, 3 * width) -> three tensors (batch, heads, length, width / heads)
        q, k, v = self.qkv(x).view(batch, length, 3, self.heads, -1).permute(2, 0, 3, 1, 4)
        # How much position i (row) looks at position j (column). Dividing by sqrt(d) keeps the
        # scores around 1, otherwise the softmax saturates and its gradient vanishes.
        scores = q @ k.transpose(-2, -1) / math.sqrt(q.shape[-1])
        scores = scores.masked_fill(~allowed, float("-inf"))     # forbidden = weight 0
        weights = scores.softmax(-1)
        if self.keep_weights:
            self.weights = weights.detach()
        mixed = self.dropout(weights) @ v
        return self.out(mixed.transpose(1, 2).reshape(batch, length, width))


class Block(nn.Module):
    """Attention mixes positions, the feed-forward layer then works on each one alone."""

    def __init__(self, config: Config):
        super().__init__()
        self.norm1, self.norm2 = nn.LayerNorm(config.width), nn.LayerNorm(config.width)
        self.attention = SelfAttention(config)
        self.feed_forward = nn.Sequential(
            nn.Linear(config.width, 4 * config.width), nn.GELU(),
            nn.Linear(4 * config.width, config.width))
        self.dropout = nn.Dropout(config.dropout)

    def forward(self, x: torch.Tensor, allowed: torch.Tensor) -> torch.Tensor:
        x = x + self.dropout(self.attention(self.norm1(x), allowed))
        return x + self.dropout(self.feed_forward(self.norm2(x)))


def attention_mask(kind: str, length: int = MAX_LEN) -> torch.Tensor:
    """allowed[i, j]: may position i look at position j?"""
    if kind == "none":
        return torch.ones(length, length, dtype=torch.bool)
    if kind == "memoryless":             # itself and the start context, nothing in between
        allowed = torch.eye(length, dtype=torch.bool)
        allowed[:, 0] = True
        return allowed
    return torch.ones(length, length, dtype=torch.bool).tril()


class RaceGPT(nn.Module):
    def __init__(self, config: Config):
        super().__init__()
        self.config = config
        width = config.width
        # The event just read...
        self.kind = nn.Embedding(KINDS + 1, width)
        self.shot = nn.Embedding(SHOTS + 1, width)
        self.measures = nn.Linear(3, width)              # duration, duration known?, missed?
        # ...and what the rules already say about the next one.
        self.next_kind = nn.Embedding(KINDS + 1, width)
        self.next_shot = nn.Embedding(SHOTS + 1, width)
        self.position = nn.Embedding(MAX_LEN, width)
        self.context = nn.Linear(len(DISCIPLINES) + 1, width)
        self.level = nn.Linear(3, width)                 # past hit rates, known?
        self.dropout = nn.Dropout(config.dropout)
        self.blocks = nn.ModuleList(Block(config) for _ in range(config.layers))
        self.norm = nn.LayerNorm(width)
        self.hit_head = nn.Linear(width, 1)
        self.time_head = nn.Linear(width, 1)
        self.register_buffer("allowed", attention_mask(config.mask))
        self.apply(self._init)

    @staticmethod
    def _init(module: nn.Module) -> None:
        if isinstance(module, nn.Linear | nn.Embedding):
            nn.init.normal_(module.weight, std=0.02)
            if isinstance(module, nn.Linear):
                nn.init.zeros_(module.bias)

    def states(self, batch: dict[str, torch.Tensor]) -> torch.Tensor:
        """One vector per position, each a summary of the race up to there."""
        x = (self.kind(batch["kind"]) + self.shot(batch["shot"])
             + self.measures(batch["measures"])
             + self.next_kind(batch["next_kind"]) + self.next_shot(batch["next_shot"])
             + self.position.weight)
        start = self.context(batch["context"]) + self.level(batch["level"])
        x = torch.cat([x[:, :1] + start[:, None], x[:, 1:]], 1)
        x = self.dropout(x)
        for block in self.blocks:
            x = block(x, self.allowed)
        return self.norm(x)

    def forward(self, batch: dict[str, torch.Tensor]) -> tuple[torch.Tensor, torch.Tensor]:
        """(logit of a hit, standardised duration) of the event at each position."""
        states = self.states(batch)
        return self.hit_head(states)[..., 0], self.time_head(states)[..., 0]


def time_groups(seqs: Sequences) -> np.ndarray:
    """Events whose durations share a scale: ski, then first / other shots by position."""
    return np.where(seqs.kind == SKI, 0, 2 * seqs.kind - (seqs.shot_nr == 1))


def tensors(seqs: Sequences, prior_strength: float) -> dict[str, torch.Tensor]:
    """Inputs and targets, already shifted by one: input i never contains event i."""
    train = (seqs.meta["split"] == "train").to_numpy()
    real = seqs.kind >= 0
    group = time_groups(seqs)
    scale = np.ones(5)
    for g in range(5):
        scale[g] = seqs.value[train][(group[train] == g) & seqs.known[train]].std()
    value = np.where(real, seqs.value / scale[np.clip(group, 0, 4)], 0)

    def shifted(a: np.ndarray, start) -> np.ndarray:
        return np.concatenate([np.full((len(a), 1), start, a.dtype), a[:, :-1]], 1)

    kind = np.where(real, seqs.kind, PAD_KIND)
    measures = np.stack([value, seqs.known.astype(float), (seqs.hit == 0).astype(float)], -1)
    rates = prior_rates(seqs, prior_strength)
    level = np.log(rates / (1 - rates))
    level = (level - level[train].mean(0)) / level[train].std(0)
    discipline = seqs.meta["discipline"].to_numpy()
    context = np.stack([*(discipline == d for d in DISCIPLINES),
                        (seqs.meta["category"] == "SW").to_numpy()], 1)
    floats = {
        "measures": np.concatenate([np.zeros((len(kind), 1, 3)), measures[:, :-1]], 1),
        "context": context, "level": np.concatenate([level, np.ones((len(level), 1))], 1),
        "value": value, "scale": scale[np.clip(group, 0, 4)],
    }
    integers = {"kind": shifted(kind, PAD_KIND), "shot": shifted(seqs.shot_nr, 0),
                "next_kind": kind, "next_shot": seqs.shot_nr, "hit": seqs.hit}
    return {**{k: torch.tensor(v, dtype=torch.float32) for k, v in floats.items()},
            **{k: torch.tensor(v, dtype=torch.long) for k, v in integers.items()},
            "timed": torch.tensor(seqs.known & real), "is_shot": torch.tensor(seqs.hit >= 0)}


def losses(model: RaceGPT, batch: dict[str, torch.Tensor]) -> tuple[torch.Tensor, torch.Tensor]:
    """(binary cross-entropy on shots, Huber loss on durations).

    Huber rather than squared error: a few shots take far longer than the others.
    """
    hit, time = model(batch)
    shots, timed = batch["is_shot"], batch["timed"]
    hit_loss = nn.functional.binary_cross_entropy_with_logits(
        hit, batch["hit"].clamp(min=0).float(), reduction="none")
    time_loss = nn.functional.huber_loss(time, batch["value"], reduction="none")
    return (hit_loss * shots).sum() / shots.sum(), (time_loss * timed).sum() / timed.sum()


def train(data: dict[str, torch.Tensor], split: np.ndarray, config: Config, time_weight: float,
          seed: int, epochs: int = 20, patience: int = 5, lr: float = 2e-3) -> tuple[RaceGPT, list]:
    """Teacher forcing: the true past is the input, so one pass trains all 25 positions."""
    torch.manual_seed(seed)
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    model = RaceGPT(config).to(device)
    data = {k: v.to(device) for k, v in data.items()}
    rows = {s: torch.tensor(np.flatnonzero(split == s)).to(device) for s in ("train", "val")}
    val = {k: v[rows["val"]] for k, v in data.items()}
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=0.05)
    steps = epochs * math.ceil(len(rows["train"]) / 256)
    schedule = torch.optim.lr_scheduler.LambdaLR(optimizer, lambda i: min(
        (i + 1) / 100, 0.5 * (1 + math.cos(math.pi * min(i / steps, 1)))))
    best, kept, waited, history = float("inf"), None, 0, []
    for _ in range(epochs):
        model.train()
        order = rows["train"][torch.randperm(len(rows["train"])).to(device)]
        total = torch.zeros((), device=device)
        for index in order.split(256):
            batch = {k: v[index] for k, v in data.items()}
            # Hide the athlete's past level now and then: the model must also cope without it.
            hidden = torch.rand(len(index), device=device) < 0.2
            batch["level"] = batch["level"].masked_fill(hidden[:, None], 0.0)
            hit_loss, time_loss = losses(model, batch)
            loss = hit_loss + time_weight * time_loss
            optimizer.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            schedule.step()
            total += hit_loss.detach() * len(index)
        model.eval()
        with torch.no_grad():
            hit_loss, time_loss = (v.item() for v in losses(model, val))
        history.append([total.item() / len(order), hit_loss, time_loss])
        score = hit_loss + time_weight * time_loss
        if score < best - 1e-5:
            best, waited = score, 0
            kept = {k: v.clone() for k, v in model.state_dict().items()}
        else:
            waited += 1
            if waited == patience:
                break
    model.load_state_dict(kept)
    return model.cpu().eval(), history
