"""Polite, disk-cached client for the IBU sport API (biathlonresults.com).

We reuse the `biathlonresults` package only for API-key discovery and headers:
its own requests have no timeout, no cache and no rate limit. Every response is
stored as JSON under data/cache/ibu/, so a second run never hits the network.
"""

from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path
from typing import Any

import requests
from biathlonresults import api as br

ROOT = "https://biathlonresults.com/modules/sportapi/api/"
CACHE_DIR = Path(__file__).resolve().parents[3] / "data" / "cache" / "ibu"
MIN_INTERVAL_S = 1.0  # at most one request per second
TIMEOUT_S = 30


class IBUClient:
    def __init__(self, cache_dir: Path = CACHE_DIR, offline: bool = False) -> None:
        self.cache_dir = cache_dir
        self.offline = offline
        self._key: str | None = None
        self._last = 0.0
        self.session = requests.Session()
        self.stats = {"network": 0, "cache": 0}

    # -- low level -------------------------------------------------------
    def _cache_path(self, method: str, params: dict[str, Any]) -> Path:
        flat = "&".join(f"{k}={params[k]}" for k in sorted(params))
        digest = hashlib.sha1(flat.encode()).hexdigest()[:10]
        safe = "".join(c if c.isalnum() else "_" for c in flat)[:80]
        return self.cache_dir / method / f"{safe}_{digest}.json"

    def _throttle(self) -> None:
        wait = MIN_INTERVAL_S - (time.monotonic() - self._last)
        if wait > 0:
            time.sleep(wait)
        self._last = time.monotonic()

    def _fetch(self, method: str, params: dict[str, Any]) -> requests.Response:
        if self._key is None:
            self._key = br.fetch_api_key()
        self._throttle()
        headers = {**br.HEADERS, "apikey": self._key or ""}
        return self.session.get(ROOT + method, params=params, headers=headers, timeout=TIMEOUT_S)

    def get(self, method: str, refresh: bool = False, **params: Any) -> Any:
        path = self._cache_path(method, params)
        if path.exists() and (not refresh or self.offline):
            self.stats["cache"] += 1
            return json.loads(path.read_text())
        if self.offline:
            raise FileNotFoundError(f"not cached (offline mode): {method} {params}")
        resp = self._fetch(method, params)
        if resp.status_code == 401:  # key rotated by the site
            self._key = None
            resp = self._fetch(method, params)
        resp.raise_for_status()
        self.stats["network"] += 1
        data = resp.json()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False))
        return data

    def get_uncached(self, method: str, **params: Any) -> Any:
        """For short-lived answers (e.g. read tokens) that must never be cached."""
        resp = self._fetch(method, params)
        if resp.status_code == 401:
            self._key = None
            resp = self._fetch(method, params)
        resp.raise_for_status()
        self.stats["network"] += 1
        return resp.json()

    # -- endpoints ---------------------------------------------------------
    def events(self, season_id: str, level: int = 1) -> list[dict]:
        return self.get("Events", SeasonId=season_id, Level=level)

    def competitions(self, event_id: str) -> list[dict]:
        return self.get("Competitions", EventId=event_id)

    def results(self, race_id: str) -> dict:
        return self.get("Results", RaceId=race_id)

    def analytic(self, race_id: str, type_id: str) -> dict:
        return self.get("AnalyticResults", RaceId=race_id, TypeId=type_id)

    def reports(self, race_id: str) -> dict:
        """Official documents of a race (start lists, results, PDFs...)."""
        return self.get("Reports2", RaceId=race_id)

    def cups(self, season_id: str) -> list[dict]:
        return self.get("Cups", SeasonId=season_id)

    def cup_results(self, cup_id: str) -> dict:
        return self.get("CupResults", CupId=cup_id)

    def bio(self, ibu_id: str) -> dict:
        return self.get("CISBios", IBUId=ibu_id)
