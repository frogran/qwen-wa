"""
LLM inference using mlx-lm with Qwen3.5-9B-4bit.
Loads model once at startup; exposes generate() for text completion.
"""

import json
import logging
import re
import threading
from typing import Optional

logger = logging.getLogger(__name__)

MODEL_NAME = "mlx-community/Qwen3.5-9B-4bit"
_model = None
_tokenizer = None
_lock = threading.Lock()
_loading = False
_ready = False


def is_ready() -> bool:
    return _ready


def is_loading() -> bool:
    return _loading


def load_model(model_name: str = MODEL_NAME) -> None:
    """Load model into memory. Call once at startup in a background thread."""
    global _model, _tokenizer, _loading, _ready

    with _lock:
        if _ready:
            return
        _loading = True

    logger.info(f"Loading model {model_name} — this may take ~10 seconds...")
    try:
        from mlx_lm import load

        model, tokenizer = load(model_name)
        with _lock:
            _model = model
            _tokenizer = tokenizer
            _loading = False
            _ready = True
        logger.info("✅ Model loaded and ready")
    except Exception as e:
        with _lock:
            _loading = False
        logger.error(f"❌ Failed to load model: {e}")
        raise


def _build_prompt(messages: list, thinking: bool = False) -> str:
    """Apply chat template. Appends </think> to disable Qwen3.5 reasoning when thinking=False."""
    try:
        formatted = _tokenizer.apply_chat_template(
            messages,
            tokenize=False,
            add_generation_prompt=True,
        )
    except Exception:
        parts = []
        for m in messages:
            parts.append(f"{m['role'].capitalize()}: {m['content']}")
        formatted = "\n\n".join(parts) + "\n\nAssistant:"
        return formatted

    # Qwen3.5 thinking mode: the template ends with <think>\n
    # Appending </think>\n\n forces the model to skip its scratchpad.
    if not thinking and formatted.rstrip().endswith("<think>"):
        formatted = formatted.rstrip() + "\n</think>\n\n"

    return formatted


def _strip_think(text: str) -> str:
    """Remove <think>...</think> blocks from model output."""
    import re
    return re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL).strip()


def generate(
    prompt: str,
    max_tokens: int = 512,
    temperature: float = 0.7,
    system_prompt: Optional[str] = None,
    thinking: bool = False,
) -> str:
    """
    Run inference. Returns the generated text string.
    Set thinking=True to let the model reason before answering (slower but more thorough).
    """
    if not _ready:
        raise RuntimeError("Model not loaded yet")

    from mlx_lm import generate as mlx_generate
    from mlx_lm.sample_utils import make_sampler

    messages = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": prompt})

    formatted = _build_prompt(messages, thinking=thinking)

    result = mlx_generate(
        _model,
        _tokenizer,
        prompt=formatted,
        max_tokens=max_tokens,
        sampler=make_sampler(temp=temperature),
        verbose=False,
    )
    return _strip_think(result.strip())


def stream_generate(
    messages: list,
    max_tokens: int = 1024,
    temperature: float = 0.7,
    thinking: bool = False,
):
    """
    Generator that yields text chunks as they are produced.
    Strips <think>...</think> blocks on the fly.
    """
    if not _ready:
        raise RuntimeError("Model not loaded yet")

    from mlx_lm import stream_generate as mlx_stream
    from mlx_lm.sample_utils import make_sampler

    formatted = _build_prompt(messages, thinking=thinking)

    in_think = False
    for response in mlx_stream(
        _model,
        _tokenizer,
        prompt=formatted,
        max_tokens=max_tokens,
        sampler=make_sampler(temp=temperature),
    ):
        chunk = response.text

        # Filter out any residual <think> blocks token by token
        if "<think>" in chunk:
            in_think = True
        if in_think:
            if "</think>" in chunk:
                in_think = False
                chunk = chunk.split("</think>", 1)[-1]
            else:
                continue

        if chunk:
            yield chunk


def generate_json_list(
    prompt: str,
    max_tokens: int = 512,
    temperature: float = 0.7,
    system_prompt: Optional[str] = None,
) -> list:
    """
    Like generate(), but parses the output as a JSON array.
    Returns list of strings. Falls back to splitting on newlines if JSON fails.
    """
    raw = generate(prompt, max_tokens=max_tokens, temperature=temperature,
                   system_prompt=system_prompt)

    # Try to extract JSON array from response
    # Model may wrap it in markdown code fences
    cleaned = raw.strip()

    # Strip markdown fences if present
    if "```" in cleaned:
        cleaned = re.sub(r"```(?:json)?\s*", "", cleaned)
        cleaned = cleaned.replace("```", "").strip()

    # Find first '[' ... ']'
    match = re.search(r'\[.*?\]', cleaned, re.DOTALL)
    if match:
        try:
            parsed = json.loads(match.group(0))
            if isinstance(parsed, list):
                return [str(s) for s in parsed]
        except json.JSONDecodeError:
            pass

    # Fallback: split by numbered lines or double-newlines
    lines = [l.strip() for l in re.split(r'\n+', raw) if l.strip()]
    # Strip leading numbers like "1. " "2. "
    lines = [re.sub(r'^[\d]+[.)]\s*', '', l) for l in lines]
    lines = [l.strip('"\'') for l in lines if l]
    return lines[:3] if lines else [raw]
