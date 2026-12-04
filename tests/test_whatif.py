import json
from pathlib import Path

import polars as pl

from copilot.whatif import Row, loop_costs, replay

FIX = json.loads((Path(__file__).parent / "fixtures" / "whatif_cases.json").read_text())


def test_reference_cases():
    rows = [Row(**r) for r in FIX["rows"]]
    for c in FIX["cases"]:
        assert replay(rows, c["delta"])[:15] == c["expected"]


def test_one_clean_shot_moves_up():
    rows = [Row("a", 100.0, 0, 25), Row("b", 110.0, 1, 25), Row("c", None, 2, 25)]
    out = replay(rows, {"b": -1})
    assert [x["id"] for x in out] == ["b", "a", "c"]
    assert out[0] == {"id": "b", "time": 85.0, "misses": 0, "rank": 1}
    assert out[2]["rank"] is None
    assert replay(rows, {"a": -3})[0]["misses"] == 0  # cannot go below zero misses


def test_loop_cost_removes_the_lane_passage_time():
    lb = pl.DataFrame({"ibu_id": ["a", "a", "b"], "penalties": [0, 2, 0],
                       "penalty_time_s": [5.0, 55.5, 6.0]})
    _, per = loop_costs(lb, "SP", 0)
    assert per == {"a": 25.0}  # (55.5 - 5.5) / 2: the ~5 s lane passage is not a loop
    assert loop_costs(lb, "IN", 60) == (60.0, {})
