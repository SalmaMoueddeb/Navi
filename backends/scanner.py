"""
Read a document or photo for the person — structure + comprehension in one call.

Pixtral (via mistral_client) returns blocks, summary, simplified text, key facts.
Nothing of the content is logged — size and duration only, same posture as voice
passwords.
"""

from __future__ import annotations

import base64
import json
import re
import time
from typing import Any, Optional

import config

MAX_IMAGE_BYTES = 6 * 1024 * 1024
MAX_PDF_BYTES = 12 * 1024 * 1024
DEFAULT_PAGES = 5

_JSON_FENCE = re.compile(r"```(?:json)?\s*(\{.*?\})\s*```", re.DOTALL)


def _clip_str(value: Any, limit: int) -> str:
    return str(value or "").strip()[:limit]


def _message_text(content: Any) -> str:
    """Normalise Mistral message.content (str | list of parts | objects)."""
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for part in content:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict):
                parts.append(str(part.get("text") or ""))
            else:
                parts.append(str(getattr(part, "text", "") or ""))
        return "".join(parts)
    return str(content)


def _extract_json(raw: str) -> Optional[dict]:
    """Pull the first JSON object out of a model reply (fences / prose / junk)."""
    if not raw:
        return None
    text = raw.strip()
    fence = _JSON_FENCE.search(text)
    if fence:
        text = fence.group(1).strip()
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    candidate = text[start : end + 1]
    try:
        parsed = json.loads(candidate)
    except json.JSONDecodeError:
        # Trailing commas — common with vision models under token pressure.
        cleaned = re.sub(r",\s*([}\]])", r"\1", candidate)
        try:
            parsed = json.loads(cleaned)
        except json.JSONDecodeError:
            return None
    return parsed if isinstance(parsed, dict) else None


def _as_bool(value: Any) -> Optional[bool]:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in ("true", "1", "yes"):
            return True
        if lowered in ("false", "0", "no"):
            return False
    if isinstance(value, (int, float)):
        return bool(value)
    return None


def _safe_bbox(raw: Any) -> Optional[list[float]]:
    """
    `[x, y, w, h]` in 0–1 of the page, or None.

    WHY NORMALISED AND NOT PIXELS. The device rasterises a PDF at whatever scale
    the screen wants and the camera returns whatever the sensor gives. Pixel
    coordinates would be relative to a size the client never sees.

    WHY OPTIONAL, AND WHY AN INVALID BOX IS DROPPED RATHER THAN CLAMPED. A VLM
    places boxes approximately, and a wrong one is worse than none: highlighting
    the wrong region makes a reader who already struggles tap the wrong block. A
    missing box degrades to a plain list, which is honest. A clamped box looks
    authoritative and is not — so out-of-range is refused, not squeezed into
    range.

    Never fatal. A document whose boxes are all rubbish is still readable text.
    """
    if not isinstance(raw, (list, tuple)) or len(raw) != 4:
        return None
    out: list[float] = []
    for value in raw:
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            return None
        number = float(value)
        if number != number or number in (float("inf"), float("-inf")):
            return None
        if number < 0 or number > 1:
            return None
        out.append(round(number, 4))
    # A zero-area box points at nothing and would render as an untappable
    # region, which reads as a broken control rather than as a missing one.
    if out[2] <= 0 or out[3] <= 0:
        return None
    # Running off the page edge means the model was guessing at the frame.
    if out[0] + out[2] > 1.0001 or out[1] + out[3] > 1.0001:
        return None
    return out


def _in_reading_order(blocks: list[dict]) -> list[dict]:
    """
    Top-to-bottom by box, keeping un-boxed blocks where the model put them.

    Stable: blocks at the same height keep their original left-to-right order,
    which is what a single-column letter wants and does no harm elsewhere.
    """
    indexed = list(enumerate(blocks))

    def key(pair):
        index, block = pair
        box = block.get("bbox")
        if not box:
            # No geometry: sort by the position the model already chose, so it
            # neither jumps to the top nor sinks to the bottom.
            return (_neighbour_top(blocks, index), index)
        return (box[1], index)

    return [block for _, block in sorted(indexed, key=key)]


def _neighbour_top(blocks: list[dict], index: int) -> float:
    """The top edge of the nearest preceding boxed block, or 0."""
    for i in range(index - 1, -1, -1):
        box = blocks[i].get("bbox")
        if box:
            return box[1]
    return 0.0


