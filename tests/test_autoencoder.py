"""The training loop is sound: a linear autoencoder finds the PCA optimum."""

import numpy as np
import pytest

pytest.importorskip("torch")
from sklearn.decomposition import PCA

from research.race_lm.autoencoder import train, whiten


def test_linear_autoencoder_matches_pca():
    import torch

    rng = np.random.default_rng(0)
    x = rng.normal(size=(2000, 8)) @ rng.normal(size=(8, 8))
    x = (x - x.mean(0)) / x.std(0)
    pca = PCA(3).fit(x)
    optimum = ((pca.inverse_transform(pca.transform(x)) - x) ** 2).mean()
    model = train(x, x, code=3, seeds=2)
    with torch.no_grad():
        rebuilt = model(torch.tensor(x, dtype=torch.float32)).numpy()
    errors = ((rebuilt - x) ** 2).mean((1, 2))          # one per seed
    assert (optimum <= errors + 1e-6).all() and (errors < optimum * 1.03).all()
    assert not np.allclose(rebuilt[0], rebuilt[1], atol=1e-6)       # independent networks


def test_whitening():
    rng = np.random.default_rng(0)
    codes = rng.normal(size=(500, 3)) @ rng.normal(size=(3, 3)) + 5
    white = whiten(codes, np.arange(500) < 400)
    assert np.allclose(np.cov(white[:400].T), np.eye(3), atol=1e-6)
