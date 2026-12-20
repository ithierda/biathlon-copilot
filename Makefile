.PHONY: install collect collect-shots collect-offline predict eval replay export research check test lint web

install:
	uv sync

collect:          ## IBU API + PDFs -> data/warehouse (cached, polite)
	uv run copilot collect

collect-offline:  ## rebuild the warehouse from the disk cache only
	uv run copilot collect --offline

collect-shots:    ## shot-by-shot data from IBU live-timing snapshots
	uv run copilot collect-shots

predict:          ## forecasts for the races of the next 10 days
	uv run copilot predict

eval:             ## backtest of the prediction model vs. the World Cup ranking
	uv run copilot backtest

replay:           ## win probability during each finished race of the season
	uv run copilot replay

export:           ## warehouse -> web/public/data/*.json
	uv run copilot export

web:              ## local dev server on http://127.0.0.1:5173
	npm --prefix web run dev -- --host 127.0.0.1

research:         ## deep learning study: baselines, autoencoders, transformer, embedding, evaluation (about 12 min)
	uv run --group research python -m research.race_lm.baselines
	uv run --group research python -m research.race_lm.autoencoder
	uv run --group research python -m research.race_lm.next_event
	uv run --group research python -m research.race_lm.athlete
	uv run --group research python -m research.race_lm.evaluate

check:            ## data-quality report
	uv run python scripts/check_warehouse.py

test:
	uv run pytest -q

lint:
	uv run ruff check pipeline scripts tests research
