import base64
import json
import zlib

from copilot.collect.session import decode_changeset, extract_shots

# Minimal changeset with the real op layout: one starter, one shooting, two shots.
OPS = [
    {"O": 7, "X": "$:u", "V": "guid-unit"}, {"O": 7, "X": "$:st", "V": "guid-starter"},
    {"O": 7, "X": "$:c", "V": "guid-comp"}, {"O": 7, "X": "$:rd", "V": "guid-rd"},
    {"O": 7, "X": "$:sh", "V": "guid-shooting"}, {"O": 7, "X": "$:col", "V": "guid-col"},
    {"O": 7, "X": "$:s1", "V": "guid-s1"}, {"O": 7, "X": "$:s2", "V": "guid-s2"},
    {"O": 1, "I": "$:u"}, {"O": 2, "I": "$:u", "X": "Code", "V": "RSC-1"},
    {"O": 1, "I": "$:c"}, {"O": 2, "I": "$:c", "X": "IFId", "V": "BTFRA1"},
    {"O": 1, "I": "$:st"}, {"O": 2, "I": "$:st", "X": "Unit", "V": "$:u"},
    {"O": 2, "I": "$:st", "X": "Bib", "V": "7"}, {"O": 2, "I": "$:st", "X": "Competitor", "V": "$:c"},
    {"O": 1, "I": "$:rd"}, {"O": 2, "I": "$:st", "X": "RaceData", "V": "$:rd"},
    {"O": 1, "I": "$:sh"}, {"O": 2, "I": "$:sh", "X": "ShotCount", "V": 5},
    {"O": 2, "I": "$:sh", "X": "LaneNr", "V": 8}, {"O": 2, "I": "$:sh", "X": "ShootingTime", "V": 28808693},
    {"O": 1, "I": "$:col"}, {"O": 2, "I": "$:sh", "X": "Shots", "V": "$:col"},
    {"O": 1, "I": "$:s1"}, {"O": 2, "I": "$:s1", "X": "ShotNr", "V": 1},
    {"O": 2, "I": "$:s1", "X": "Hit", "V": True}, {"O": 2, "I": "$:s1", "X": "IntervalTime", "V": 15186223},
    {"O": 4, "I": "$:col", "V": "$:s1"},
    {"O": 1, "I": "$:s2"}, {"O": 2, "I": "$:s2", "X": "ShotNr", "V": 2},
    {"O": 2, "I": "$:s2", "X": "Hit", "V": False}, {"O": 4, "I": "$:col", "V": "$:s2"},
    {"O": 4, "I": "$:rd", "V": json.dumps({"KT": 12, "VT": 1, "KV": "S1", "VV": "guid-shooting"})},
]


def test_decode_deflate_changeset():
    raw = json.dumps({"O": []}).encode()
    comp = zlib.compressobj(wbits=-15)
    blob = "D" + base64.b64encode(comp.compress(raw) + comp.flush()).decode()
    assert decode_changeset(blob) == {"O": []}


def test_extract_shots_follows_starter_to_shots():
    bouts, shots = extract_shots({"O": OPS}, {"RSC-1": "RACE"})
    assert bouts[0]["ibu_id"] == "BTFRA1" and bouts[0]["lane"] == 8
    assert bouts[0]["shooting_time_s"] == 28.81
    assert [(s["shot_nr"], s["hit"]) for s in shots] == [(1, True), (2, False)]
    assert shots[0]["interval_s"] == 15.19


def test_unknown_race_units_are_skipped():
    assert extract_shots({"O": OPS}, {"OTHER": "X"}) == ([], [])
