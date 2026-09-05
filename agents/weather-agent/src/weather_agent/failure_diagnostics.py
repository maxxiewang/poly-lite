"""Bounded diagnostics for authenticated audits, never raw model responses."""

from __future__ import annotations

import re
from contextvars import ContextVar

from pydantic import ValidationError
from openai import APIStatusError


# The list belongs to one model attempt. SDK-created child tasks inherit the
# same collector, so their sanitized diagnostics survive SDK error replacement.
model_output_diagnostics: ContextVar[list[str] | None] = ContextVar("model_output_diagnostics", default=None)


def safe_error_text(value: str) -> str:
    # SDK errors can embed the entire model response, Pydantic input or URLs
    # with credentials. Keep the explanation preceding those payloads only.
    value = re.split(r"(?i)(?:input_value=|input_json\s*[:=]|response body\s*[:=]|raw response\s*[:=])", value)[0]
    value = re.sub(r"https?://\S+", "[URL REDACTED]", value)
    value = re.sub(r"(?i)\b(?:bearer\s+|sk-)[A-Za-z0-9_.\-]+", "[REDACTED]", value)
    value = re.sub(r'''(?i)(["']?(?:api[_-]?key|access[_-]?token|authorization|password|secret)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)''', r"\1[REDACTED]", value)
    return " ".join(value.split())[:500]


def failure_details(error: BaseException) -> list[str]:
    details: list[str] = []
    model = getattr(error, "diagnostic_model_name", None)
    if isinstance(model, str):
        details.append(f"model={safe_error_text(model)}")
    attempts = getattr(error, "model_attempts", None)
    if isinstance(attempts, int):
        details.append(f"model_operation_attempts={attempts}; limit={getattr(error, 'model_attempt_limit', '?')}")
    explicit = getattr(error, "failure_details", ())
    if isinstance(explicit, (list, tuple)):
        details.extend(safe_error_text(str(item)) for item in explicit[:10])
        if explicit:
            return list(dict.fromkeys(details))[:20]
    cursor: BaseException | None = error
    seen: set[int] = set()
    while cursor is not None and id(cursor) not in seen and len(seen) < 4:
        seen.add(id(cursor))
        name = type(cursor).__name__
        if isinstance(cursor, ValidationError):
            # Never serialize input, context, or custom validation messages:
            # these may contain raw model output or secrets.
            for item in cursor.errors(include_input=False, include_context=False, include_url=False)[:8]:
                location = safe_error_text(".".join(map(str, item['loc'])))
                details.append(f"{name}: field={location}; type={item['type']}")
                if item['type'] == 'json_invalid':
                    details.append(safe_error_text(item['msg']))
        elif name == "ModelBehaviorError":
            # SDK embeds provider output in this message. Report only a
            # classification; the chained ValidationError supplies field paths.
            text = str(cursor).lower()
            if "details are redacted" in text:
                kind = "sdk_error_details_redacted"
            elif "did not produce a final response" in text:
                kind = "missing_final_response"
            else:
                kind = "invalid_json" if "json" in text else "output_contract_mismatch"
            details.append(f"ModelBehaviorError: {kind}; raw model output omitted")
        elif isinstance(cursor, APIStatusError):
            details.append(f"{name}: provider_request_failed; response body omitted")
        else:
            details.append(f"{name}: {safe_error_text(str(cursor))}")
        status = getattr(cursor, "status_code", None)
        if status is None:
            status = getattr(getattr(cursor, "response", None), "status_code", None)
        if isinstance(status, int):
            details.append(f"HTTP status={status}")
        cursor = cursor.__cause__ or cursor.__context__
    return list(dict.fromkeys(item for item in details if item))[:20]
