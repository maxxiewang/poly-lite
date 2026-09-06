"""Provider-specific JSON Schema compatibility without weakening validation."""

from __future__ import annotations

from copy import deepcopy
import re
from typing import Any
from urllib.parse import urlparse

from agents.agent_output import AgentOutputSchema, AgentOutputSchemaBase
from agents.exceptions import ModelBehaviorError
from pydantic import TypeAdapter, ValidationError
from weather_agent.failure_diagnostics import failure_details, model_output_diagnostics


def compatible_agent_output_type(
    output_type: type[Any],
    *,
    base_url: str | None,
) -> type[Any] | AgentOutputSchemaBase:
    """Return the native type unless the provider needs a schema dialect shim."""
    if not is_deepseek_endpoint(base_url):
        return output_type
    return DeepSeekCompatibleOutputSchema(output_type)


class DeepSeekCompatibleOutputSchema(AgentOutputSchemaBase):
    """Keep SDK validation while making nullable refs acceptable to DeepSeek.

    Pydantic represents an optional referenced model as ``anyOf`` containing a
    pure ``$ref`` branch and a null branch. DeepSeek Responses supports
    ``anyOf`` but currently rejects a pure ref branch as lacking an explicit
    type. Inlining only those branches preserves the same JSON Schema meaning
    and leaves final parsing/validation with the SDK's original Pydantic schema.
    """

    def __init__(self, output_type: type[Any]) -> None:
        self._delegate = AgentOutputSchema(output_type)
        self._diagnostic_adapter = TypeAdapter(output_type)
        self._schema = _inline_anyof_definition_refs(
            self._delegate.json_schema()
        )

    def is_plain_text(self) -> bool:
        return self._delegate.is_plain_text()

    def name(self) -> str:
        return self._delegate.name()

    def json_schema(self) -> dict[str, Any]:
        return deepcopy(self._schema)

    def is_strict_json_schema(self) -> bool:
        # DeepSeek's Responses endpoint is less reliable when asked to enforce
        # the SDK's deeply nested strict schema server-side: it can return a
        # protocol failure before exposing an otherwise valid JSON object.
        # This changes only the provider request.  `_delegate.validate_json`
        # below remains the authoritative, strict Pydantic validation (extra
        # fields, bad enums, missing fields and invalid evidence IDs still fail
        # in Python), so it cannot relax publication quality.
        return False

    def validate_json(self, json_str: str) -> Any:
        fenced_payload = _single_fenced_json_object(json_str)
        payload = fenced_payload or json_str
        try:
            return self._delegate.validate_json(payload)
        except ModelBehaviorError:
            collector = model_output_diagnostics.get()
            if collector is not None:
                collector.append(f"structured_output_characters={len(payload)}")
                # Diagnostic-only validation of the same payload and strictness.
                # The SDK remains authoritative; never return a repaired result.
                try:
                    # Provider-side strictness is intentionally relaxed for
                    # DeepSeek transport compatibility, but local diagnostics
                    # and acceptance retain the original strict contract.
                    self._diagnostic_adapter.validate_json(payload, strict=True)
                except ValidationError as error:
                    collector.extend(failure_details(error))
                except Exception:
                    collector.append("structured_output_diagnostic_unavailable")
                del collector[20:]
            raise


_FENCED_JSON_OBJECT = re.compile(
    r"```(?:json)?\s*(\{.*?\})\s*```", re.IGNORECASE | re.DOTALL
)


def _single_fenced_json_object(text: str) -> str | None:
    """Extract one DeepSeek markdown-wrapped object, never guess among outputs."""
    matches = list(_FENCED_JSON_OBJECT.finditer(text))
    if len(matches) != 1:
        return None
    outside = text[: matches[0].start()] + text[matches[0].end() :]
    if "```" in outside:
        return None
    return matches[0].group(1)


def _inline_anyof_definition_refs(schema: dict[str, Any]) -> dict[str, Any]:
    transformed = deepcopy(schema)
    definitions = transformed.get("$defs", {})

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            branches = node.get("anyOf")
            if isinstance(branches, list):
                for index, branch in enumerate(branches):
                    if not (
                        isinstance(branch, dict)
                        and set(branch) == {"$ref"}
                        and isinstance(branch["$ref"], str)
                        and branch["$ref"].startswith("#/$defs/")
                    ):
                        continue
                    definition_name = branch["$ref"].rsplit("/", 1)[-1]
                    definition = definitions.get(definition_name)
                    if isinstance(definition, dict):
                        branches[index] = deepcopy(definition)
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(transformed)
    return transformed


def is_deepseek_endpoint(base_url: str | None) -> bool:
    """Return whether an OpenAI-compatible connection targets DeepSeek."""
    if not base_url:
        return False
    hostname = (urlparse(base_url).hostname or "").lower()
    return hostname == "api.deepseek.com"
