"""InfoNCE by hand, and pairs that never mix athletes, genders or the two views."""

import numpy as np
import pytest

torch = pytest.importorskip("torch")

from research.race_lm.contrastive import Pairs, Setting, info_nce
from research.race_lm.sequences import build


def test_info_nce_by_hand():
    a = torch.tensor([[1.0, 0.0], [0.0, 2.0]])
    b = torch.tensor([[3.0, 0.0], [0.0, 1.0]])       # same directions: similarity = identity
    expected = -np.log(np.exp(1 / 0.5) / (np.exp(1 / 0.5) + 1))
    assert info_nce(a, b, 0.5).item() == pytest.approx(expected, abs=1e-6)
    # Everybody on the same point: no better than a guess among 2.
    same = torch.ones(2, 2)
    assert info_nce(same, same, 0.5).item() == pytest.approx(np.log(2), abs=1e-6)


def test_pairs():
    meta = build().meta
    athlete, gender, split = (meta[c].to_numpy() for c in ("ibu_id", "category", "split"))
    pairs = Pairs(meta, Setting(races=4), seed=0)
    for _ in range(5):
        rows = pairs.draw()
        assert (split[rows] == "train").all()
        assert len(np.unique(rows)) == rows.size
        assert len(np.unique(gender[rows])) == 1
        people = athlete[rows].reshape(len(rows), -1)
        assert (people == people[:, :1]).all() and len(np.unique(people[:, 0])) == len(rows)
