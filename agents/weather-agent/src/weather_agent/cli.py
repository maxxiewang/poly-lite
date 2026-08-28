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
from weather_agent.config import DEFAULT_CONFIG_PATH, load_config
from weather_agent.evidence_pipeline import (
    CompositeEvidenceProvider,
    EnrichedEvidenceProvider,
    OptionalEvidenceProvider,
)
from weather_agent.himawari import JaxaHimawariClient, JaxaHimawariEvidenceProvider
from weather_agent.investigation import (
    InvestigationToolRegistry,
    RegisteredEvidenceTool,
)
from weather_agent.investigation_service import WeatherInvestigationService
from weather_agent.metar_features import MetarHeatingFeatureEnricher
from weather_agent.ncei_history import NceiGlobalHourlyClient, NceiMetarHistoryStore
from weather_agent.observation_store import SQLiteRawWeatherStore
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.openai_investigator import OpenAIWeatherInvestigator
from weather_agent.profiles import StationProfileRepository
from weather_agent.prediction import (
    ObservedHeatingStatusEnricher,
    RecoveryCapacityEnricher,
    SolarHeatingWindowEnricher,
)
from weather_agent.repository import SQLiteWeatherRepository
from weather_agent.service import WeatherAnalysisService
from weather_agent.validation import missing_evidence_requirements


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="weather-agent")
    parser.add_argument(
        "--config", default=str(DEFAULT_CONFIG_PATH), help="TOML configuration path"
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    sdk = subparsers.add_parser(
        "sdk-check", help="construct the OpenAI Agents SDK agent without an API call"
    )
    sdk.add_argument("--station", choices=("ZBAA", "ZHHH"), default="ZBAA")
    sdk.add_argument("--model")

    profile = subparsers.add_parser("profile", help="print a station policy profile")
    profile.add_argument("--station", choices=("ZBAA", "ZHHH"), default="ZBAA")

    fetch = subparsers.add_parser(
        "fetch", help="fetch and archive live METAR/TAF evidence without an LLM call"
    )
    fetch.add_argument("--station", choices=("ZBAA", "ZHHH"), default="ZBAA")
    fetch.add_argument("--hours", type=int)
    fetch.add_argument("--database")
    fetch.add_argument(
        "--himawari",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="override the Himawari setting from config",
    )

    history = subparsers.add_parser(
        "baseline-sync", help="download prior-year NOAA NCEI airport METAR history"
    )
    history.add_argument("--station", choices=("ZBAA", "ZHHH"), required=True)
    history.add_argument("--database")
    history.add_argument("--years", type=int, nargs="+")

    analyze = subparsers.add_parser(
        "analyze", help="run the complete live evidence + OpenAI Agent pipeline"
    )
    analyze.add_argument("--station", choices=("ZBAA", "ZHHH"), required=True)
    analyze.add_argument("--database")
    analyze.add_argument("--hours", type=int)
    analyze.add_argument("--model")
    analyze.add_argument(
        "--himawari", action=argparse.BooleanOptionalAction, default=None
    )

    investigate = subparsers.add_parser(
        "investigate",
        help="let the OpenAI Agent select bounded evidence tools dynamically",
    )
    investigate.add_argument("--station", choices=("ZBAA", "ZHHH"), required=True)
    investigate.add_argument("--database")
    investigate.add_argument("--hours", type=int)
    investigate.add_argument("--model")
    investigate.add_argument("--tool-budget", type=int, default=4)
    investigate.add_argument(
        "--himawari", action=argparse.BooleanOptionalAction, default=None
    )

    status = subparsers.add_parser(
        "status", help="show compact deterministic ZBAA prediction inputs without LLM"
    )
    status.add_argument("--station", choices=("ZBAA", "ZHHH"), required=True)
    status.add_argument("--database")
    status.add_argument("--hours", type=int)
    status.add_argument(
        "--himawari", action=argparse.BooleanOptionalAction, default=None
    )
    return parser


def main() -> None:
    args = _parser().parse_args()
    config = load_config(args.config)
    profile = StationProfileRepository().load(args.station)
    database = getattr(args, "database", None) or config.weather.database
    hours = getattr(args, "hours", None) or config.weather.metar_hours
    himawari_override = getattr(args, "himawari", None)
    himawari = (
        config.weather.himawari
        if himawari_override is None
        else himawari_override
    )
    if args.command == "profile":
        print(profile.model_dump_json(indent=2))
        return
    if args.command == "baseline-sync":
        years = args.years or list(
            range(datetime.now(timezone.utc).year - 5, datetime.now(timezone.utc).year)
        )
        result = asyncio.run(
            _sync_history(profile, database, sorted(set(years)))
        )
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return
    if args.command == "fetch":
        package = asyncio.run(
            _fetch(args.station, hours, database, himawari)
        )
        print(package.model_dump_json(indent=2))
        return
    if args.command == "analyze":
        run = asyncio.run(
            _analyze(
                args.station,
                hours,
                database,
                himawari,
                config.llm,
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
    if args.command == "investigate":
        run = asyncio.run(
            _investigate(
                args.station,
                hours,
                database,
                himawari,
                config.llm,
                args.model,
                args.tool_budget,
            )
        )
        print(
            json.dumps(
                {
                    "signal": run.signal.model_dump(mode="json"),
                    "state": run.state.model_dump(mode="json"),
                    "investigation": run.trace.model_dump(mode="json"),
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return
    if args.command == "status":
        package = asyncio.run(
            _fetch(args.station, hours, database, himawari)
        )
        print(_compact_status(package, profile))
        return

    analyst = OpenAIWeatherAnalyst.from_config(
        config.llm, model_override=args.model
    )
    agent = analyst.build_agent(profile)
    print(
        json.dumps(
            {
                "sdk_object": f"{type(agent).__module__}.{type(agent).__name__}",
                "station": profile.station,
                "policy_version": profile.policy_version,
                "model": analyst.model_name,
                "api_mode": analyst.api_mode,
                "base_url": analyst.base_url,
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
        _deterministic_enrichers(database),
    )
    return provider


def _deterministic_enrichers(database: str):
    return [
        MetarHeatingFeatureEnricher(),
        HistoricalHeatingBaselineEnricher(NceiMetarHistoryStore(database)),
        SolarHeatingWindowEnricher(),
        ObservedHeatingStatusEnricher(),
        RecoveryCapacityEnricher(),
    ]


async def _analyze(
    station: str, hours: int, database: str, himawari: bool, llm_config, model: str | None
):
    service = WeatherAnalysisService(
        evidence_provider=_live_provider(database, hours, himawari),
        analyst=OpenAIWeatherAnalyst.from_config(
            llm_config, model_override=model
        ),
        repository=SQLiteWeatherRepository(database),
    )
    return await service.run(station, datetime.now(timezone.utc))


async def _investigate(
    station: str,
    hours: int,
    database: str,
    himawari: bool,
    llm_config,
    model: str | None,
    tool_budget: int,
):
    if tool_budget < 0:
        raise ValueError("tool budget cannot be negative")
    raw_store = SQLiteRawWeatherStore(database)
    initial_provider = AviationWeatherEvidenceProvider(
        AviationWeatherClient(), raw_store, metar_hours=hours
    )
    tools = []
    if himawari:
        tools.append(
            RegisteredEvidenceTool(
                name="himawari_point_series",
                description=(
                    "Collect JAXA Himawari 10-minute point series for shortwave "
                    "radiation (SWR) and cloud optical thickness (CLOT) at the airport."
                ),
                provider=OptionalEvidenceProvider(
                    JaxaHimawariEvidenceProvider(
                        JaxaHimawariClient(), raw_store
                    ),
                    "JAXA Himawari Monitor P-Tree",
                ),
            )
        )
    repository = SQLiteWeatherRepository(database)
    service = WeatherInvestigationService(
        initial_provider=initial_provider,
        registry=InvestigationToolRegistry(tools),
        enrichers=_deterministic_enrichers(database),
        investigator=OpenAIWeatherInvestigator.from_config(
            llm_config, model_override=model
        ),
        repository=repository,
        investigation_repository=repository,
        max_tool_calls=tool_budget,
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


def _compact_status(package, profile) -> str:
    groups = {
        "heating_chain_features",
        "baseline_comparison",
        "solar_window",
        "observed_heating_status",
        "recovery_capacity",
    }
    selected = {
        item.source_group: {
            "evidence_id": item.evidence_id,
            "summary": item.summary,
            "values": item.values,
        }
        for item in package.items
        if item.source_group in groups
    }
    missing = missing_evidence_requirements(package, profile)
    return json.dumps(
        {
            "station": package.station,
            "as_of": package.as_of.isoformat(),
            "deterministic_prediction_inputs_ready": not missing,
            "missing_required_evidence_groups": missing,
            "inputs": selected,
            "network_call_made": True,
            "llm_call_made": False,
        },
        ensure_ascii=False,
        indent=2,
    )


if __name__ == "__main__":
    main()