def sanitize_scan_result(parsed: Any, pages_read: Optional[list[int]] = None) -> dict:
    data = parsed if isinstance(parsed, dict) else {}

    blocks_in = data.get("blocks") if isinstance(data.get("blocks"), list) else []
    blocks: list[dict] = []
    for raw in blocks_in[:80]:
        if not isinstance(raw, dict):
            continue
        kind = _clip_str(raw.get("kind"), 40) or "paragraph"
        if kind not in ("heading", "paragraph", "list", "table", "field"):
            kind = "paragraph"
        text = _clip_str(raw.get("text"), 2000)
        if not text:
            continue
        block = {"kind": kind, "text": text}
        box = _safe_bbox(raw.get("bbox"))
        if box is not None:
            block["bbox"] = box
        blocks.append(block)

    # Reading order, when the model gave us geometry. A VLM lists blocks in the
    # order it happened to attend to them, which on a two-column letter or an
    # invoice with a side panel is not the order a person reads. Sorting by top
    # edge is cheap and fixes the common case; blocks without a box keep their
    # original position rather than being pushed to one end, because "we do not
    # know where this is" is not "this is at the top".
    if any("bbox" in b for b in blocks):
        blocks = _in_reading_order(blocks)

    facts_in = data.get("key_facts") if isinstance(data.get("key_facts"), list) else []
    facts: list[dict] = []
    for raw in facts_in[:30]:
        if not isinstance(raw, dict):
            continue
        label = _clip_str(raw.get("label"), 80)
        value = _clip_str(raw.get("value"), 200)
        if label or value:
            facts.append({"label": label, "value": value})

    title = _clip_str(data.get("title"), 200)
    summary = _clip_str(data.get("summary"), 1200)
    simplified = _clip_str(data.get("simplified"), 2000)
    has_content = bool(blocks or facts or title or summary or simplified)

    flagged = _as_bool(data.get("readable"))
    if flagged is None:
        readable = has_content
    else:
        readable = flagged and has_content

    if not readable and not summary:
        summary = "Document illisible — aucun texte reconnu. Reprends la photo."

    return {
        "title": title,
        "blocks": blocks,
        "summary": summary,
        "simplified": simplified,
        "key_facts": facts,
        "language": _clip_str(data.get("language"), 16) or "fr",
        "readable": bool(readable),
        "pages_read": list(pages_read or data.get("pages_read") or []),
    }


SYSTEM_PROMPT = """Tu lis un document (photo ou page scannée) pour une personne.
Réponds UNIQUEMENT avec un objet JSON valide :

{
  "title": "…",
  "blocks": [{ "kind": "heading|paragraph|list|table|field", "text": "…",
               "bbox": [x, y, largeur, hauteur] }],
  "summary": "…",
  "simplified": "…",
  "key_facts": [{ "label": "…", "value": "…" }],
  "language": "fr",
  "readable": true
}

RÈGLES :
- Si l'image est floue, vide, ou illisible : readable=false, blocks=[],
  summary court expliquant pourquoi, pas de texte inventé.
- N'invente JAMAIS de dates, montants ou noms absents du document.
- simplified : phrases courtes, vocabulaire courant (même contenu, plus clair).
- key_facts : uniquement des faits explicitement présents (dates, montants, noms).
- bbox : position du bloc sur la page, en fractions de 0 à 1
  (x = bord gauche, y = bord haut, largeur, hauteur). Origine en haut à gauche.
  Si tu n'es PAS sûr de la position, omets bbox pour ce bloc — une position
  fausse est pire qu'une position absente.
"""


def _openai_vision(
    *,
    label: str,
    base_url: Optional[str],
    api_key: Optional[str],
    model: Optional[str],
    image_b64: str,
    mime: str,
    timeout: float,
) -> Optional[dict]:
    """
    One OpenAI-compatible vision call. NVIDIA NIM and Ollama both speak it.

    Written directly against the HTTP shape rather than through a vendor SDK:
    the whole reason these tiers exist is that the Mistral workspace is out of
    quota, and adding two more SDKs to the import graph to say the same fifteen
    lines of JSON is a poor trade.
    """
    if not api_key or not base_url or not model:
        return None

    import httpx

    url = base_url.rstrip("/") + "/chat/completions"
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": [
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:{mime};base64,{image_b64}"},
                    },
                    {
                        "type": "text",
                        "text": (
                            "Lis ce document. Réponds avec UN objet JSON valide, "
                            "rien d'autre (pas de markdown)."
                        ),
                    },
                ],
            },
        ],
        "temperature": 0.1,
        "max_tokens": 3000,
    }

    response = httpx.post(
        url,
        json=payload,
        headers={"Authorization": f"Bearer {api_key}"},
        timeout=timeout,
    )
    if response.status_code >= 400:
        # Body truncated hard: an error page can be a megabyte of HTML, and the
        # useful part is always the first line.
        raise RuntimeError(f"{label} HTTP {response.status_code}: {response.text[:200]}")

    data = response.json()
    raw = ""
    try:
        raw = _message_text(data["choices"][0]["message"]["content"])
    except (KeyError, IndexError, TypeError):
        raw = ""
    return _extract_json(raw)


