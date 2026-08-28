"""Small operational CLI for inspecting the initial implementation."""

from __future__ import annotations

import argparse
import asyncio
import json
from datetime import datetime, timezone

from weather_agent.aviation_weather import (
    AviationWeatherClient,
    AviationWeatherEvidenceProvider,
)
from weather_agent.baseline import HistoricalHeatingBaselineEnricher
from weather_agent.evidence_pipeline import (
    CompositeEvidenceProvider,
    EnrichedEvidenceProvider,
    OptionalEvidenceProvider,
)
from weather_agent.himawari import JaxaHimawariClient, JaxaHimawariEvidenceProvider
from weather_agent.metar_features import MetarHeatingFeatureEnricher
from weather_agent.ncei_history import NceiGlobalHourlyClient, NceiMetarHistoryStore
from weather_agent.observation_store import SQLiteRawWeatherStore
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.profiles import StationProfileRepository
from weather_agent.repository import SQLiteWeatherRepository
from weather_agent.service import WeatherAnalysisService


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="weather-agent")
    subparsers = parser.add_subparsers(dest="command", required=True)

    sdk = subparsers.add_parser(
        "sdk-check", help="construct the OpenAI Agents SDK agent without an API call"
    )
    sdk.add_argument("--station", choices=("ZBAA", "ZHHH"), default="ZBAA")
    sdk.add_argument("--model", default="gpt-5.5")

    profile = subparsers.add_parser("profile", help="print a station policy profile")
    profile.add_argument("--station", choices=("ZBAA", "ZHHH"), default="ZBAA")

    fetch = subparsers.add_parser(
        "fetch", help="fetch and archive live METAR/TAF evidence without an LLM call"
    )
    fetch.add_argument("--station", choices=("ZBAA", "ZHHH"), default="ZBAA")
    fetch.add_argument("--hours", type=int, default=18)
    fetch.add_argument("--database", default="weather.sqlite3")
    fetch.add_argument(
        "--himawari",
        action=argparse.BooleanOptionalAction,
        default=True,
        help="include JAXA Himawari point-series evidence (default: enabled)",
    )

    history = subparsers.add_parser(
        "baseline-sync", help="download prior-year NOAA NCEI airport METAR history"
    )
    history.add_argument("--station", choices=("ZBAA", "ZHHH"), required=True)
    history.add_argument("--database", default="weather.sqlite3")
    history.add_argument("--years", type=int, nargs="+")

    analyze = subparsers.add_parser(
        "analyze", help="run the complete live evidence + OpenAI Agent pipeline"
    )
    analyze.add_argument("--station", choices=("ZBAA", "ZHHH"), required=True)
    analyze.add_argument("--database", default="weather.sqlite3")
    analyze.add_argument("--hours", type=int, default=18)
    analyze.add_argument("--model", default="gpt-5.5")
    analyze.add_argument(
        "--himawari", action=argparse.BooleanOptionalAction, default=True
    )
    return parser


def main() -> None:
    args = _parser().parse_args()
    profile = StationProfileRepository().load(args.station)
    if args.command == "profile":
        print(profile.model_dump_json(indent=2))
        return
    if args.command == "baseline-sync":
        years = args.years or list(
            range(datetime.now(timezone.utc).year - 5, datetime.now(timezone.utc).year)
        )
        result = asyncio.run(
            _sync_history(profile, args.database, sorted(set(years)))
        )
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return
    if args.command == "fetch":
        package = asyncio.run(
            _fetch(args.station, args.hours, args.database, args.himawari)
        )
        print(package.model_dump_json(indent=2))
        return
    if args.command == "analyze":
        run = asyncio.run(
            _analyze(
                args.station,
                args.hours,
                args.database,
                args.himawari,
                args.model,
            )
        )
        print(
            json.dumps(
                {
                    "signal": run.signal.model_dump(mode="json"),
                    "state": run.state.model_dump(mode="json"),
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return

    agent = OpenAIWeatherAnalyst(model=args.model).build_agent(profile)
    print(
        json.dumps(
            {
                "sdk_object": f"{type(agent).__module__}.{type(agent).__name__}",
                "station": profile.station,
                "policy_version": profile.policy_version,
                "model": agent.model,
                "output_type": agent.output_type.__name__,
                "tools": [tool.name for tool in agent.tools],
                "network_call_made": False,
            },
            ensure_ascii=False,
            indent=2,
        )
    )


async def _fetch(station: str, hours: int, database: str, himawari: bool):
    profile = StationProfileRepository().load(station)
    provider = _live_provider(database, hours, himawari)
    return await provider.collect(station, datetime.now(timezone.utc), profile)


def _live_provider(database: str, hours: int, himawari: bool):
    raw_store = SQLiteRawWeatherStore(database)
    providers = [
        AviationWeatherEvidenceProvider(
            AviationWeatherClient(), raw_store, metar_hours=hours
        )
    ]
    if himawari:
        providers.append(
            OptionalEvidenceProvider(
                JaxaHimawariEvidenceProvider(JaxaHimawariClient(), raw_store),
                "JAXA Himawari Monitor P-Tree",
            )
        )
    provider = EnrichedEvidenceProvider(
        CompositeEvidenceProvider(providers),
        [
            MetarHeatingFeatureEnricher(),
            HistoricalHeatingBaselineEnricher(NceiMetarHistoryStore(database)),
        ],
    )
    return provider


async def _analyze(
    station: str, hours: int, database: str, himawari: bool, model: str
):
    service = WeatherAnalysisService(
        evidence_provider=_live_provider(database, hours, himawari),
        analyst=OpenAIWeatherAnalyst(model=model),
        repository=SQLiteWeatherRepository(database),
    )
    return await service.run(station, datetime.now(timezone.utc))


async def _sync_history(profile, database: str, years: list[int]):
    client = NceiGlobalHourlyClient()
    store = NceiMetarHistoryStore(database)
    imported = {}
    for year in years:
        csv_text = await client.fetch_year(profile.ncei_station_id, year)
        imported[str(year)] = store.import_ncei_csv(profile.station, year, csv_text)
    return {
        "station": profile.station,
        "ncei_station_id": profile.ncei_station_id,
        "imported_by_year": imported,
        "stored_records": store.count(profile.station),
    }


if __name__ == "__main__":
    main()
