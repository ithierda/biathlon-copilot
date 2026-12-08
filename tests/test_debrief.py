"""Coach agent: facts and angles are computed, the text is checked against them."""
import polars as pl

from copilot.agents.debrief import Debrief, check, facts, pick_angle, playbook, subjects, template

RACE = {"race_id": "R", "discipline": "SP", "category": "SW", "penalty_seconds": 0}


def _race(rows, discipline="SP"):
    """rows: (id, name, nat, rank, total_s, misses, ski_rank)"""
    results = pl.DataFrame({
        "entity": [r[0] for r in rows], "name": [r[1] for r in rows], "nat": [r[2] for r in rows],
        "rank": [r[3] for r in rows], "total_s": [r[4] for r in rows], "misses": [r[5] for r in rows],
        "behind_s": [r[4] - rows[0][4] for r in rows], "is_team": [False] * len(rows),
        "leg": [0] * len(rows), "pursuit_start_gap_s": [None] * len(rows),
    }, schema_overrides={"pursuit_start_gap_s": pl.Float64})
    analytics = pl.DataFrame({"entity": [r[0] for r in rows], "metric": ["CRST"] * len(rows),
                              "rank": [r[6] for r in rows]})
    bouts = pl.DataFrame({"entity": [r[0] for r in rows], "bout": [1] * len(rows),
                          "position": ["P"] * len(rows), "misses": [r[5] for r in rows]})
    live = pl.DataFrame({"ibu_id": [], "penalty_time_s": [], "penalties": []},
                        schema={"ibu_id": pl.String, "penalty_time_s": pl.Float64, "penalties": pl.Int64})
    return subjects({**RACE, "discipline": discipline}, results, analytics, bouts, live,
                    "Testville", "Sprint 7,5 km femmes", None)


ROWS = [("A", "ALPHA Anna", "NOR", 1, 1200.0, 0, 6), ("B", "BRAVO Bea", "SWE", 2, 1210.0, 0, 2),
        ("C", "CHARLIE Chloé", "ITA", 3, 1215.0, 0, 3), ("D", "DELTA Dora", "FRA", 4, 1230.0, 2, 1)]


def test_angles_follow_the_playbook_rules():
    assert pick_angle(1, 6, 0, 2.0, None, None) == "tir_gagnant"
    assert pick_angle(4, 1, 2, 2.0, 1, None) == "tir_couteux"      # a podium lost on the range
    assert pick_angle(2, 2, 1, 2.0, 2, None) == "ski_porteur"
    assert pick_angle(2, 9, 2, 3.0, 2, None, start_rank=9) == "remontee"
    assert pick_angle(20, 25, 1, 2.0, 18, 8) == "ski_en_retrait"
    assert pick_angle(1, 17, 1, 3.6, 1, 5) == "tir_gagnant"        # a winner is never "en retrait"
    assert set(playbook()) >= {"tir_gagnant", "tir_couteux", "remontee", "ski_porteur",
                               "ski_en_retrait", "equilibre"}


def test_facts_use_the_exact_replay():
    subs = {s.ibu_id: s for s in _race(ROWS)}
    d = subs["D"]
    # 2 misses x 23 s (default loop without live timing) = 46 s: 1230 - 46 = 1184 -> first
    assert (d.lost_s, d.clean_rank, d.angle) == (46, 1, "tir_couteux")
    fx = facts(d)
    assert "4e, à 30,0 s d'Anna Alpha" in fx and "le classement aurait été : 1re" in fx
    assert "1er temps de ski" in fx                 # "temps" stays masculine
    assert subs["A"].winner is None and "5,0" not in facts(subs["A"]) and "10,0 s d'avance" in facts(subs["A"])