def _complete_vision(image_b64: str, mime: str = "image/jpeg") -> Optional[dict]:
    """
    Read one page image. Mistral first, then NVIDIA NIM, then Ollama.

    SEPARATE FROM `llm_chain`, and deliberately. That module cascades a text
    prompt; this cascades an image payload, and the providers that can read a
    document are not the providers that can plan a click. One abstraction over
    both would be general enough to be useless — see `llm_chain`'s docstring.

    THE MODELS MUST BE VISION MODELS. `model_nvidia` / `OLLAMA_MODEL` in the .env
    are shared with the text chain and may well be text-only, so each tier reads
    its own `SCAN_MODEL_*` first and is skipped when that is unset. A text model
    handed an image does not fail loudly — it answers about nothing.
    """
    parsed = _mistral_vision(image_b64, mime)
    if parsed is not None:
        return parsed

    for label, base_url, api_key, model, timeout in (
        (
            "nvidia",
            getattr(config, "NVIDIA_BASE_URL", None),
            getattr(config, "NVIDIA_API_KEY", None),
            getattr(config, "SCAN_MODEL_NVIDIA", None),
            30.0,
        ),
        (
            "ollama",
            getattr(config, "OLLAMA_BASE_URL", None),
            getattr(config, "OLLAMA_API_KEY", None),
            getattr(config, "SCAN_MODEL_OLLAMA", None),
            # A 30B-class model in the cloud is slower than a hosted API, and
            # 20s here would time out a tier that was about to answer.
            60.0,
        ),
    ):
        if not model:
            print(f"[scanner] {label} skipped (no vision model configured)")
            continue
        try:
            parsed = _openai_vision(
                label=label,
                base_url=base_url,
                api_key=api_key,
                model=model,
                image_b64=image_b64,
                mime=mime,
                timeout=timeout,
            )
            if parsed is not None:
                print("[scanner] provider", {"provider": label, "model": model})
                return parsed
            print(f"[scanner] {label} returned no JSON")
        except Exception as exc:  # noqa: BLE001
            print(f"[scanner] {label} failed: {type(exc).__name__}: {exc}")

    return None


def _mistral_vision(image_b64: str, mime: str = "image/jpeg") -> Optional[dict]:
    from mistral_client import make_client

    key = config.get_agent_key("agent8") or config.get_agent_key("agent6") or config.get_agent_key("chat")
    client = make_client(key)
    if client is None:
        return None

    primary = getattr(config, "SCAN_MODEL", None) or "pixtral-12b-2409"
    # Same workspace already proves AGENT8_MODEL accepts images (vision_planner).
    fallback = getattr(config, "AGENT8_MODEL", None) or "mistral-small-latest"
    models = [primary]
    if fallback and fallback != primary:
        models.append(fallback)

    data_url = f"data:{mime};base64,{image_b64}"
    # Two shapes: chat.py uses {url: …}; vision_planner uses a bare data-URL string.
    image_payloads = [
        {"type": "image_url", "image_url": {"url": data_url}},
        {"type": "image_url", "image_url": data_url},
    ]

    last_err = None
    for model in models:
        for image_part in image_payloads:
            try:
                kwargs = {
                    "model": model,
                    "messages": [
                        {"role": "system", "content": SYSTEM_PROMPT},
                        {
                            "role": "user",
                            "content": [
                                image_part,
                                {
                                    "type": "text",
                                    "text": (
                                        "Lis ce document. Réponds avec UN objet JSON "
                                        "valide, rien d'autre (pas de markdown)."
                                    ),
                                },
                            ],
                        },
                    ],
                    "temperature": 0.1,
                    "max_tokens": 3000,
                }
                try:
                    response = client.chat.complete(
                        **kwargs,
                        response_format={"type": "json_object"},
                    )
                except Exception:  # noqa: BLE001
                    # Older models / SDKs reject response_format — retry plain.
                    response = client.chat.complete(**kwargs)

                raw = _message_text(
                    response.choices[0].message.content if response.choices else ""
                )
                parsed = _extract_json(raw)
                if parsed is not None:
                    return parsed
                print(
                    "[scanner] unparseable reply",
                    {"model": model, "chars": len(raw)},
                )
            except Exception as exc:  # noqa: BLE001
                last_err = exc
                print(
                    "[scanner] vision attempt failed",
                    {"model": model, "err": type(exc).__name__},
                )
                continue

    # RETURN, DO NOT RAISE. This used to re-raise the last error, which was
    # right when Mistral was the only provider — the caller turned it into
    # "lecture indisponible". With tiers below it, raising here would skip them
    # and the scanner would be dead whenever the Mistral workspace is out of
    # quota, which is the exact case those tiers exist for.
    if last_err is not None:
        print(f"[scanner] mistral vision failed: {type(last_err).__name__}: {last_err}")
    return None


