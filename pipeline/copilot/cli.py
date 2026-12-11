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
    na = sub.add_parser("narrate", help="LLM explanations of upcoming forecasts (+ verifier)")
    na.add_argument("--engine", default="qwen3-4b",
                    help="qwen3-4b | gemma3-4b | qwen2.5-3b | qwen2.5-0.5b | repo:file | template")
    na.add_argument("--force", action="store_true", help="re-narrate even if facts are unchanged")
    db = sub.add_parser("debrief", help="LLM debriefs of finished races, athlete by athlete (+ verifier)")
    db.add_argument("--engine", default="qwen3-4b", help="same choices as narrate")
    db.add_argument("--max-races", type=int, default=3, help="races debriefed in one run")
    db.add_argument("--force", action="store_true")
    ev = sub.add_parser("eval-narrator", help="compare LLM engines on fixed narrator cases")
    ev.add_argument("--build", action="store_true", help="rebuild the case file")
    ev.add_argument("--engine", help="engine to score")
    ev.add_argument("--summary", action="store_true", help="merge results for the site")
    ed = sub.add_parser("eval-debrief", help="compare LLM engines on fixed debrief cases")
    ed.add_argument("--build", action="store_true", help="rebuild the case file")
    ed.add_argument("--engine", help="engine to score")
    ed.add_argument("--summary", action="store_true", help="merge results for the site")
    sub.add_parser("backtest", help="score the prediction model on past seasons (make eval)")
    sub.add_parser("game", help="publish bets to Supabase and settle finished races (D27)")
    rp = sub.add_parser("replay", help="win probability during each finished race of the season")
    rp.add_argument("--season", default=cur)
    rp.add_argument("--force", action="store_true", help="recompute races already replayed")
    rp.add_argument("--eval", action="store_true", help="score it on the test seasons (slow)")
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
    elif args.cmd == "narrate":
        from .agents.narrator import narrate_cli

        print("Narrate:", narrate_cli(args.engine, args.force))
    elif args.cmd == "debrief":
        from .agents.debrief import debrief_cli

        print("Debrief:", debrief_cli(args.engine, args.max_races, args.force))
    elif args.cmd in ("eval-narrator", "eval-debrief"):
        if args.cmd == "eval-narrator":
            from .agents import eval_narrator as ev_
        else:
            from .agents import eval_debrief as ev_

        if args.build:
            print("Cases:", ev_.build_cases())
        if args.engine:
            r = ev_.run_engine(args.engine)
            print({k: v for k, v in r.items() if k not in ("examples", "issues")})
        if args.summary:
            print("Summary:", ev_.summary())
    elif args.cmd == "game":
        from .game import sync
        from .predict.run import OUT

        db = sync.from_env()
        if db is None:
            print("Jeu : SUPABASE_URL / SUPABASE_SERVICE_KEY absents, rien à faire.")
        else:
            print("Jeu : courses publiées", sync.publish(db, OUT), "· réglé", sync.settle(db))
    elif args.cmd == "replay":
        from .predict import live
        from .predict.run import OUT, TEST, _write_if_changed

        print("Replay:", live.export_season(args.season, OUT, force=args.force, log=True))
        if args.eval:
            from .predict.data import load_history

            res = live.score(load_history(), TEST, log=True)
            _write_if_changed(OUT / "evals" / "live.json", {**res, "generated_at": None})
            print({k: v for k, v in res.items() if k != "calibration"})
    elif args.cmd == "backtest":
        from .predict.run import backtest, print_backtest

        print_backtest(backtest())


if __name__ == "__main__":
    main()
