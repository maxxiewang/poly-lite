"""Append-only evidence and bounded, auditable investigation tools."""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Callable, Protocol
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator

from weather_agent.evidence_pipeline import EvidenceEnricher, apply_evidence_enrichers
from weather_agent.models import (
    EvidenceItem,
    EvidencePackage,
    SUPPORTED_STATIONS,
    ThresholdTaskIdentity,
)
from weather_agent.profiles import StationProfile
from weather_agent.validation import missing_evidence_requirements


class InvestigationEvidenceProvider(Protocol):
    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage: ...


class HypothesisStatus(str, Enum):
    OPEN = "OPEN"
    SUPPORTED = "SUPPORTED"
    WEAKENED = "WEAKENED"
    REJECTED = "REJECTED"


class ToolCallStatus(str, Enum):
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"
    SKIPPED = "SKIPPED"


class InvestigationRunStatus(str, Enum):
    RUNNING = "RUNNING"
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"


class InvestigationHypothesis(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hypothesis_id: str = Field(min_length=1)
    statement: str = Field(min_length=1)
    status: HypothesisStatus = HypothesisStatus.OPEN
    supporting_evidence_ids: list[str] = Field(default_factory=list)
    counter_evidence_ids: list[str] = Field(default_factory=list)


class ToolCallRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    call_id: str = Field(min_length=1)
    tool_name: str = Field(min_length=1)
    started_at: datetime
    finished_at: datetime
    status: ToolCallStatus
    consumes_budget: bool = False
    arguments: dict[str, Any] = Field(default_factory=dict)
    added_evidence_ids: list[str] = Field(default_factory=list)
    error_type: str | None = None
    error_details: list[str] = Field(default_factory=list)


class InvestigationTrace(BaseModel):
    """Persisted learning material for one frozen forecast investigation."""

    model_config = ConfigDict(extra="forbid")

    investigation_id: str = Field(min_length=1)
    station: str
    as_of: datetime
    task_identity: ThresholdTaskIdentity | None = None
    started_at: datetime
    completed_at: datetime | None = None
    status: InvestigationRunStatus = InvestigationRunStatus.SUCCEEDED
    error_type: str | None = None
    failed_stage: str | None = None
    failure_code: str | None = None
    failure_details: list[str] = Field(default_factory=list)
    max_tool_calls: int = Field(default=4, ge=0)
    initial_evidence_ids: list[str] = Field(default_factory=list)
    final_evidence_ids: list[str] = Field(default_factory=list)
    hypotheses: list[InvestigationHypothesis] = Field(default_factory=list)
    unresolved_questions: list[str] = Field(default_factory=list)
    tool_calls: list[ToolCallRecord] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_identity(self) -> "InvestigationTrace":
        if self.station not in SUPPORTED_STATIONS:
            raise ValueError(f"unsupported station: {self.station}")
        for value in (self.as_of, self.started_at, self.completed_at):
            if value is not None and value.tzinfo is None:
                raise ValueError("investigation timestamps must be timezone-aware")
        if self.task_identity is not None:
            if self.task_identity.task_id != self.investigation_id:
                raise ValueError("task and investigation ids must match")
            if self.task_identity.station != self.station:
                raise ValueError("task and investigation stations must match")
            if self.task_identity.as_of != self.as_of:
                raise ValueError("task and investigation as_of must match")
        if self.status is InvestigationRunStatus.RUNNING:
            if (
                self.completed_at is not None
                or self.error_type is not None
                or self.failed_stage is not None
                or self.failure_code is not None
                or self.failure_details
            ):
                raise ValueError("running investigation cannot be completed or failed")
        elif self.completed_at is None:
            raise ValueError("finished investigation requires completed_at")
        if self.status is InvestigationRunStatus.FAILED and not self.error_type:
            raise ValueError("failed investigation requires error_type")
        if self.status is InvestigationRunStatus.SUCCEEDED and (
            self.error_type
            or self.failed_stage
            or self.failure_code
            or self.failure_details
        ):
            raise ValueError(
                "successful investigation cannot contain failure metadata"
            )
        return self


class EvidenceLedger:
    """Raw evidence ledger; deterministic derivatives are rebuilt per snapshot."""

    def __init__(self, station: str, as_of: datetime) -> None:
        if station not in SUPPORTED_STATIONS:
            raise ValueError(f"unsupported station: {station}")
        if as_of.tzinfo is None:
            raise ValueError("as_of must be timezone-aware")
        self.station = station
        self.as_of = as_of
        self._items: dict[str, EvidenceItem] = {}

    def append(
        self, package: EvidencePackage, *, allow_identical: bool = False
    ) -> list[str]:
        if package.station != self.station or package.as_of != self.as_of:
            raise ValueError("evidence package identity mismatch")
        duplicate_ids = set(self._items) & {
            item.evidence_id for item in package.items
        }
        if duplicate_ids and not allow_identical:
            raise ValueError(
                "duplicate ledger evidence ids: " + ", ".join(sorted(duplicate_ids))
            )
        additions = []
        for item in package.items:
            if item.available_at > self.as_of:
                raise ValueError(
                    f"evidence was not available at as_of: {item.evidence_id}"
                )
            if item.evidence_id in duplicate_ids:
                if not _same_immutable_evidence(
                    item, self._items[item.evidence_id]
                ):
                    raise ValueError(f"conflicting ledger evidence: {item.evidence_id}")
            else:
                additions.append(item)
        for item in additions:
            self._items[item.evidence_id] = item
        return [item.evidence_id for item in additions]

    @property
    def evidence_ids(self) -> list[str]:
        return sorted(self._items)

    def raw_package(self) -> EvidencePackage:
        return EvidencePackage(
            station=self.station,
            as_of=self.as_of,
            items=sorted(
                self._items.values(),
                key=lambda item: (item.available_at, item.observed_at),
            ),
        )


def _same_immutable_evidence(left: EvidenceItem, right: EvidenceItem) -> bool:
    """Compare ledger facts while ignoring collection-attempt metadata only.

    A repeated point-radiation payload can be fetched a few seconds later.  It
    is the same source fact, not permission to overwrite it; its first frozen
    copy remains authoritative.  Other evidence types retain exact equality.
    """
    if left == right:
        return True
    if (
        left.evidence_id != right.evidence_id
        or left.source_group != "surface_radiation"
        or right.source_group != "surface_radiation"
    ):
        return False
    volatile_keys = {"retrieved_at", "supplier_retry_count"}
    left_values = {
        key: value for key, value in left.values.items() if key not in volatile_keys
    }
    right_values = {
        key: value for key, value in right.values.items() if key not in volatile_keys
    }
    return left.model_copy(update={"values": left_values}) == right.model_copy(
        update={"values": right_values}
    )


@dataclass(frozen=True)
class RegisteredEvidenceTool:
    name: str
    description: str
    provider: InvestigationEvidenceProvider
    produces_source_groups: frozenset[str] = frozenset()
    prefetch: bool = True


class InvestigationToolRegistry:
    def __init__(self, tools: list[RegisteredEvidenceTool] | None = None) -> None:
        self._tools: dict[str, RegisteredEvidenceTool] = {}
        for tool in tools or []:
            self.register(tool)

    def register(self, tool: RegisteredEvidenceTool) -> None:
        if not tool.name or tool.name in self._tools:
            raise ValueError(f"duplicate or empty investigation tool: {tool.name}")
        self._tools[tool.name] = tool

    def get(self, name: str) -> RegisteredEvidenceTool:
        try:
            return self._tools[name]
        except KeyError as error:
            raise ValueError(f"unknown investigation tool: {name}") from error

    def catalog(self) -> list[dict[str, str]]:
        return [
            {"name": tool.name, "description": tool.description}
            for tool in self._tools.values()
        ]

    def names(self) -> list[str]:
        return list(self._tools)

    def covering(self, requirements: list[str]) -> list[str]:
        """Return tools needed for deterministic profile requirements."""
        required_groups = {item.split(":", 1)[0] for item in requirements}
        return [
            tool.name
            for tool in self._tools.values()
            if required_groups.intersection(tool.produces_source_groups)
        ]


class InvestigationSession:
    """Mutable run context owned by Python and exposed read-only through tools."""

    def __init__(
        self,
        *,
        station: str,
        as_of: datetime,
        profile: StationProfile,
        initial_evidence: EvidencePackage,
        registry: InvestigationToolRegistry,
        enrichers: list[EvidenceEnricher],
        max_tool_calls: int = 4,
        investigation_id: str | None = None,
        task_identity: ThresholdTaskIdentity | None = None,
        started_at: datetime | None = None,
        clock: Callable[[], datetime] | None = None,
        event_sink: Callable[[dict[str, Any]], None] | None = None,
    ) -> None:
        self.profile = profile
        self.registry = registry
        self.enrichers = enrichers
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self.event_sink = event_sink
        self._budget_lock = asyncio.Lock()
        self._in_flight_tool_names: set[str] = set()
        self.ledger = EvidenceLedger(station, as_of)
        initial_ids = self.ledger.append(initial_evidence)
        trace_started_at = started_at or self.clock()
        trace_investigation_id = investigation_id or str(uuid4())
        self.trace = InvestigationTrace(
            investigation_id=trace_investigation_id,
            station=station,
            as_of=as_of,
            task_identity=task_identity,
            started_at=trace_started_at,
            status=InvestigationRunStatus.RUNNING,
            max_tool_calls=max_tool_calls,
            initial_evidence_ids=initial_ids,
        )

    @property
    def remaining_tool_calls(self) -> int:
        attempted = sum(
            call.consumes_budget and call.status is not ToolCallStatus.SKIPPED
            for call in self.trace.tool_calls
        )
        return max(0, self.trace.max_tool_calls - attempted)

    def snapshot(self) -> EvidencePackage:
        return apply_evidence_enrichers(
            self.ledger.raw_package(), self.profile, self.enrichers
        )

    def record_hypothesis(
        self,
        *,
        hypothesis_id: str,
        statement: str,
        status: HypothesisStatus,
        supporting_evidence_ids: list[str],
        counter_evidence_ids: list[str],
    ) -> InvestigationHypothesis:
        known_ids = {item.evidence_id for item in self.snapshot().items}
        cited = set(supporting_evidence_ids + counter_evidence_ids)
        unknown = cited - known_ids
        if unknown:
            raise ValueError(
                "hypothesis cites unknown evidence: " + ", ".join(sorted(unknown))
            )
        hypothesis = InvestigationHypothesis(
            hypothesis_id=hypothesis_id,
            statement=statement,
            status=status,
            supporting_evidence_ids=supporting_evidence_ids,
            counter_evidence_ids=counter_evidence_ids,
        )
        existing = {
            item.hypothesis_id: index
            for index, item in enumerate(self.trace.hypotheses)
        }
        if hypothesis_id in existing:
            self.trace.hypotheses[existing[hypothesis_id]] = hypothesis
        else:
            self.trace.hypotheses.append(hypothesis)
        return hypothesis

    async def collect(self, tool_name: str) -> dict[str, Any]:
        started_at = self.clock()
        call_id = str(uuid4())
        async with self._budget_lock:
            already_called = any(
                call.tool_name == tool_name
                and call.status is ToolCallStatus.SUCCEEDED
                for call in self.trace.tool_calls
            )
            if already_called or tool_name in self._in_flight_tool_names:
                self._record_call(
                    call_id=call_id,
                    tool_name=tool_name,
                    started_at=started_at,
                    status=ToolCallStatus.SKIPPED,
                    consumes_budget=True,
                )
                return {"status": "SKIPPED", "reason": "tool already succeeded"}
            if self.remaining_tool_calls <= len(self._in_flight_tool_names):
                self._record_call(
                    call_id=call_id,
                    tool_name=tool_name,
                    started_at=started_at,
                    status=ToolCallStatus.SKIPPED,
                    consumes_budget=True,
                )
                return {"status": "SKIPPED", "reason": "tool budget exhausted"}
            self._in_flight_tool_names.add(tool_name)
        try:
            tool = self.registry.get(tool_name)
            package = await tool.provider.collect(
                self.trace.station, self.trace.as_of, self.profile
            )
            # Retries may return the same partial observations or failure record.
            # Keep identical facts once, but never overwrite an existing fact.
            added_ids = self.ledger.append(package, allow_identical=True)
            collected_groups = {
                item.source_group for item in package.items
                if item.source_group != "data_quality"
            }
            accumulated_groups = {
                item.source_group
                for item in self.ledger.raw_package().items
                if item.source_group != "data_quality"
            }
            collection_error = None
            if not collected_groups:
                collection_error = next(
                    (
                        str(item.values["error_type"])
                        for item in package.items
                        if item.values.get("error_type")
                    ),
                    "NoUsableEvidence",
                )
            elif tool.produces_source_groups - accumulated_groups:
                collection_error = "IncompleteEvidence"
        except asyncio.CancelledError:
            async with self._budget_lock:
                self._in_flight_tool_names.discard(tool_name)
                self._record_call(
                    call_id=call_id,
                    tool_name=tool_name,
                    started_at=started_at,
                    status=ToolCallStatus.FAILED,
                    consumes_budget=True,
                    error_type="CancelledError",
                )
            raise
        except Exception as error:
            from weather_agent.failure_diagnostics import failure_details
            async with self._budget_lock:
                self._in_flight_tool_names.discard(tool_name)
                self._record_call(
                    call_id=call_id,
                    tool_name=tool_name,
                    started_at=started_at,
                    status=ToolCallStatus.FAILED,
                    consumes_budget=True,
                    error_type=type(error).__name__,
                    error_details=failure_details(error),
                )
            return {
                "status": "FAILED",
                "error_type": type(error).__name__,
            }
        async with self._budget_lock:
            self._in_flight_tool_names.discard(tool_name)
            self._record_call(
                call_id=call_id,
                tool_name=tool_name,
                started_at=started_at,
                status=(
                    ToolCallStatus.FAILED if collection_error
                    else ToolCallStatus.SUCCEEDED
                ),
                consumes_budget=True,
                added_evidence_ids=added_ids,
                error_type=collection_error,
                error_details=[
                    detail for item in package.items
                    for detail in item.values.get("error_details", [])
                    if isinstance(detail, str)
                ][:20] if collection_error else [],
            )
        snapshot = self.snapshot()
        return {
            "status": "FAILED" if collection_error else "SUCCEEDED",
            "error_type": collection_error,
            "added_evidence_ids": added_ids,
            "present_source_groups": sorted(
                {item.source_group for item in snapshot.items}
            ),
            "missing_required_source_groups": sorted(
                missing_evidence_requirements(snapshot, self.profile)
            ),
            "prediction_inputs": _prediction_input_summary(snapshot),
        }

    async def collect_many(self, tool_names: list[str]) -> dict[str, dict[str, Any]]:
        """Collect independent required tools concurrently within one budget."""
        unique_names = list(dict.fromkeys(tool_names))
        results = await asyncio.gather(
            *(self.collect(name) for name in unique_names)
        )
        return dict(zip(unique_names, results, strict=True))

    def complete(self, unresolved_questions: list[str] | None = None) -> None:
        self.trace.completed_at = self.clock()
        self.trace.status = InvestigationRunStatus.SUCCEEDED
        self.trace.error_type = None
        self.trace.failed_stage = None
        self.trace.failure_code = None
        self.trace.failure_details = []
        self.trace.final_evidence_ids = [
            item.evidence_id for item in self.snapshot().items
        ]
        if unresolved_questions is not None:
            self.trace.unresolved_questions = unresolved_questions

    def fail(
        self,
        error_type: str,
        *,
        failed_stage: str | None = None,
        failure_code: str | None = None,
        failure_details: list[str] | None = None,
    ) -> None:
        """Freeze an auditable failed investigation without creating a signal."""
        self.trace.completed_at = self.clock()
        self.trace.status = InvestigationRunStatus.FAILED
        self.trace.error_type = error_type
        self.trace.failed_stage = failed_stage
        self.trace.failure_code = failure_code
        self.trace.failure_details = list(failure_details or [])
        self.trace.final_evidence_ids = [
            item.evidence_id for item in self.snapshot().items
        ]

    def record_action(
        self,
        *,
        tool_name: str,
        arguments: dict[str, Any],
        status: ToolCallStatus = ToolCallStatus.SUCCEEDED,
        started_at: datetime | None = None,
        error_type: str | None = None,
    ) -> None:
        self._record_call(
            call_id=str(uuid4()),
            tool_name=tool_name,
            started_at=started_at or self.clock(),
            status=status,
            consumes_budget=False,
            arguments=arguments,
            error_type=error_type,
        )

    def append_derived_evidence(
        self,
        package: EvidencePackage,
        *,
        action_name: str,
        arguments: dict[str, Any] | None = None,
    ) -> list[str]:
        """Append a Python-owned post-model derivation without tool budget use."""
        started_at = self.clock()
        added_ids = self.ledger.append(package, allow_identical=True)
        self._record_call(
            call_id=str(uuid4()),
            tool_name=action_name,
            started_at=started_at,
            status=ToolCallStatus.SUCCEEDED,
            consumes_budget=False,
            arguments=arguments or {"station": self.trace.station},
            added_evidence_ids=added_ids,
        )
        return added_ids

    def _record_call(
        self,
        *,
        call_id: str,
        tool_name: str,
        started_at: datetime,
        status: ToolCallStatus,
        consumes_budget: bool = False,
        arguments: dict[str, Any] | None = None,
        added_evidence_ids: list[str] | None = None,
        error_type: str | None = None,
        error_details: list[str] | None = None,
    ) -> None:
        record = ToolCallRecord(
            call_id=call_id,
            tool_name=tool_name,
            started_at=started_at,
            finished_at=self.clock(),
            status=status,
            consumes_budget=consumes_budget,
            arguments=arguments or {"station": self.trace.station},
            added_evidence_ids=added_evidence_ids or [],
            error_type=error_type,
            error_details=error_details or [],
        )
        self.trace.tool_calls.append(record)
        if self.event_sink:
            self.event_sink(
                {
                    "event": "tool_call_completed",
                    "tool_name": tool_name,
                    "status": status.value,
                    "duration_seconds": round(
                        (record.finished_at - record.started_at).total_seconds(), 3
                    ),
                    "added_evidence_count": len(record.added_evidence_ids),
                    "error_type": error_type,
                }
            )


def _prediction_input_summary(package: EvidencePackage) -> list[dict[str, Any]]:
    groups = {
        "heating_chain_features",
        "recent_station_analog_candidates",
        "solar_window",
        "satellite_region",
        "satellite_scene",
        "radar_scene",
        "surface_radiation",
        "radiation_cloud",
        "nwp_background",
    }
    return [
        {
            "evidence_id": item.evidence_id,
            "source_group": item.source_group,
            "values": _compact_prediction_values(item.source_group, item.values),
        }
        for item in package.items
        if item.source_group in groups
    ]


def _compact_prediction_values(
    source_group: str, values: dict[str, Any]
) -> dict[str, Any]:
    """Keep decision facts in-band; detailed imagery remains in the frozen ledger.

    Satellite evidence can contain every rendered frame, local file paths and
    per-sector pixel diagnostics. Re-sending those records in the first model
    turn duplicates the frozen ledger and materially increases latency without
    adding a new meteorological fact. The full record remains available through
    the persisted audit, not through a production Investigator tool.
    """
    keys_by_group = {
        "satellite_region": (
            "products",
            "frame_count",
            "lookback_minutes",
            "requested_latest_observed_at",
            "unavailable_products",
            "freshness_by_product",
            "data_quality_status",
            "product_summaries",
            "scene_analysis_evidence_id",
            "rendered_images_are_not_scalar_measurements",
        ),
        "satellite_scene": (
            "analyzer_version",
            "products",
            "semantic_status",
            "semantic_backend",
            "semantic_interpretation",
            "semantic_validation_warnings",
            "limitations",
            "input_evidence_id",
        ),
    }
    selected_keys = keys_by_group.get(source_group)
    if selected_keys is None:
        return values
    return {key: values.get(key) for key in selected_keys if key in values}


def _compact_evidence_summary(summary: str, *, maximum_characters: int = 640) -> str:
    """Bound duplicated provider prose without hiding deterministic facts.

    Full source records remain frozen in the ledger and the facts needed by the
    Investigator are sent separately in ``prediction_inputs``.  Bounding this
    descriptive field prevents one verbose supplier response from consuming the
    model's structured-output budget for the entire task.
    """
    normalized = " ".join(summary.split())
    if len(normalized) <= maximum_characters:
        return normalized
    return normalized[: maximum_characters - 1].rstrip() + "…"


def compact_session_status(session: InvestigationSession) -> str:
    snapshot = session.snapshot()
    return json.dumps(
        {
            "investigation_id": session.trace.investigation_id,
            "station": session.trace.station,
            "as_of": session.trace.as_of.isoformat(),
            "available_tools": session.registry.catalog(),
            "evidence_tool_history": [
                {
                    "tool_name": call.tool_name,
                    "status": call.status.value,
                    "error_type": call.error_type,
                }
                for call in session.trace.tool_calls
                if call.consumes_budget
            ],
            "remaining_tool_calls": session.remaining_tool_calls,
            "present_source_groups": sorted(
                {item.source_group for item in snapshot.items}
            ),
            "evidence_catalog": [
                {
                    "evidence_id": item.evidence_id,
                    "source_group": item.source_group,
                    "summary": _compact_evidence_summary(item.summary),
                    "observed_at": item.observed_at.isoformat(),
                    "available_at": item.available_at.isoformat(),
                }
                for item in snapshot.items
            ],
            "missing_required_source_groups": sorted(
                missing_evidence_requirements(snapshot, session.profile)
            ),
            "prediction_inputs": _prediction_input_summary(snapshot),
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )
