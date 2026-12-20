"""The hand-written attention is right, and the model cannot see the future."""

import pytest

torch = pytest.importorskip("torch")

from research.race_lm.sequences import build
from research.race_lm.transformer import Config, RaceGPT, SelfAttention, attention_mask, tensors


def test_attention_matches_pytorch():
    torch.manual_seed(0)
    layer = SelfAttention(Config(dropout=0.0))
    x, allowed = torch.randn(3, 25, 64), attention_mask("causal")
    q, k, v = layer.qkv(x).view(3, 25, 3, 4, 16).permute(2, 0, 3, 1, 4)
    expected = torch.nn.functional.scaled_dot_product_attention(q, k, v, attn_mask=allowed)
    expected = layer.out(expected.transpose(1, 2).reshape(3, 25, 64))
    assert torch.allclose(layer(x, allowed), expected, atol=1e-5)


@pytest.mark.parametrize(("mask", "leaks"), [("causal", False), ("none", True)])
def test_future_events_do_not_change_the_past(mask, leaks):
    seqs = build()
    rows = {k: v[-64:].clone() for k, v in tensors(seqs, 50).items()}
    torch.manual_seed(0)
    model = RaceGPT(Config(mask=mask)).eval()
    with torch.no_grad():
        before = torch.stack(model(rows))
        # Rewrite what happened from event 9 on: it is read from position 10 on.
        rows["measures"][:, 10:] += 1
        after = torch.stack(model(rows))
    same_past = torch.allclose(before[..., :10], after[..., :10], atol=1e-6)
    assert same_past != leaks
    assert not torch.allclose(before[..., 10:], after[..., 10:], atol=1e-6)


def test_inputs_are_shifted():
    seqs = build()
    data = tensors(seqs, 50)
    missed = torch.tensor(seqs.hit == 0).float()
    assert torch.equal(data["measures"][:, 1:, 2], missed[:, :-1])
    assert (data["measures"][:, 0] == 0).all()
