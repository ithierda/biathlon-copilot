"""Verifier agent: no number and no athlete in a generated text may be absent from the facts.

Deterministic on purpose: an LLM checking another LLM would only add a second source of
errors. It catches the two hallucinations that matter on a sports site: an invented number
and an athlete who is not in the race.
"""

from __future__ import annotations

import re
import unicodedata

NUMBER = re.compile(r"(?<![\w.])\d+(?:[.,]\d+)?")


def _norm_number(s: str) -> float:
    return float(s.replace(",", "."))


def numbers_in(text: str) -> list[float]:
    # "10 000" is one number in French typography
    text = re.sub(r"(?<=\d)[   ](?=\d{3}\b)", "", text)
    return [_norm_number(m) for m in NUMBER.findall(text)]


# "Lægreid" in a text must match "LAEGREID" in the feed, "Öberg" must match "OEBERG".
_TRANSLIT = str.maketrans({"æ": "ae", "ø": "oe", "ö": "oe", "ü": "ue", "ä": "ae", "å": "aa", "ß": "ss"})


def _fold(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s.lower().translate(_TRANSLIT))
                   if unicodedata.category(c) != "Mn")


def check(texts: list[str], facts: str, field_names: list[str],
          other_names: list[str]) -> list[str]:
    """Issues found in `texts` (empty list = verified).

    facts        the exact facts text given to the model
    field_names  family names of athletes in this race
    other_names  family names of known athletes who are NOT in this race
    """
    allowed = set(numbers_in(facts))
    issues = []
    joined = " ".join(texts)
    for n in numbers_in(joined):
        if n not in allowed:
            issues.append(f"nombre absent des faits : {n:g}")
    folded = _fold(joined)
    inside = {_fold(n) for n in field_names}
    for name in other_names:
        f = _fold(name)
        if len(f) >= 4 and f not in inside and re.search(rf"\b{re.escape(f)}\b", folded):
            issues.append(f"athlète absent de la course : {name}")
    return sorted(set(issues))


COPIED_INSTRUCTIONS = re.compile(r"\b(\d+ ou \d+ phrases?|une phrase|phrase sur|ibu_id)\b", re.IGNORECASE)


def check_form(summary: str, favourites: list[tuple[str, str]], expected: list[tuple[str, str]]
               ) -> list[str]:
    """Shape rules: every favourite covered, in order, named in its own sentence.

    favourites  (ibu_id, text) as written by the model
    expected    (ibu_id, family name) of the favourites given in the facts
    """
    issues = []
    if [i for i, _ in favourites] != [i for i, _ in expected]:
        issues.append("favoris manquants ou dans le désordre")
    texts = dict(favourites)
    for i, fam in expected:
        t = texts.get(i, "")
        if t and _fold(fam.split()[0]) not in _fold(t):
            issues.append(f"le texte de {fam} ne le ou la nomme pas")
        if t and len(t) < 40:
            issues.append(f"texte trop court pour {fam}")
    if expected and _fold(expected[0][1].split()[0]) not in _fold(summary):
        issues.append("le résumé ne nomme pas le ou la favorite")
    if any(COPIED_INSTRUCTIONS.search(t) for t in [summary, *texts.values()]):
        issues.append("consignes recopiées au lieu d'un texte")
    return issues
