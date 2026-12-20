"""The tools of the final evaluation answer correctly when the truth is known."""

import numpy as np
import pytest

pytest.importorskip("torch")

from research.race_lm.evaluate import FakeSeason, calibration, centred, cluster_scores, nearest


def test_calibration_tells_honest_from_overconfident():
    rng = np.random.default_rng(0)
    p = rng.uniform(0.6, 0.95, 40_000)
    y = (rng.random(len(p)) < p).astype(int)
    race = rng.integers(0, 50, len(p))
    honest = calibration(y, p, race)
    assert honest["calibration_error"] < 2 * honest["calibration_error_luck"]
    assert honest["race_surprise_std"] == pytest.approx(honest["race_surprise_std_luck"], rel=0.4)
    biased = calibration(y, np.clip(p + 0.04, 0, 1), race)
    assert biased["calibration_error"] > 5 * honest["calibration_error_luck"]


def test_neighbours_share_the_gender_and_exclude_oneself():
    rng = np.random.default_rng(0)
    gender = np.array(["SW", "SM"] * 20)
    close = nearest(rng.normal(size=(40, 4)), gender)
    assert (gender[close] == gender[:, None]).all()
    assert (close != np.arange(40)[:, None]).all()


def test_planted_groups_are_seen():
    rng = np.random.default_rng(0)
    gender = np.array(["SW", "SM"] * 60)
    races = [rng.normal(size=3) + 0.5 * rng.normal(size=(10, 3)) for _ in gender]
    fake = FakeSeason(races, gender, rng)

    def silhouette(share):
        means = np.stack([r.mean(0) for r in fake.draw(share)])
        return cluster_scores(centred(means, gender), rng)[:, 0].max()

    assert np.mean([silhouette(0.9) for _ in range(3)]) > silhouette(0.0) + 0.1
