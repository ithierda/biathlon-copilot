"""One LLM interface, swappable engines, every call logged.

Engines:
    LlamaCppEngine   a small open-source GGUF model from Hugging Face, on CPU (batch, CI)
    TemplateEngine   no model at all: deterministic text from the facts (fallback, tests)

`LLMClient.json_call` asks for JSON that follows a Pydantic schema (grammar-constrained
decoding with llama.cpp), validates it, and logs agent, prompt version, model, latency,
tokens and validity. The browser side (WebLLM, V3) will implement the same contract.
"""

from __future__ import annotations

import json
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Protocol

from pydantic import BaseModel, ValidationError

PROMPTS = Path(__file__).resolve().parents[1] / "prompts"


@dataclass
class Prompt:
    name: str
    version: str
    system: str
    user: str

    def render(self, **kw: str) -> tuple[str, str]:
        return self.system, self.user.format(**kw)


def load_prompt(name: str) -> Prompt:
    """prompts/<name>.md: front matter `version:`, then `## system` and `## user` sections."""
    text = (PROMPTS / f"{name}.md").read_text()
    head, _, body = text.partition("\n---\n")
    version = next(line.split(":", 1)[1].strip() for line in head.splitlines()
                   if line.startswith("version:"))
    _, _, rest = body.partition("## system\n")
    system, _, user = rest.partition("## user\n")
    return Prompt(name, version, system.strip(), user.strip())


@dataclass
class Generation:
    text: str
    prompt_tokens: int = 0
    completion_tokens: int = 0


class Engine(Protocol):
    name: str

    def generate(self, system: str, user: str, schema: dict | None, max_tokens: int,
                 temperature: float) -> Generation: ...


class LlamaCppEngine:
    """GGUF model run by llama.cpp; downloaded once from the Hugging Face Hub."""

    def __init__(self, repo: str, filename: str, n_ctx: int = 4096, seed: int = 7):
        self.name = f"{repo.split('/')[-1]}/{filename}"
        self._args = {"repo_id": repo, "filename": filename, "n_ctx": n_ctx, "seed": seed}
        self._llm = None

    @property
    def llm(self):
        """Loaded (and downloaded) on first use: nothing to pay when no text is due."""
        if self._llm is None:
            from llama_cpp import Llama  # optional dependency (`--extra llm`)

            self._llm = Llama.from_pretrained(**self._args, verbose=False)
        return self._llm

    def generate(self, system, user, schema, max_tokens, temperature):
        rf = {"type": "json_object", "schema": schema} if schema else None
        out = self.llm.create_chat_completion(
            messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
            response_format=rf, max_tokens=max_tokens, temperature=temperature)
        u = out.get("usage", {})
        return Generation(out["choices"][0]["message"]["content"] or "",
                          u.get("prompt_tokens", 0), u.get("completion_tokens", 0))


class TemplateEngine:
    """No model: `render(user_prompt) -> json text`. Always available, always the same."""

    def __init__(self, render: Callable[[str], str], name: str = "gabarit-sans-LLM"):
        self.name, self._render = name, render

    def generate(self, system, user, schema, max_tokens, temperature):
        return Generation(self._render(user))


@dataclass
class CallLog:
    at: str
    agent: str
    prompt: str
    model: str
    latency_ms: int
    prompt_tokens: int
    completion_tokens: int
    json_valid: bool
    error: str | None = None
    extra: dict = field(default_factory=dict)


@dataclass
class CallResult:
    parsed: BaseModel | None
    raw: str
    log: CallLog


ENGINES = {
    # D5 candidates (GGUF Q4_K_M) + a tiny one for local development
    "qwen3-4b": ("unsloth/Qwen3-4B-Instruct-2507-GGUF", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf"),
    "gemma3-4b": ("unsloth/gemma-3-4b-it-GGUF", "gemma-3-4b-it-Q4_K_M.gguf"),
    "qwen2.5-3b": ("Qwen/Qwen2.5-3B-Instruct-GGUF", "qwen2.5-3b-instruct-q4_k_m.gguf"),
    "qwen2.5-0.5b": ("Qwen/Qwen2.5-0.5B-Instruct-GGUF", "qwen2.5-0.5b-instruct-q4_k_m.gguf"),
}


def make_engine(spec: str) -> Engine:
    """'qwen3-4b' (a key of ENGINES) or 'repo:filename'."""
    repo, filename = ENGINES[spec] if spec in ENGINES else spec.split(":", 1)
    return LlamaCppEngine(repo, filename)


_LENGTH_KEYS = {"minLength", "maxLength", "minItems", "maxItems", "description", "title"}


def grammar_schema(model: type[BaseModel]) -> dict:
    """JSON schema for constrained decoding: structure only. Length bounds explode the
    llama.cpp grammar; they are checked afterwards by Pydantic instead."""

    def strip(x):
        if isinstance(x, dict):
            # Under "properties" (and "$defs") the keys are field names, not schema keywords:
            # a field called "title" must survive.
            return {k: ({n: strip(v) for n, v in val.items()} if k in ("properties", "$defs")
                        else strip(val))
                    for k, val in x.items() if k not in _LENGTH_KEYS}
        if isinstance(x, list):
            return [strip(v) for v in x]
        return x

    return strip(model.model_json_schema())


class LLMClient:
    def __init__(self, engine: Engine, log_file: Path | None = None):
        self.engine = engine
        self.log_file = log_file
        self.logs: list[CallLog] = []

    def record(self, log: CallLog) -> None:
        self.logs.append(log)
        if self.log_file:
            self.log_file.parent.mkdir(parents=True, exist_ok=True)
            with self.log_file.open("a") as f:
                f.write(json.dumps(asdict(log), ensure_ascii=False) + "\n")

    def json_call(self, agent: str, prompt: Prompt, schema: type[BaseModel], *,
                  max_tokens: int = 700, temperature: float = 0.3, record: bool = True,
                  **kw: str) -> CallResult:
        """With record=False the caller adds its own checks to `log.extra`, then records."""
        system, user = prompt.render(**kw)
        t0 = time.perf_counter()
        error, parsed = None, None
        try:
            g = self.engine.generate(system, user, grammar_schema(schema), max_tokens,
                                     temperature)
        except Exception as e:  # noqa: BLE001 - an engine failure must not stop the batch
            g, error = Generation(""), f"engine: {e}"
        latency = int((time.perf_counter() - t0) * 1000)
        if error is None:
            try:
                parsed = schema.model_validate(json.loads(g.text))
            except (json.JSONDecodeError, ValidationError) as e:
                error = f"json: {str(e)[:200]}"
        log = CallLog(datetime.now(UTC).isoformat(timespec="seconds"), agent,
                      f"{prompt.name}@{prompt.version}", self.engine.name, latency,
                      g.prompt_tokens, g.completion_tokens, parsed is not None, error)
        if record:
            self.record(log)
        return CallResult(parsed, g.text, log)