def test_home_athlete_is_added_once():
    rows = ROWS[:3] + [(f"X{i}", f"XRAY{i} Xena", "GER", 4 + i, 1300.0 + i, 1, 10 + i) for i in range(6)]
    rows.append(("F", "FOXTROT Fanny", "FRA", 10, 1400.0, 3, 30))
    ids = [s.ibu_id for s in _race(rows)]
    assert ids[:6] == ["A", "B", "C", "X0", "X1", "X2"] and ids[-1] == "F" and len(ids) == 7


def test_template_passes_its_own_verifier():
    for s in _race(ROWS):
        assert check(template(s), s, facts(s), ["OMEGA"]) == []


def test_verifier_catches_invented_numbers_names_and_copied_instructions():
    s = next(x for x in _race(ROWS) if x.ibu_id == "D")
    fx = facts(s)
    ok = Debrief(title="Le tir coûte cher", text="Dora Delta termine 4e, à 30,0 s d'Anna Alpha, avec 2 fautes au tir qui pèsent lourd.")
    assert check(ok, s, fx, ["OMEGA", "BRAVO"]) == []
    bad = ok.model_copy(update={"text": ok.text.replace("30,0", "12,3")})
    assert any("nombre absent" in i for i in check(bad, s, fx, []))
    other = ok.model_copy(update={"text": ok.text + " Bravo était devant."})
    assert any("athlète absent" in i for i in check(other, s, fx, ["BRAVO"]))
    anon = ok.model_copy(update={"text": "Elle termine 4e, à 30,0 s d'Anna Alpha, avec 2 fautes au tir qui pèsent lourd."})
    assert "le texte ne nomme pas l'athlète" in check(anon, s, fx, [])
    assert "chiffre dans le titre" in check(ok.model_copy(update={"title": "4e place"}), s, fx, [])


def test_grammar_keeps_a_field_named_title():
    from copilot.llm.client import grammar_schema

    g = grammar_schema(Debrief)
    assert set(g["properties"]) == {"title", "text"} and "minLength" not in g["properties"]["text"]
    assert "title" not in g  # the schema's own title keyword is still dropped


def test_verifier_rejects_copied_reading_outside_info_and_long_texts():
    s = next(x for x in _race(ROWS) if x.ibu_id == "D")
    fx = facts(s)
    base = "Dora Delta termine 4e, à 30,0 s d'Anna Alpha."
    copied = Debrief(title="Le tir", text=base + " Le tir coûte cher : les fautes pèsent plus lourd que le ski dans le résultat du jour, qui aurait été nettement meilleur sans elles.")
    assert any("recopiée" in i for i in check(copied, s, fx, []))
    made_up = Debrief(title="Le tir", text=base + " Elle n'a pas tiré au premier passage, gênée par le vent.")
    assert any("absente des faits" in i for i in check(made_up, s, fx, []))
    long = Debrief(title="Le tir", text=base + " Le tir pèse. Le ski tient. Le reste suit. Rien d'autre.")
    assert any("trop long" in i for i in check(long, s, fx, []))
    for x in _race(ROWS):   # the fallback text still passes
        assert check(template(x), x, facts(x), []) == []


def test_title_follows_the_angle_and_names_keep_their_accents():
    from copilot.agents.debrief import TITLES, title_for
    from copilot.agents.narrator import display
    from copilot.agents.verifier import _fold

    for x in _race(ROWS):
        assert template(x).title in [t.format(e="e" if x.female else "") for t in TITLES[x.angle]]
    assert title_for("ski_porteur", 3, True) == "Portée par le ski"
    assert title_for("ski_porteur", 3, False) == "Porté par le ski"
    assert len({title_for("tir_couteux", r, False) for r in (4, 5, 6)}) == 3
    assert display("LAEGREID Sturla Holm") == "Sturla Holm Lægreid"
    assert display("MICHELON Oceane") == "Océane Michelon"
    # the verifier still matches the feed spelling against the restored one
    assert _fold("LAEGREID") == _fold("Lægreid") and _fold("OEBERG") == _fold("Öberg")
