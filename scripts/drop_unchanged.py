"""Before a CI data commit: un-stage Parquet files whose *content* equals HEAD.

Parquet bytes differ across machines (row groups depend on the host), so byte
diffs alone would create a data commit and a redeploy on every scheduled run.
Usage: uv run python scripts/drop_unchanged.py   (after `git add`)
"""

from __future__ import annotations

import io
import subprocess

import polars as pl


def staged_parquet() -> list[str]:
    out = subprocess.run(["git", "diff", "--cached", "--name-only"], capture_output=True,
                         text=True, check=True).stdout.split()
    return [p for p in out if p.endswith(".parquet")]


def head_version(path: str) -> pl.DataFrame | None:
    blob = subprocess.run(["git", "show", f"HEAD:{path}"], check=False, capture_output=True)
    return pl.read_parquet(io.BytesIO(blob.stdout)) if blob.returncode == 0 else None


def main() -> None:
    for path in staged_parquet():
        old = head_version(path)
        if old is not None and old.equals(pl.read_parquet(path)):
            subprocess.run(["git", "restore", "--staged", "--worktree", path], check=True)
            print(f"unchanged content: {path}")
        else:
            print(f"changed: {path}")


if __name__ == "__main__":
    main()
