"""Sequences of the deep learning study: layout, and no look into the future."""

import numpy as np
import pytest

from research.race_lm.sequences import PRONE, SKI, STANDING, build


@pytest.fixture(scope="module")
def seqs():
    return build()


def test_layout(seqs):
    sprint = int(np.flatnonzero((seqs.meta["discipline"] == "SP").to_numpy())[0])
    bout = [PRONE] * 5
    stand = [STANDING] * 5
    assert seqs.kind[sprint, :13].tolist() == [SKI, *bout, SKI, *stand, SKI]
    assert (seqs.kind[sprint, 13:] == -1).all()
    assert seqs.shot_nr[sprint, :7].tolist() == [0, 1, 2, 3, 4, 5, 0]
    assert ((seqs.hit >= 0) == (seqs.kind > SKI)).all()


def test_splits_follow_time(seqs):
    last = {s: seqs.meta.filter(split=s)["start"] for s in ("train", "val", "test")}
    assert last["train"].max() < last["val"].min() <= last["val"].max() < last["test"].min()


def test_features_ignore_the_future(seqs):
    baselines = pytest.importorskip("research.race_lm.baselines")
    from copy import deepcopy

    rates = baselines.prior_rates(seqs, 100)
    x, _, seq = baselines.shot_table(seqs, rates)
    altered = deepcopy(seqs)
    race, cut = 12_000, 9          # flip everything from event 9 on in one race
    future = np.arange(altered.kind.shape[1]) >= cut
    shots = future & (altered.hit[race] >= 0)
    altered.hit[race, shots] = 1 - altered.hit[race, shots]
    altered.value[race, future] += 1
    x2, _, _ = baselines.shot_table(altered, rates)
    t = np.nonzero(seqs.is_shot)[1]
    up_to_cut = (seq != race) | (t <= cut)
    assert np.array_equal(x[up_to_cut], x2[up_to_cut])
    # Prior rates: that race changes later races of the athlete only, never itself.
    moved = np.flatnonzero((baselines.prior_rates(altered, 100) != rates).any(1))
    athlete = seqs.meta["ibu_id"].to_numpy()
    assert (moved > race).all() and (athlete[moved] == athlete[race]).all()
