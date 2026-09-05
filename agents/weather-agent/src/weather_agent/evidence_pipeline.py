"""Composable deterministic enrichment of frozen evidence packages."""

from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Protocol

from weather_agent.models import EvidenceItem, EvidencePackage
from weather_agent.ports import EvidenceProvider
from weather_agent.profiles import StationProfile


class EvidenceEnricher(Protocol):
    def enrich(
        self, package: EvidencePackage, profile: StationProfile
    ) -> list[EvidenceItem]: ...


class EnrichedEvidenceProvider:
    """Apply deterministic enrichers after collection and before LLM analysis."""

    def __init__(
        self, base_provider: EvidenceProvider, enrichers: list[EvidenceEnricher]
    ) -> None:
        self.base_provider = base_provider
        self.enrichers = enrichers

    async def collect(
        self, station: str, as_of, profile: StationProfile
    ) -> EvidencePackage:
        package = await self.base_provider.collect(station, as_of, profile)
        return apply_evidence_enrichers(package, profile, self.enrichers)


def apply_evidence_enrichers(
    package: EvidencePackage,
    profile: StationProfile,
    enrichers: list[EvidenceEnricher],
) -> EvidencePackage:
    """Build one derived snapshot without mutating the append-only raw ledger."""
    for enricher in enrichers:
        additions = enricher.enrich(package, profile)
        existing_ids = {item.evidence_id for item in package.items}
        duplicate_ids = existing_ids & {item.evidence_id for item in additions}
        if duplicate_ids:
            raise ValueError(
                "enricher produced duplicate evidence ids: "
                + ", ".join(sorted(duplicate_ids))
            )
        package = package.model_copy(
            update={
                "items": sorted(
                    [*package.items, *additions],
                    key=lambda item: (item.available_at, item.observed_at),
                )
            }
        )
    return package


class CompositeEvidenceProvider:
    """Collect independent sources concurrently into one frozen package."""

    def __init__(self, providers: list[EvidenceProvider]) -> None:
        if not providers:
            raise ValueError("at least one evidence provider is required")
        self.providers = providers

    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage:
        packages = await asyncio.gather(
            *(provider.collect(station, as_of, profile) for provider in self.providers)
        )
        items: list[EvidenceItem] = []
        evidence_ids: set[str] = set()
        for package in packages:
            if package.station != station or package.as_of != as_of:
                raise ValueError("composed evidence package identity mismatch")
            for item in package.items:
                if item.evidence_id in evidence_ids:
                    raise ValueError(f"duplicate evidence id: {item.evidence_id}")
                evidence_ids.add(item.evidence_id)
                items.append(item)
        return EvidencePackage(
            station=station,
            as_of=as_of,
            items=sorted(
                items, key=lambda item: (item.available_at, item.observed_at)
            ),
        )


class OptionalEvidenceProvider:
    """Keep core collection alive while recording an optional-source failure."""

    def __init__(self, provider: EvidenceProvider, source_name: str) -> None:
        self.provider = provider
        self.source_name = source_name

    async def collect(
        self, station: str, as_of: datetime, profile: StationProfile
    ) -> EvidencePackage:
        try:
            return await self.provider.collect(station, as_of, profile)
        except Exception as error:
            from weather_agent.failure_diagnostics import failure_details
            item = EvidenceItem(
                evidence_id=(
                    f"source-failure:{self.source_name}:{station}:"
                    f"{as_of.strftime('%Y%m%dT%H%M%S%z')}"
                ),
                source=self.source_name,
                source_group="data_quality",
                observed_at=as_of,
                available_at=as_of,
                summary=f"Optional source {self.source_name} failed: {type(error).__name__}",
                values={"error_type": type(error).__name__, "error_details": failure_details(error)},
            )
            return EvidencePackage(station=station, as_of=as_of, items=[item])
