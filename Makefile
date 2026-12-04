.PHONY: install collect collect-offline check test lint

install:
	uv sync

collect:          ## IBU API + PDFs -> data/warehouse (cached, polite)
	uv run copilot collect

collect-offline:  ## rebuild the warehouse from the disk cache only
	uv run copilot collect --offline

check:            ## data-quality report
	uv run python scripts/check_warehouse.py

test:
	uv run pytest -q

lint:
	uv run ruff check pipeline scripts tests
