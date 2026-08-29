import asyncio
from datetime import datetime, timezone

import httpx

from weather_agent.nwp import (
    DEFAULT_NWP_MODELS,
    NwpConsensusEnricher,
    OpenMeteoNwpEvidenceProvider,
    OpenMeteoSingleRunClient,
    nwp_guidance_ready,
)
from weather_agent.profiles import StationProfileRepository


UTC = timezone.utc
AS_OF = datetime(2026, 8, 28, 15, 0, tzinfo=UTC)


def test_explicit_multi_model_runs_are_point_in_time_safe_and_ready() -> None:
    requested_runs: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested_runs.append((request.url.params["models"], request.url.params["run"]))
        return httpx.Response(
            200,
            json={
                "hourly": {
                    "time": [
                        "2026-08-28T12:00",
                        "2026-08-28T18:00",
                        "2026-08-28T21:00",
                    ],
                    "temperature_2m": [30.0, 37.0, 38.0],
                    "relative_humidity_2m": [70, 40, 35],
                    "dew_point_2m": [23, 20, 19],
                    "precipitation": [0, 0, 0],
                    "cloud_cover": [10, 5, 10],
                    "wind_speed_10m": [8, 12, 14],
                    "wind_direction_10m": [120, 150, 160],
                }
            },
        )

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://single-runs.test"
    )
    client = OpenMeteoSingleRunClient(
        http_client,
        endpoint="https://single-runs.test/v1/forecast",
        clock=lambda: datetime(2026, 8, 28, 15, 1, tzinfo=UTC),
    )
    provider = OpenMeteoNwpEvidenceProvider(client)
    profile = StationProfileRepository().load("KDAL")

    package = asyncio.run(provider.collect("KDAL", AS_OF, profile))
    asyncio.run(http_client.aclose())

    assert len(package.items) == 3
    assert {item.values["model"] for item in package.items} == {
        "ecmwf_ifs",
        "icon_global",
        "gfs_global",
    }
    assert all(item.values["point_in_time_safe"] for item in package.items)
    assert all(run == "2026-08-28T06:00" for _, run in requested_runs)
    assert nwp_guidance_ready(package, AS_OF.date())


def test_nwp_readiness_requires_two_independent_models() -> None:
    profile = StationProfileRepository().load("KDAL")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "hourly": {
                    "time": ["2026-08-28T18:00", "2026-08-28T19:00", "2026-08-28T20:00"],
                    "temperature_2m": [37, 38, 37],
                }
            },
        )

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://single-runs.test"
    )
    client = OpenMeteoSingleRunClient(
        http_client, endpoint="https://single-runs.test/v1/forecast"
    )
    provider = OpenMeteoNwpEvidenceProvider(client, models=(DEFAULT_NWP_MODELS[0],))
    package = asyncio.run(provider.collect("KDAL", AS_OF, profile))
    asyncio.run(http_client.aclose())

    assert not nwp_guidance_ready(package, AS_OF.date())


def test_nwp_consensus_separates_a_large_outlier_from_two_model_cluster() -> None:
    highs = {"ecmwf_ifs": 28.9, "icon_global": 28.7, "gfs_global": 32.9}

    def handler(request: httpx.Request) -> httpx.Response:
        model = request.url.params["models"]
        high = highs[model]
        return httpx.Response(
            200,
            json={
                "hourly": {
                    "time": [
                        "2026-08-28T12:00",
                        "2026-08-28T15:30",
                        "2026-08-28T15:45",
                    ],
                    "temperature_2m": [high - 1, high, high - 0.5],
                }
            },
        )

    http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://single-runs.test"
    )
    provider = OpenMeteoNwpEvidenceProvider(
        OpenMeteoSingleRunClient(
            http_client,
            endpoint="https://single-runs.test/v1/forecast",
            clock=lambda: datetime(2026, 8, 28, 15, 1, tzinfo=UTC),
        )
    )
    profile = StationProfileRepository().load("ZBAA")
    package = asyncio.run(provider.collect("ZBAA", AS_OF, profile))
    asyncio.run(http_client.aclose())

    consensus = NwpConsensusEnricher().enrich(package, profile)[0]
    combined = package.model_copy(update={"items": [*package.items, consensus]})

    assert consensus.values["status"] == "CONSENSUS_WITH_OUTLIER"
    assert consensus.values["consensus_center_c"] == 28.8
    assert consensus.values["spread_c"] == 4.2
    assert consensus.values["consensus_models"] == ["icon_global", "ecmwf_ifs"]
    assert consensus.values["outlier_models"] == ["gfs_global"]
    assert nwp_guidance_ready(combined, AS_OF.date())
