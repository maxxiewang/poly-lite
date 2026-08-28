import asyncio
from datetime import datetime, timezone

import httpx

from weather_agent.nwp import (
    DEFAULT_NWP_MODELS,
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