def pdf_pages_to_jpeg_b64(
    pdf_bytes: bytes,
    page_from: int = 1,
    page_to: int = DEFAULT_PAGES,
) -> list[tuple[int, str]]:
    """Rasterise PDF pages with pypdfium2. Returns [(page_number, jpeg_b64), …]."""
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(pdf_bytes)
    n = len(doc)
    start = max(1, int(page_from or 1))
    end = min(n, int(page_to or (start + DEFAULT_PAGES - 1)))
    if end < start:
        return []

    out: list[tuple[int, str]] = []
    for i in range(start - 1, end):
        page = doc[i]
        bitmap = page.render(scale=1.5)
        pil = bitmap.to_pil()
        import io

        buf = io.BytesIO()
        pil.convert("RGB").save(buf, format="JPEG", quality=82)
        out.append((i + 1, base64.b64encode(buf.getvalue()).decode("ascii")))
    return out


def read_image_b64(image_b64: str) -> dict:
    raw = (image_b64 or "").strip()
    if raw.startswith("data:"):
        raw = raw.split(",", 1)[-1]
    try:
        data = base64.b64decode(raw, validate=False)
    except Exception:  # noqa: BLE001
        return sanitize_scan_result({"readable": False, "summary": "Image illisible."})
    if len(data) < 64 or len(data) > MAX_IMAGE_BYTES:
        return sanitize_scan_result(
            {"readable": False, "summary": "Image trop petite ou trop grande."}
        )

    t0 = time.monotonic()
    parsed: Optional[dict] = None
    try:
        parsed = _complete_vision(base64.b64encode(data).decode("ascii"))
    except Exception as exc:  # noqa: BLE001
        print(f"[scanner] vision failed: {type(exc).__name__}")
        parsed = {"readable": False, "summary": "Lecture indisponible pour le moment."}
    finally:
        print(
            "[scanner] image",
            {"bytes": len(data), "ms": int((time.monotonic() - t0) * 1000)},
        )

    if parsed is None:
        parsed = {
            "readable": False,
            "summary": "Lecture impossible — reprends la photo ou réessaie.",
        }
    return sanitize_scan_result(parsed)


def read_pdf_b64(
    pdf_b64: str,
    page_from: int = 1,
    page_to: int = DEFAULT_PAGES,
) -> dict:
    raw = (pdf_b64 or "").strip()
    if raw.startswith("data:"):
        raw = raw.split(",", 1)[-1]
    try:
        data = base64.b64decode(raw, validate=False)
    except Exception:  # noqa: BLE001
        return sanitize_scan_result({"readable": False, "summary": "PDF illisible."})
    if len(data) < 64 or len(data) > MAX_PDF_BYTES:
        return sanitize_scan_result(
            {"readable": False, "summary": "PDF trop petit ou trop grand."}
        )

    t0 = time.monotonic()
    try:
        pages = pdf_pages_to_jpeg_b64(data, page_from, page_to)
    except Exception as exc:  # noqa: BLE001
        print(f"[scanner] pdf raster failed: {type(exc).__name__}")
        return sanitize_scan_result(
            {"readable": False, "summary": "Impossible de lire ce PDF."}
        )

    if not pages:
        return sanitize_scan_result(
            {"readable": False, "summary": "Aucune page dans cette plage."}
        )

    # One vision call per page, merge blocks. Cap at DEFAULT_PAGES for this request.
    merged_blocks: list[dict] = []
    titles: list[str] = []
    summaries: list[str] = []
    simplified: list[str] = []
    facts: list[dict] = []
    pages_read: list[int] = []
    any_readable = False

    for page_no, jpeg_b64 in pages[:DEFAULT_PAGES]:
        try:
            parsed = _complete_vision(jpeg_b64)
        except Exception as exc:  # noqa: BLE001
            print(f"[scanner] page {page_no} failed: {type(exc).__name__}")
            continue
        part = sanitize_scan_result(parsed, pages_read=[page_no])
        pages_read.append(page_no)
        if part["readable"]:
            any_readable = True
        if part["title"]:
            titles.append(part["title"])
        merged_blocks.extend(part["blocks"])
        if part["summary"]:
            summaries.append(part["summary"])
        if part["simplified"]:
            simplified.append(part["simplified"])
        facts.extend(part["key_facts"])

    print(
        "[scanner] pdf",
        {
            "bytes": len(data),
            "pages": len(pages_read),
            "ms": int((time.monotonic() - t0) * 1000),
        },
    )

    return sanitize_scan_result(
        {
            "title": titles[0] if titles else "",
            "blocks": merged_blocks[:80],
            "summary": " ".join(summaries)[:1200],
            "simplified": "\n\n".join(simplified)[:2000],
            "key_facts": facts[:30],
            "language": "fr",
            "readable": any_readable,
            "pages_read": pages_read,
        },
        pages_read=pages_read,
    )
