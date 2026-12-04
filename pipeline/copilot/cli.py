"""Command-line entry point: `uv run copilot <command>`."""

from __future__ import annotations

import argparse

from .collect.warehouse import collect, current_season


def _season_ids(first: str, last: str) -> list[str]:
    a, b = int(first[:2]), int(last[:2])
    return [f"{y:02d}{y + 1:02d}" for y in range(a, b + 1)]


def main() -> None:
    ap = argparse.ArgumentParser(prog="copilot")
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("collect", help="IBU API + PDFs -> data/warehouse/*.parquet")
    cur = current_season()
    c.add_argument("--from", dest="first", default="2223", help="first season id, e.g. 2223")
    c.add_argument("--to", dest="last", default=cur, help="last season id")
    c.add_argument("--laps-from", default=f"{int(cur[:2]) - 1:02d}{int(cur[:2]):02d}",
                   help="fetch per-lap analytics from this season on")
    c.add_argument("--offline", action="store_true", help="cache only, no network")
    c.add_argument("--merge", action="store_true",
                   help="replace only the collected seasons in the existing warehouse")
    sh = sub.add_parser("collect-shots", help="shot-by-shot data from live-timing snapshots")
    sh.add_argument("--from", dest="first", default="2223")
    sh.add_argument("--to", dest="last", default=cur)
    ex = sub.add_parser("export", help="warehouse -> web/public/data/*.json")
    ex.add_argument("--season", default=cur)
    sub.add_parser("predict", help="forecasts for the races of the next 10 days")
    sub.add_parser("backtest", help="score the prediction model on past seasons (make eval)")
    args = ap.parse_args()

    if args.cmd == "collect":
        seasons = _season_ids(args.first, args.last)
        laps = {s for s in seasons if s >= args.laps_from}
        counts = collect(seasons, laps, offline=args.offline, merge=args.merge)
        print("\nWarehouse:", counts)
    elif args.cmd == "collect-shots":
        from .collect.shots import collect_shots

        print("\nShots:", collect_shots(_season_ids(args.first, args.last)))
    elif args.cmd == "export":
        from .export.site import export

        print("Export:", export(args.season))

    elif args.cmd == "predict":
        from .predict.run import predict_upcoming

        print("Predict:", predict_upcoming())
    elif args.cmd == "backtest":
        from .predict.run import backtest, print_backtest

        print_backtest(backtest())


if __name__ == "__main__":
    main()
