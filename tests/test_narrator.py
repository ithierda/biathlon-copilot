import json

from copilot.agents import verifier
from copilot.agents.narrator import Narration, facts, narrate, template
from copilot.llm.client import LLMClient, TemplateEngine, grammar_schema
from copilot.predict.contracts import AthleteForecast, RaceForecast

FACTS = "victoire 47 % ; podium 79 % ; tir couché 89 % ; derniers résultats : 1er, 14e ; 10000"


def _athlete(i: str, name: str, p: float) -> AthleteForecast:
    return AthleteForecast(
        ibu_id=i, name=name, nat="FRA", p_win=p, p_podium=min(1, 2 * p), p_top10=min(1, 3 * p),
        rank_median=3, rank_p10=1, rank_p90=8, misses_mean=2.1, p_clean=0.2, ski_rank_median=4,
        behind_median_s=20, hit_prone=0.9, hit_standing=0.85, ski_rank_field=2,
        range_rank_field=5, races_known=12, recent=[1, 14, "DNF"])


FORECAST = RaceForecast(
    race_id="R1", label="Sprint 7,5 km femmes", discipline="SP", category="SW",
    start="2030-01-01T10:00:00Z", field_source="start_list", n_sims=10000,
    generated_at="t", model_version="m",
    athletes=[_athlete("A", "SIMON Julia", .3), _athlete("B", "VITTOZZI Lisa", .2),
              _athlete("C", "OEBERG Elvira", .1), _athlete("D", "KNOTTEN Karoline", .05)])


def test_numbers_must_come_from_the_facts():
    assert verifier.check(["47 % de chances, podium 79 %"], FACTS, [], []) == []
    assert verifier.check(["10 000 simulations"], FACTS, [], []) == []
    assert verifier.check(["52 % de chances"], FACTS, [], []) == ["nombre absent des faits : 52"]


def test_athletes_must_be_in_the_race():
    issues = verifier.check(["Simon devance Hedegart"], FACTS, ["SIMON"], ["SIMON", "HEDEGART"])
    assert issues == ["athlète absent de la course : HEDEGART"]


def test_form_rules_catch_copied_instructions():
    expected = [("A", "SIMON"), ("B", "VITTOZZI")]
    bad = verifier.check_form("1 phrase sur l'enjeu", [("A", "1 phrase sur cet athlète")], expected)
    assert "consignes recopiées au lieu d'un texte" in bad
    assert "favoris manquants ou dans le désordre" in bad
    good = verifier.check_form(
        "Julia Simon part favorite.",
        [("A", "Julia Simon peut gagner grâce à son tir couché."),
         ("B", "Lisa Vittozzi compte sur son ski pour revenir.")], expected)
    assert good == []


def test_template_is_always_verified():
    n = template(FORECAST)
    fx = facts(FORECAST)
    texts = [n.summary, *(x.text for x in n.favourites)]
    assert verifier.check(texts, fx, ["SIMON", "VITTOZZI", "OEBERG", "KNOTTEN"], []) == []


def test_llm_text_with_invented_number_falls_back_to_template():
    liar = json.dumps({"summary": "Julia Simon a 99 % de chances de gagner.", "favourites": [
        {"ibu_id": "A", "text": "Julia Simon gagnera, c'est écrit à 99 %."}]})
    client = LLMClient(TemplateEngine(lambda _: liar, name="menteur"))
    e = narrate(FORECAST, client, ["BOE"])
    assert e["fallback"] and e["verified"] and e["attempts"] == 2
    assert any("nombre absent des faits : 99" in i for i in e["rejected_issues"])
    assert len(client.logs) == 2 and client.logs[0].extra["issues"]


def test_good_llm_text_is_published():
    ok = {"summary": "Julia Simon part favorite avec 30 % de chances de victoire.",
          "favourites": [
              {"ibu_id": "A", "text": "Julia Simon s'appuie sur un tir couché à 90 %."},
              {"ibu_id": "B", "text": "Lisa Vittozzi vise le podium, à 40 % selon le modèle."},
              {"ibu_id": "C", "text": "Elvira Oeberg peut compter sur son ski, 2e du plateau."}]}
    client = LLMClient(TemplateEngine(lambda _: json.dumps(ok), name="sage"))
    e = narrate(FORECAST, client, ["BOE"])
    assert not e["fallback"] and e["model"] == "sage" and e["attempts"] == 1


def test_grammar_schema_has_no_length_bounds():
    s = json.dumps(grammar_schema(Narration))
    assert "maxLength" not in s and "minLength" not in s
