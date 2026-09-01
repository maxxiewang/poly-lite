"""Small operational CLI for inspecting the initial implementation."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from datetime import date, datetime, timezone
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from zoneinfo import ZoneInfo

from PIL import Image, ImageDraw
from agents.agent_output import AgentOutputSchemaBase
from agents.exceptions import ModelBehaviorError

from weather_agent.aviation_weather import (
    AviationWeatherClient,
    AviationWeatherEvidenceProvider,
)
from weather_agent.baseline import HistoricalHeatingBaselineEnricher
from weather_agent.config import DEFAULT_CONFIG_PATH, WeatherRuntimeConfig, load_config
from weather_agent.evidence_pipeline import (
    CompositeEvidenceProvider,
    EnrichedEvidenceProvider,
    OptionalEvidenceProvider,
)
from weather_agent.himawari import JaxaHimawariClient, JaxaHimawariEvidenceProvider
from weather_agent.himawari_region import (
    JaxaHimawariRegionClient,
    JaxaHimawariRegionEvidenceProvider,
    SatelliteArtifactStore,
)
from weather_agent.goes_region import (
    GoesArtifactStore,
    NoaaGoesEvidenceProvider,
    NoaaGoesImageServerClient,
)
from weather_agent.investigation import (
    InvestigationToolRegistry,
    RegisteredEvidenceTool,
)
from weather_agent.investigation_service import WeatherInvestigationService
from weather_agent.learning import (
    StationLearningRepository,
    StationLearningService,
    build_evidence_ablation_manifest,
)
from weather_agent.metar_features import MetarHeatingFeatureEnricher
from weather_agent.model_probe import probe_text_model
from weather_agent.meteosat_region import (
    EumetviewMeteosatEvidenceProvider,
    EumetviewWmsClient,
    MeteosatArtifactStore,
)
from weather_agent.investment import (
    InvestmentRepository,
    TradePolicyConfig,
    evaluate_investment_proposal,
    freeze_forecast_for_market,
)
from weather_agent.neighbor_weather import (
    NeighborMetarEvidenceProvider,
    UpstreamSurfaceNetworkEnricher,
)
from weather_agent.models import SUPPORTED_STATIONS
from weather_agent.ncei_history import NceiGlobalHourlyClient, NceiMetarHistoryStore
from weather_agent.nws_radar import (
    NwsRadarEvidenceProvider,
    NwsRidgeRadarClient,
    RadarArtifactStore,
)
from weather_agent.nwp import (
    NwpConsensusEnricher,
    NwsForecastClient,
    NwsForecastEvidenceProvider,
    OpenMeteoNwpEvidenceProvider,
    OpenMeteoSingleRunClient,
    nwp_guidance_ready,
)
from weather_agent.observation_store import SQLiteRawWeatherStore
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.openai_debate_analyst import OpenAIThresholdDebateAnalyst
from weather_agent.openai_investigator import OpenAIWeatherInvestigator
from weather_agent.openai_investment import InvestmentHandoff, OpenAIInvestmentAnalyst
from weather_agent.openai_scientific_investigator import (
    OpenAIScientificWeatherInvestigator,
)
from weather_agent.profiles import StationProfile, StationProfileRepository
from weather_agent.polymarket_market import (
    PolymarketMarketStore,
    PolymarketWeatherMarketClient,
)
from weather_agent.prediction import (
    ObservedHeatingStatusEnricher,
    RecoveryCapacityEnricher,
    SolarHeatingWindowEnricher,
)
from weather_agent.repository import SQLiteWeatherRepository
from weather_agent.replay import (
    ReplayRepository,
    VerifiedSettlement,
    replay_frozen_forecasts,
    summarize_replay_reports,
)
from weather_agent.radar_scene import (
    CommonRadarSceneAnalyzer,
    FileRadarSemanticCache,
    OpenAIAgentsRadarVisionBackend,
)
from weather_agent.temperature_outlook import SameDayHighTemperatureOutlookEnricher
from weather_agent.satellite_scene import (
    CommonSatelliteSceneAnalyzer,
    FileSatelliteSemanticCache,
    OpenAIAgentsSatelliteVisionBackend,
    SatelliteSceneRequest,
    SceneFrameInput,
    SceneVisualAsset,
)
from weather_agent.service import (
    ScientificThresholdWorkflowService,
    WeatherAnalysisService,
)
from weather_agent.shadow import run_shadow_tick
from weather_agent.validation import (
    missing_evidence_requirements,
    required_semantic_success_groups,
)


STATION_CHOICES = tuple(sorted(SUPPORTED_STATIONS))


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="weather-agent")
    parser.add_argument(
        "--config", default=str(DEFAULT_CONFIG_PATH), help="TOML configuration path"
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    sdk = subparsers.add_parser(
        "sdk-check", help="construct the OpenAI Agents SDK agent without an API call"
    )
    sdk.add_argument("--station", choices=STATION_CHOICES, default="ZBAA")
    sdk.add_argument("--model")

    model_check = subparsers.add_parser(
        "model-check",
        help="probe the configured text API and structured output with bounded paid calls",
    )
    model_check.add_argument("--station", choices=STATION_CHOICES, default="ZBAA")
    model_check.add_argument("--model")

    serve = subparsers.add_parser(
        "serve", help="run the asynchronous Weather Agent HTTP task API"
    )
    serve.add_argument("--host", help="override api.host from TOML")
    serve.add_argument("--port", type=int, help="override api.port from TOML")

    profile = subparsers.add_parser("profile", help="print a station policy profile")
    profile.add_argument("--station", choices=STATION_CHOICES, default="ZBAA")

    fetch = subparsers.add_parser(
        "fetch", help="fetch and archive live METAR/TAF evidence without an LLM call"
    )
    fetch.add_argument("--station", choices=STATION_CHOICES, default="ZBAA")
    fetch.add_argument("--hours", type=int)
    fetch.add_argument("--database")
    fetch.add_argument(
        "--himawari",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="override the Himawari setting from config",
    )

    satellite = subparsers.add_parser(
        "satellite-fetch",
        help="fetch and archive the station's regional satellite PNG sequence",
    )
    satellite.add_argument("--station", choices=STATION_CHOICES, required=True)
    satellite.add_argument("--database")
    satellite.add_argument("--lookback-minutes", type=int)
    satellite.add_argument("--zoom", type=int)
    satellite.add_argument("--tile-radius", type=int)
    satellite.add_argument(
        "--vision", action=argparse.BooleanOptionalAction, default=None
    )
    satellite.add_argument("--vision-model")

    radar = subparsers.add_parser(
        "radar-fetch",
        help="fetch and archive the station's NWS radar reflectivity sequence",
    )
    radar.add_argument("--station", choices=STATION_CHOICES, required=True)
    radar.add_argument("--database")
    radar.add_argument("--lookback-minutes", type=int)
    radar.add_argument("--frames", type=int)
    radar.add_argument(
        "--vision", action=argparse.BooleanOptionalAction, default=None
    )
    radar.add_argument("--vision-model")

    market = subparsers.add_parser(
        "market-fetch",
        help="discover the station city's Polymarket high-temperature event and CLOB books",
    )
    market.add_argument("--station", choices=STATION_CHOICES, required=True)
    market.add_argument("--database")
    market.add_argument(
        "--local-date",
        type=date.fromisoformat,
        help="market local date in YYYY-MM-DD; defaults to the station's current date",
    )

    vision = subparsers.add_parser(
        "vision-check",
        help="probe the configured vision API with one small synthetic PNG",
    )
    vision.add_argument("--station", choices=STATION_CHOICES, default="ZBAA")
    vision.add_argument("--model")

    history = subparsers.add_parser(
        "baseline-sync", help="download prior-year NOAA NCEI airport METAR history"
    )
    history.add_argument("--station", choices=STATION_CHOICES, required=True)
    history.add_argument("--database")
    history.add_argument("--years", type=int, nargs="+")

    analyze = subparsers.add_parser(
        "analyze", help="run the complete live evidence + OpenAI Agent pipeline"
    )
    analyze.add_argument("--station", choices=STATION_CHOICES, required=True)
    analyze.add_argument("--database")
    analyze.add_argument("--hours", type=int)
    analyze.add_argument("--model")
    analyze.add_argument(
        "--request-id",
        help="caller correlation id returned in the task report",
    )
    analyze.add_argument(
        "--threshold-c",
        type=float,
        help="judge whether the station-local daily maximum reported METAR is strictly > this value",
    )
    analyze.add_argument(
        "--himawari", action=argparse.BooleanOptionalAction, default=None
    )
    analyze.add_argument(
        "--vision", action=argparse.BooleanOptionalAction, default=None
    )

    shadow_tick = subparsers.add_parser(
        "shadow-tick",
        help="run one due frozen-time threshold snapshot with SQLite deduplication",
    )
    shadow_tick.add_argument("--station", choices=STATION_CHOICES, required=True)
    shadow_tick.add_argument("--database")
    shadow_tick.add_argument("--hours", type=int)
    shadow_tick.add_argument("--model")
    shadow_tick.add_argument("--threshold-c", type=float, required=True)
    shadow_tick.add_argument(
        "--local-time",
        action="append",
        dest="local_times",
        help="repeatable HH:MM station-local slot; defaults to 08:00 through 12:00",
    )
    shadow_tick.add_argument("--grace-minutes", type=int, default=15)
    shadow_tick.add_argument(
        "--himawari", action=argparse.BooleanOptionalAction, default=None
    )
    shadow_tick.add_argument(
        "--vision", action=argparse.BooleanOptionalAction, default=None
    )

    opportunity = subparsers.add_parser(
        "opportunity",
        help="run market-blind weather analysis then hand off to investment analysis",
    )
    opportunity.add_argument("--station", choices=STATION_CHOICES, required=True)
    opportunity.add_argument("--database")
    opportunity.add_argument("--hours", type=int)
    opportunity.add_argument("--model")
    opportunity.add_argument(
        "--threshold-c",
        type=float,
        help="strict-GT weather task; required for scientific threshold stations",
    )
    opportunity.add_argument(
        "--himawari", action=argparse.BooleanOptionalAction, default=None
    )
    opportunity.add_argument(
        "--vision", action=argparse.BooleanOptionalAction, default=None
    )

    replay = subparsers.add_parser(
        "replay",
        help="score frozen forecasts against a verified final settlement temperature",
    )
    replay.add_argument("--station", choices=STATION_CHOICES, required=True)
    replay.add_argument("--database")
    replay.add_argument("--local-date", type=date.fromisoformat, required=True)
    settled_high = replay.add_mutually_exclusive_group(required=True)
    settled_high.add_argument("--settled-high-c", type=float)
    settled_high.add_argument("--settled-high-f", type=float)
    replay.add_argument("--settlement-source", required=True)
    replay.add_argument("--max-market-lag-minutes", type=int, default=30)
    replay.add_argument("--entry-edge", type=float, default=0.08)
    replay.add_argument(
        "--assumed-fee-rate",
        type=float,
        help="explicit research override when archived quotes have no fee rate",
    )

    replay_summary = subparsers.add_parser(
        "replay-summary",
        help="aggregate the latest replay for each settled station-day",
    )
    replay_summary.add_argument("--station", choices=STATION_CHOICES, required=True)
    replay_summary.add_argument("--database")

    learning_rebuild = subparsers.add_parser(
        "learning-rebuild",
        help="rebuild shadow-only station memory from settled signals",
    )
    learning_rebuild.add_argument("--station", choices=STATION_CHOICES, required=True)
    learning_rebuild.add_argument("--database")

    learning_summary = subparsers.add_parser(
        "learning-summary",
        help="show shadow-only station regime memories",
    )
    learning_summary.add_argument("--station", choices=STATION_CHOICES, required=True)
    learning_summary.add_argument("--database")

    ablation_manifest = subparsers.add_parser(
        "ablation-manifest",
        help="list frozen leave-one-evidence-group-out shadow cases",
    )
    ablation_manifest.add_argument(
        "--station", choices=STATION_CHOICES, required=True
    )
    ablation_manifest.add_argument("--database")
    ablation_manifest.add_argument(
        "--local-date", type=date.fromisoformat, required=True
    )

    investigate = subparsers.add_parser(
        "investigate",
        help="let the OpenAI Agent select bounded evidence tools dynamically",
    )
    investigate.add_argument("--station", choices=STATION_CHOICES, required=True)
    investigate.add_argument("--database")
    investigate.add_argument("--hours", type=int)
    investigate.add_argument("--model")
    investigate.add_argument("--tool-budget", type=int, default=4)
    investigate.add_argument(
        "--himawari", action=argparse.BooleanOptionalAction, default=None
    )
    investigate.add_argument(
        "--vision", action=argparse.BooleanOptionalAction, default=None
    )

    status = subparsers.add_parser(
        "status", help="show compact deterministic station inputs without LLM"
    )
    status.add_argument("--station", choices=STATION_CHOICES, required=True)
    status.add_argument("--database")
    status.add_argument("--hours", type=int)
    status.add_argument(
        "--himawari", action=argparse.BooleanOptionalAction, default=None
    )
    return parser


def main() -> None:
    args = _parser().parse_args()
    config = load_config(args.config)
    if args.command == "serve":
        import uvicorn

        from weather_agent.api import create_app

        host = args.host or config.api.host
        port = args.port or config.api.port
        api_config = type(config.api).model_validate(
            {**config.api.model_dump(), "host": host, "port": port}
        )
        config = config.model_copy(update={"api": api_config})
        uvicorn.run(create_app(config), host=host, port=port)
        return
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
    if args.command == "model-check":
        analyst = OpenAIWeatherAnalyst.from_config(
            config.llm, model_override=args.model
        )
        try:
            result = asyncio.run(probe_text_model(analyst))
        except Exception as error:
            print(
                json.dumps(
                    {
                        "model": analyst.model_name,
                        "api_mode": analyst.api_mode,
                        "base_url": analyst.base_url,
                        "status": "FAILED",
                        "error_type": type(error).__name__,
                    },
                    ensure_ascii=False,
                    indent=2,
                )
            )
            raise SystemExit(2) from None
        print(
            json.dumps(
                {
                    "model": analyst.model_name,
                    "api_mode": analyst.api_mode,
                    "base_url": analyst.base_url,
                    "status": "SUCCEEDED",
                    "result": result.model_dump(mode="json"),
                },
                ensure_ascii=False,
                indent=2,
            )
        )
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
            _fetch(args.station, hours, database, himawari, config.weather)
        )
        print(package.model_dump_json(indent=2))
        return
    if args.command == "satellite-fetch":
        vision_enabled = (
            config.vision.enabled if args.vision is None else args.vision
        )
        package = asyncio.run(
            _fetch_region(
                args.station,
                database,
                config.weather.artifact_directory,
                args.lookback_minutes
                or config.weather.himawari_region_lookback_minutes,
                args.zoom or config.weather.himawari_region_zoom,
                (
                    args.tile_radius
                    if args.tile_radius is not None
                    else config.weather.himawari_region_tile_radius
                ),
                config.llm,
                config.vision,
                vision_enabled,
                args.vision_model,
                config.weather,
            )
        )
        print(package.model_dump_json(indent=2))
        return
    if args.command == "radar-fetch":
        vision_enabled = (
            config.vision.enabled if args.vision is None else args.vision
        )
        package = asyncio.run(
            _fetch_radar(
                args.station,
                database,
                config.weather,
                config.llm,
                config.vision,
                vision_enabled,
                args.vision_model,
                args.lookback_minutes,
                args.frames,
            )
        )
        print(package.model_dump_json(indent=2))
        return
    if args.command == "market-fetch":
        local_date = args.local_date or datetime.now(
            ZoneInfo(profile.timezone)
        ).date()
        if not profile.polymarket_city_name:
            raise ValueError(f"station has no Polymarket city mapping: {profile.station}")
        snapshot = asyncio.run(
            PolymarketWeatherMarketClient().capture(
                station=profile.station,
                city_name=profile.polymarket_city_name,
                local_date=local_date,
            )
        )
        PolymarketMarketStore(database).save(snapshot)
        print(snapshot.model_dump_json(indent=2))
        return
    if args.command == "vision-check":
        result = asyncio.run(
            _vision_check(config.llm, config.vision, args.model)
        )
        print(json.dumps(result, ensure_ascii=False, indent=2))
        if result["semantic_status"] != "SUCCEEDED":
            raise SystemExit(2)
        return
    if args.command == "analyze":
        vision_enabled = (
            config.vision.enabled if args.vision is None else args.vision
        )
        run = asyncio.run(
            _analyze(
                args.station,
                hours,
                database,
                himawari,
                config.llm,
                config.weather,
                config.vision,
                vision_enabled,
                args.model,
                args.threshold_c,
                args.request_id,
            )
        )
        print(
            json.dumps(
                {
                    "signal": run.signal.model_dump(mode="json"),
                    "answer": (
                        run.task_report.answer.value
                        if run.task_report and run.task_report.answer
                        else None
                    ),
                    "publication_status": (
                        run.task_report.publication_status.value
                        if run.task_report
                        else None
                    ),
                    "task_report": (
                        run.task_report.model_dump(mode="json")
                        if run.task_report
                        else None
                    ),
                    "state": run.state.model_dump(mode="json"),
                    "decision_trace": (
                        run.decision_trace.model_dump(mode="json")
                        if run.decision_trace
                        else None
                    ),
                    "investigation_trace": (
                        run.investigation_trace.model_dump(mode="json")
                        if run.investigation_trace
                        else None
                    ),
                    "workflow_timings": [
                        item.model_dump(mode="json")
                        for item in run.workflow_timings
                    ],
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return
    if args.command == "shadow-tick":
        if args.grace_minutes < 1:
            raise ValueError("grace-minutes must be positive")
        vision_enabled = (
            config.vision.enabled if args.vision is None else args.vision
        )
        repository = SQLiteWeatherRepository(database)
        result = asyncio.run(
            run_shadow_tick(
                station=args.station,
                timezone_name=profile.timezone,
                threshold_c=args.threshold_c,
                local_times=args.local_times
                or ["08:00", "09:00", "10:00", "11:00", "12:00"],
                grace_minutes=args.grace_minutes,
                now=datetime.now(timezone.utc),
                repository=repository,
                run_forecast=lambda: _analyze(
                    args.station,
                    hours,
                    database,
                    himawari,
                    config.llm,
                    config.weather,
                    config.vision,
                    vision_enabled,
                    args.model,
                    args.threshold_c,
                ),
            )
        )
        print(json.dumps(result.__dict__, ensure_ascii=False, indent=2))
        return
    if args.command == "opportunity":
        vision_enabled = (
            config.vision.enabled if args.vision is None else args.vision
        )
        result = asyncio.run(
            _opportunity(
                args.station,
                hours,
                database,
                himawari,
                config.llm,
                config.weather,
                config.vision,
                vision_enabled,
                args.model,
                threshold_c=args.threshold_c,
            )
        )
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return
    if args.command == "replay":
        settled_high_c = (
            args.settled_high_c
            if args.settled_high_c is not None
            else (args.settled_high_f - 32) * 5 / 9
        )
        settlement = VerifiedSettlement(
            station=args.station,
            local_date=args.local_date,
            high_temperature_c=settled_high_c,
            source=args.settlement_source,
            verified_at=datetime.now(timezone.utc),
        )
        report = replay_frozen_forecasts(
            InvestmentRepository(database).list_forecasts(
                args.station, args.local_date
            ),
            PolymarketMarketStore(database).list_snapshots(
                args.station, args.local_date
            ),
            settlement,
            max_market_lag_minutes=args.max_market_lag_minutes,
            entry_edge=args.entry_edge,
            assumed_fee_rate=args.assumed_fee_rate,
        )
        replay_repository = ReplayRepository(database)
        replay_repository.save_settlement(settlement)
        report_id = replay_repository.save_report(report)
        learning = StationLearningService(database).rebuild(args.station)
        print(
            json.dumps(
                {
                    "report_id": report_id,
                    **report.model_dump(mode="json"),
                    "station_learning": learning.model_dump(mode="json"),
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return
    if args.command == "replay-summary":
        replay_repository = ReplayRepository(database)
        summary = summarize_replay_reports(
            replay_repository.list_reports(args.station), args.station
        )
        print(summary.model_dump_json(indent=2))
        return
    if args.command == "learning-rebuild":
        result = StationLearningService(database).rebuild(args.station)
        print(result.model_dump_json(indent=2))
        return
    if args.command == "learning-summary":
        learning_repository = StationLearningRepository(database)
        memories = learning_repository.list_memories(args.station)
        traces = learning_repository.list_day_traces(args.station)
        print(
            json.dumps(
                {
                    "station": args.station,
                    "deployment_allowed": False,
                    "settled_days": len(traces),
                    "regime_memories": [
                        memory.model_dump(mode="json") for memory in memories
                    ],
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return
    if args.command == "ablation-manifest":
        manifest = build_evidence_ablation_manifest(
            database, args.station, args.local_date
        )
        print(manifest.model_dump_json(indent=2))
        return
    if args.command == "investigate":
        vision_enabled = (
            config.vision.enabled if args.vision is None else args.vision
        )
        run = asyncio.run(
            _investigate(
                args.station,
                hours,
                database,
                himawari,
                config.llm,
                config.weather,
                config.vision,
                vision_enabled,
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
            _fetch(args.station, hours, database, himawari, config.weather)
        )
        print(_compact_status(package, profile))
        return

    analyst = _build_weather_analyst(profile, config.llm, args.model)
    agents = (
        (
            analyst.investigator.build_session_agent(profile),
            *analyst.build_agents(profile),
        )
        if isinstance(analyst, OpenAIThresholdDebateAnalyst)
        else (analyst.build_agent(profile),)
    )
    print(
        json.dumps(
            {
                "sdk_objects": [
                    f"{type(agent).__module__}.{type(agent).__name__}"
                    for agent in agents
                ],
                "station": profile.station,
                "policy_version": profile.policy_version,
                "decision_architecture": profile.decision_architecture,
                "model": analyst.model_name,
                "api_mode": analyst.api_mode,
                "base_url": analyst.base_url,
                "agents": [
                    {
                        "name": agent.name,
                        "output_type": _output_type_name(agent.output_type),
                        "tools": [tool.name for tool in agent.tools],
                    }
                    for agent in agents
                ],
                "network_call_made": False,
            },
            ensure_ascii=False,
            indent=2,
        )
    )


def _output_type_name(output_type) -> str:
    if isinstance(output_type, AgentOutputSchemaBase):
        return output_type.name()
    return getattr(output_type, "__name__", str(output_type))


async def _fetch(
    station: str, hours: int, database: str, himawari: bool, weather_config=None
):
    profile = StationProfileRepository().load(station)
    provider = _live_provider(database, hours, himawari, profile, weather_config)
    return await provider.collect(station, datetime.now(timezone.utc), profile)


async def _fetch_region(
    station: str,
    database: str,
    artifact_directory: str,
    lookback_minutes: int,
    zoom: int,
    tile_radius: int,
    llm_config,
    vision_config,
    vision_enabled: bool,
    vision_model: str | None,
    weather_config=None,
):
    profile = StationProfileRepository().load(station)
    if profile.satellite_provider == "meteosat":
        runtime = weather_config or WeatherRuntimeConfig()
        runtime = runtime.model_copy(
            update={
                "artifact_directory": artifact_directory,
                "meteosat_lookback_minutes": lookback_minutes,
            }
        )
        provider = _meteosat_provider(
            database,
            runtime,
            scene_analyzer=_build_scene_analyzer(
                llm_config,
                vision_config,
                enabled=vision_enabled,
                model_override=vision_model,
                cache_directory=Path(artifact_directory) / ".semantic-cache",
            ),
        )
        return await provider.collect(station, datetime.now(timezone.utc), profile)
    if profile.satellite_provider == "goes":
        runtime = weather_config or WeatherRuntimeConfig()
        runtime = runtime.model_copy(
            update={
                "artifact_directory": artifact_directory,
                "goes_lookback_minutes": lookback_minutes,
            }
        )
        provider = _goes_provider(
            database,
            runtime,
            scene_analyzer=_build_scene_analyzer(
                llm_config,
                vision_config,
                enabled=vision_enabled,
                model_override=vision_model,
                cache_directory=Path(artifact_directory) / ".semantic-cache",
            ),
        )
        return await provider.collect(station, datetime.now(timezone.utc), profile)
    if not profile.himawari_supported:
        raise ValueError(
            f"Himawari regional imagery is not available for station {station}"
        )
    provider = JaxaHimawariRegionEvidenceProvider(
        JaxaHimawariRegionClient(),
        SatelliteArtifactStore(artifact_directory),
        SQLiteRawWeatherStore(database),
        lookback_minutes=lookback_minutes,
        zoom=zoom,
        tile_radius=tile_radius,
        adaptive_mosaic=(
            weather_config.himawari_region_adaptive_mosaic
            if weather_config is not None
            else False
        ),
        scene_analyzer=_build_scene_analyzer(
            llm_config,
            vision_config,
            enabled=vision_enabled,
            model_override=vision_model,
            cache_directory=Path(artifact_directory) / ".semantic-cache",
        ),
    )
    return await provider.collect(station, datetime.now(timezone.utc), profile)


async def _fetch_radar(
    station: str,
    database: str,
    weather_config,
    llm_config,
    vision_config,
    vision_enabled: bool,
    vision_model: str | None,
    lookback_minutes: int | None = None,
    frame_count: int | None = None,
):
    profile = StationProfileRepository().load(station)
    provider = _radar_provider(
        database,
        weather_config,
        scene_analyzer=_build_radar_scene_analyzer(
            llm_config,
            vision_config,
            enabled=vision_enabled,
            model_override=vision_model,
            cache_directory=(
                Path(weather_config.artifact_directory) / ".radar-semantic-cache"
            ),
        ),
        lookback_minutes=lookback_minutes,
        frame_count=frame_count,
    )
    return await provider.collect(station, datetime.now(timezone.utc), profile)


def _live_provider(
    database: str,
    hours: int,
    himawari: bool,
    profile: StationProfile,
    weather_config=None,
    scene_analyzer=None,
    radar_scene_analyzer=None,
):
    raw_store = SQLiteRawWeatherStore(database)
    providers = [
        AviationWeatherEvidenceProvider(
            AviationWeatherClient(), raw_store, metar_hours=hours
        )
    ]
    if (
        weather_config is not None
        and weather_config.nwp
        and profile.station == "KDAL"
    ):
        providers.append(
            OptionalEvidenceProvider(
                NwsForecastEvidenceProvider(NwsForecastClient()),
                "NOAA/NWS hourly point forecast",
            )
        )
    if weather_config is not None and weather_config.nwp:
        providers.append(
            OptionalEvidenceProvider(
                OpenMeteoNwpEvidenceProvider(OpenMeteoSingleRunClient()),
                "Open-Meteo explicit NWP runs",
            )
        )
    if profile.neighbor_airports:
        providers.append(
            OptionalEvidenceProvider(
                NeighborMetarEvidenceProvider(
                    AviationWeatherClient(), raw_store, hours=min(6, hours)
                ),
                "Aviation Weather Center neighbor METAR network",
            )
        )
    if himawari and profile.himawari_supported:
        providers.append(
            OptionalEvidenceProvider(
                JaxaHimawariEvidenceProvider(JaxaHimawariClient(), raw_store),
                "JAXA Himawari Monitor P-Tree",
            )
        )
    if (
        himawari
        and profile.himawari_supported
        and weather_config is not None
        and weather_config.himawari_region
        and profile.satellite_provider == "himawari"
    ):
        providers.append(
            OptionalEvidenceProvider(
                JaxaHimawariRegionEvidenceProvider(
                    JaxaHimawariRegionClient(),
                    SatelliteArtifactStore(weather_config.artifact_directory),
                    raw_store,
                    lookback_minutes=weather_config.himawari_region_lookback_minutes,
                    zoom=weather_config.himawari_region_zoom,
                    tile_radius=weather_config.himawari_region_tile_radius,
                    adaptive_mosaic=weather_config.himawari_region_adaptive_mosaic,
                    scene_analyzer=scene_analyzer,
                ),
                "JAXA Himawari regional imagery",
            )
        )
    if (
        weather_config is not None
        and weather_config.meteosat
        and profile.satellite_provider == "meteosat"
    ):
        providers.append(
            OptionalEvidenceProvider(
                _meteosat_provider(
                    database, weather_config, scene_analyzer=scene_analyzer
                ),
                "EUMETSAT EUMETView Meteosat",
            )
        )
    if (
        weather_config is not None
        and weather_config.radar
        and profile.radar_site is not None
    ):
        providers.append(
            OptionalEvidenceProvider(
                _radar_provider(
                    database,
                    weather_config,
                    scene_analyzer=radar_scene_analyzer,
                ),
                f"NOAA/NWS RIDGE II {profile.radar_site}",
            )
        )
    if (
        weather_config is not None
        and weather_config.goes
        and profile.satellite_provider == "goes"
    ):
        providers.append(
            OptionalEvidenceProvider(
                _goes_provider(
                    database, weather_config, scene_analyzer=scene_analyzer
                ),
                "NOAA NESDIS GOES-East",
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
        UpstreamSurfaceNetworkEnricher(),
        NwpConsensusEnricher(),
        HistoricalHeatingBaselineEnricher(NceiMetarHistoryStore(database)),
        SameDayHighTemperatureOutlookEnricher(NceiMetarHistoryStore(database)),
        SolarHeatingWindowEnricher(),
        ObservedHeatingStatusEnricher(),
        RecoveryCapacityEnricher(),
    ]


def _dynamic_investigation_registry(
    database: str,
    hours: int,
    himawari: bool,
    profile: StationProfile,
    weather_config,
    scene_analyzer=None,
    radar_scene_analyzer=None,
) -> InvestigationToolRegistry:
    """Expose the configured non-core live providers as bounded Agent tools."""
    live = _live_provider(
        database,
        hours,
        himawari,
        profile,
        weather_config,
        scene_analyzer,
        radar_scene_analyzer,
    )
    tools: list[RegisteredEvidenceTool] = []
    for optional in live.base_provider.providers[1:]:
        provider = optional.provider
        if isinstance(provider, NeighborMetarEvidenceProvider):
            name = "neighbor_surface_network"
            produces = frozenset({"neighbor_surface_observation"})
            description = (
                "Collect configured neighboring-airport METAR observations to "
                "test regional consistency, advection, fronts, or outflow."
            )
        elif isinstance(provider, JaxaHimawariEvidenceProvider):
            name = "himawari_point_series"
            produces = frozenset({"radiation_cloud", "surface_radiation"})
            description = (
                "Collect quantitative airport-point JAXA SWR and cloud optical "
                "thickness to test the surface-energy and cloud hypotheses."
            )
        elif isinstance(provider, JaxaHimawariRegionEvidenceProvider):
            name = "himawari_region_sequence"
            produces = frozenset({"satellite_region", "satellite_scene"})
            description = (
                "Collect regional Himawari VIS/TIR/CLOT/cloud-type/SWR imagery "
                "and optional semantic vision for cloud morphology and motion."
            )
        elif isinstance(provider, OpenMeteoNwpEvidenceProvider):
            name = "nwp_explicit_runs"
            produces = frozenset({"nwp_guidance"})
            description = (
                "Collect frozen explicit ECMWF/ICON/GFS runs for future cloud, "
                "wind, air-mass, precipitation, and temperature scenarios."
            )
        elif isinstance(provider, NwsForecastEvidenceProvider):
            name = "nwp_official_hourly"
            produces = frozenset({"nwp_guidance"})
            description = (
                "Collect the official NWS hourly point forecast as an additional "
                "future weather scenario for supported US stations."
            )
        elif isinstance(provider, EumetviewMeteosatEvidenceProvider):
            name = "meteosat_region_sequence"
            produces = frozenset({"satellite_region", "satellite_scene"})
            description = (
                "Collect regional Meteosat imagery and optional semantic vision "
                "for cloud morphology and motion."
            )
        elif isinstance(provider, NoaaGoesEvidenceProvider):
            name = "goes_region_sequence"
            produces = frozenset({"satellite_region", "satellite_scene"})
            description = (
                "Collect regional GOES imagery and optional semantic vision for "
                "cloud morphology and motion."
            )
        elif isinstance(provider, NwsRadarEvidenceProvider):
            name = "radar_reflectivity_sequence"
            produces = frozenset({"radar_region", "radar_scene"})
            description = (
                "Collect recent radar reflectivity and optional semantic vision "
                "to test precipitation, convection, cold-pool, or outflow risk."
            )
        else:  # pragma: no cover - all configured providers are mapped explicitly
            raise TypeError(
                f"unmapped dynamic evidence provider: {type(provider).__name__}"
            )
        tools.append(
            RegisteredEvidenceTool(
                name=name,
                description=description,
                provider=optional,
                produces_source_groups=produces,
            )
        )
    return InvestigationToolRegistry(tools)


async def _analyze(
    station: str,
    hours: int,
    database: str,
    himawari: bool,
    llm_config,
    weather_config,
    vision_config,
    vision_enabled: bool,
    model: str | None,
    threshold_c: float | None = None,
    request_id: str | None = None,
    task_id: str | None = None,
):
    profile = StationProfileRepository().load(station)
    if (
        profile.decision_architecture == "scientific_threshold_debate"
        and threshold_c is None
    ):
        raise ValueError(
            f"{station} scientific threshold analysis requires --threshold-c; "
            "the event is interpreted as strictly greater than that value"
        )
    scene_analyzer = _build_scene_analyzer(
        llm_config,
        vision_config,
        enabled=vision_enabled,
        cache_directory=Path(weather_config.artifact_directory) / ".semantic-cache",
    )
    radar_scene_analyzer = _build_radar_scene_analyzer(
        llm_config,
        vision_config,
        enabled=vision_enabled,
        cache_directory=(
            Path(weather_config.artifact_directory) / ".radar-semantic-cache"
        ),
    )
    analyst = _build_weather_analyst(profile, llm_config, model)
    repository = SQLiteWeatherRepository(database)
    if profile.decision_architecture == "scientific_threshold_debate":
        assert threshold_c is not None
        if not isinstance(analyst, OpenAIThresholdDebateAnalyst):
            raise TypeError("scientific profile requires threshold debate analyst")
        raw_store = SQLiteRawWeatherStore(database)
        service = ScientificThresholdWorkflowService(
            initial_provider=AviationWeatherEvidenceProvider(
                AviationWeatherClient(), raw_store, metar_hours=hours
            ),
            registry=_dynamic_investigation_registry(
                database,
                hours,
                himawari,
                profile,
                weather_config,
                scene_analyzer,
                radar_scene_analyzer,
            ),
            enrichers=_deterministic_enrichers(database),
            investigator=analyst.investigator,
            analyst=analyst,
            repository=repository,
            investigation_repository=repository,
            max_tool_calls=weather_config.investigation_tool_budget,
            stage_timeout_seconds=weather_config.workflow_stage_timeout_seconds,
            event_sink=lambda event: print(
                json.dumps(event, ensure_ascii=False),
                file=sys.stderr,
                flush=True,
            ),
        )
        return await service.run(
            station,
            datetime.now(timezone.utc),
            threshold_c=threshold_c,
            request_id=request_id,
            task_id=task_id,
        )
    service = WeatherAnalysisService(
        evidence_provider=_live_provider(
            database,
            hours,
            himawari,
            StationProfileRepository().load(station),
            weather_config,
            scene_analyzer,
            radar_scene_analyzer,
        ),
        analyst=analyst,
        repository=repository,
    )
    return await service.run(
        station, datetime.now(timezone.utc), threshold_c=threshold_c
    )


def _build_weather_analyst(profile: StationProfile, llm_config, model: str | None):
    """Select a versioned station decision architecture without LLM routing."""
    if profile.decision_architecture in {
        "hot_cold_debate",
        "scientific_threshold_debate",
    }:
        return OpenAIThresholdDebateAnalyst.from_config(
            llm_config, model_override=model
        )
    return OpenAIWeatherAnalyst.from_config(llm_config, model_override=model)


async def _opportunity(
    station: str,
    hours: int,
    database: str,
    himawari: bool,
    llm_config,
    weather_config,
    vision_config,
    vision_enabled: bool,
    model: str | None,
    threshold_c: float | None = None,
):
    """Code-controlled handoff: freeze weather before any market request."""
    weather_run = None
    for attempt in range(2):
        try:
            weather_run = await _analyze(
                station,
                hours,
                database,
                himawari,
                llm_config,
                weather_config,
                vision_config,
                vision_enabled,
                model,
                threshold_c=threshold_c,
            )
            break
        except ModelBehaviorError:
            if attempt == 1:
                raise
    assert weather_run is not None
    outlook_items = [
        item
        for item in weather_run.evidence.items
        if item.source_group == "temperature_outlook"
    ]
    if not outlook_items:
        raise ValueError("temperature_outlook is required for investment handoff")
    outlook = max(outlook_items, key=lambda item: item.available_at)
    samples = outlook.values.get("forecast_sample_highs_c")
    if not isinstance(samples, list) or not samples:
        raise ValueError("temperature outlook has no forecast sample distribution")

    profile = StationProfileRepository().load(station)
    if not profile.polymarket_city_name:
        raise ValueError(f"station has no Polymarket city mapping: {station}")
    market = await PolymarketWeatherMarketClient().capture(
        station=station,
        city_name=profile.polymarket_city_name,
        local_date=weather_run.state.local_date,
    )
    PolymarketMarketStore(database).save(market)
    forecast = freeze_forecast_for_market(
        weather_run.signal,
        market,
        [float(value) for value in samples],
        nwp_ready=nwp_guidance_ready(
            weather_run.evidence, weather_run.state.local_date
        ),
        calibration_ready=False,
        evidence=weather_run.evidence,
    )
    repository = InvestmentRepository(database)
    repository.save_forecast(forecast)
    previous = repository.latest_trade_signal(station, forecast.local_date)
    proposal = await OpenAIInvestmentAnalyst.from_config(
        llm_config, model_override=model
    ).analyze(
        InvestmentHandoff(
            weather_forecast=forecast,
            weather_signal=weather_run.signal,
            market_snapshot=market,
            previous_trade_signal=previous,
        )
    )
    selected_quote = next(
        quote for quote in market.quotes if quote.bucket.label == proposal.bucket_label
    )
    confirmations = (
        2
        if previous is not None
        and previous.bucket_label == proposal.bucket_label
        and previous.side == proposal.side
        else 1
    )
    trade_signal = evaluate_investment_proposal(
        forecast,
        market,
        proposal,
        fee_rate=selected_quote.taker_fee_rate,
        confirmations=confirmations,
        config=TradePolicyConfig(
            require_nwp=profile.nwp_required_for_trade
        ),
    )
    repository.save_trade_signal(trade_signal)
    return {
        "weather_signal": weather_run.signal.model_dump(mode="json"),
        "frozen_weather_forecast": forecast.model_dump(mode="json"),
        "investment_proposal": proposal.model_dump(mode="json"),
        "trade_signal": trade_signal.model_dump(mode="json"),
        "execution_enabled": False,
    }


def _meteosat_provider(database: str, weather_config, *, scene_analyzer=None):
    return EumetviewMeteosatEvidenceProvider(
        EumetviewWmsClient(),
        MeteosatArtifactStore(weather_config.artifact_directory),
        SQLiteRawWeatherStore(database),
        lookback_minutes=weather_config.meteosat_lookback_minutes,
        width=weather_config.meteosat_width,
        height=weather_config.meteosat_height,
        longitude_radius_deg=weather_config.meteosat_longitude_radius_deg,
        latitude_radius_deg=weather_config.meteosat_latitude_radius_deg,
        scene_analyzer=scene_analyzer,
    )


def _goes_provider(database: str, weather_config, *, scene_analyzer=None):
    return NoaaGoesEvidenceProvider(
        NoaaGoesImageServerClient(),
        GoesArtifactStore(weather_config.artifact_directory),
        SQLiteRawWeatherStore(database),
        lookback_minutes=weather_config.goes_lookback_minutes,
        width=weather_config.goes_width,
        height=weather_config.goes_height,
        longitude_radius_deg=weather_config.goes_longitude_radius_deg,
        latitude_radius_deg=weather_config.goes_latitude_radius_deg,
        scene_analyzer=scene_analyzer,
    )


def _radar_provider(
    database: str,
    weather_config,
    *,
    scene_analyzer=None,
    lookback_minutes: int | None = None,
    frame_count: int | None = None,
):
    return NwsRadarEvidenceProvider(
        NwsRidgeRadarClient(),
        RadarArtifactStore(weather_config.artifact_directory),
        SQLiteRawWeatherStore(database),
        lookback_minutes=(
            lookback_minutes or weather_config.radar_lookback_minutes
        ),
        frame_count=frame_count or weather_config.radar_frame_count,
        scene_analyzer=scene_analyzer,
    )


async def _investigate(
    station: str,
    hours: int,
    database: str,
    himawari: bool,
    llm_config,
    weather_config,
    vision_config,
    vision_enabled: bool,
    model: str | None,
    tool_budget: int,
):
    if tool_budget < 0:
        raise ValueError("tool budget cannot be negative")
    profile = StationProfileRepository().load(station)
    raw_store = SQLiteRawWeatherStore(database)
    initial_provider = AviationWeatherEvidenceProvider(
        AviationWeatherClient(), raw_store, metar_hours=hours
    )
    tools = []
    if profile.neighbor_airports:
        tools.append(
            RegisteredEvidenceTool(
                name="neighbor_surface_network",
                description=(
                    "Collect recent METAR observations from configured nearby airports. "
                    "Use them only to diagnose upstream air masses, fronts, drylines or "
                    "outflow boundaries; never substitute them for the settlement station."
                ),
                provider=OptionalEvidenceProvider(
                    NeighborMetarEvidenceProvider(
                        AviationWeatherClient(), raw_store, hours=min(6, hours)
                    ),
                    "Aviation Weather Center neighbor METAR network",
                ),
            )
        )
    if himawari and profile.himawari_supported:
        tools.append(
            RegisteredEvidenceTool(
                name="himawari_point_series",
                description=(
                    "Collect JAXA Himawari cloud optical thickness plus quantitative "
                    "airport-point SWR. If the time-series endpoint has no finite SWR, "
                    "rebuild a recent series from the official map point-pick endpoint."
                ),
                provider=OptionalEvidenceProvider(
                    JaxaHimawariEvidenceProvider(
                        JaxaHimawariClient(), raw_store
                    ),
                    "JAXA Himawari Monitor P-Tree",
                ),
            )
        )
        if weather_config.himawari_region:
            tools.append(
                RegisteredEvidenceTool(
                    name="himawari_region_sequence",
                    description=(
                        "Collect and archive a frozen-time regional sequence of JAXA "
                        "Himawari VIS, TIR, CLOT, cloud-type and rendered SWR PNG tiles. "
                        "Use it for spatial cloud morphology and motion proxies. Rendered "
                        "SWR imagery is not a calibrated scalar W/m^2 observation."
                    ),
                    provider=OptionalEvidenceProvider(
                        JaxaHimawariRegionEvidenceProvider(
                            JaxaHimawariRegionClient(),
                            SatelliteArtifactStore(
                                weather_config.artifact_directory
                            ),
                            raw_store,
                            lookback_minutes=(
                                weather_config.himawari_region_lookback_minutes
                            ),
                            zoom=weather_config.himawari_region_zoom,
                            tile_radius=weather_config.himawari_region_tile_radius,
                            adaptive_mosaic=(
                                weather_config.himawari_region_adaptive_mosaic
                            ),
                            scene_analyzer=_build_scene_analyzer(
                                llm_config,
                                vision_config,
                                enabled=vision_enabled,
                                cache_directory=(
                                    Path(weather_config.artifact_directory)
                                    / ".semantic-cache"
                                ),
                            ),
                        ),
                        "JAXA Himawari regional rendered tiles",
                    ),
                )
            )
    if weather_config.meteosat and profile.satellite_provider == "meteosat":
        tools.append(
            RegisteredEvidenceTool(
                name="meteosat_region_sequence",
                description=(
                    "Collect a frozen-time EUMETSAT Meteosat MTG FCI regional "
                    "sequence: Geo Colour and IR10.5 time series plus latest "
                    "Cloud Type and Dust imagery. It archives annotated images "
                    "and creates provider-neutral satellite_scene facts. "
                    "Rendered brightness is not scalar radiation."
                ),
                provider=OptionalEvidenceProvider(
                    _meteosat_provider(
                        database,
                        weather_config,
                        scene_analyzer=_build_scene_analyzer(
                            llm_config,
                            vision_config,
                            enabled=vision_enabled,
                            cache_directory=(
                                Path(weather_config.artifact_directory)
                                / ".semantic-cache"
                            ),
                        ),
                    ),
                    "EUMETSAT EUMETView Meteosat",
                ),
            )
        )
    if weather_config.goes and profile.satellite_provider == "goes":
        tools.append(
            RegisteredEvidenceTool(
                name="goes_region_sequence",
                description=(
                    "Collect a frozen NOAA GOES-East regional sequence: GeoColor "
                    "and ABI band 13 infrared time series plus a latest ABI band 10 "
                    "water-vapour image. It archives annotated images and creates "
                    "provider-neutral satellite_scene facts. Rendered colours and "
                    "brightness are not scalar radiation or calibrated cloud values."
                ),
                provider=OptionalEvidenceProvider(
                    _goes_provider(
                        database,
                        weather_config,
                        scene_analyzer=_build_scene_analyzer(
                            llm_config,
                            vision_config,
                            enabled=vision_enabled,
                            cache_directory=(
                                Path(weather_config.artifact_directory)
                                / ".semantic-cache"
                            ),
                        ),
                    ),
                    "NOAA NESDIS GOES-East",
                ),
            )
        )
    if weather_config.radar and profile.radar_site is not None:
        tools.append(
            RegisteredEvidenceTool(
                name="radar_reflectivity_sequence",
                description=(
                    f"Collect and archive the recent {profile.radar_site} NWS RIDGE II "
                    "base-reflectivity sequence for precipitation, convection and possible "
                    "outflow-boundary screening. Reflectivity alone cannot prove surface "
                    "cooling; inspect radar_scene semantic status and limitations."
                ),
                provider=OptionalEvidenceProvider(
                    _radar_provider(
                        database,
                        weather_config,
                        scene_analyzer=_build_radar_scene_analyzer(
                            llm_config,
                            vision_config,
                            enabled=vision_enabled,
                            cache_directory=(
                                Path(weather_config.artifact_directory)
                                / ".radar-semantic-cache"
                            ),
                        ),
                    ),
                    f"NOAA/NWS RIDGE II {profile.radar_site}",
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


def _build_scene_analyzer(
    llm_config,
    vision_config,
    *,
    enabled: bool,
    model_override: str | None = None,
    cache_directory: Path | None = None,
) -> CommonSatelliteSceneAnalyzer:
    if not enabled:
        return CommonSatelliteSceneAnalyzer()
    resolved = vision_config.resolve_llm(llm_config)
    analyst = OpenAIWeatherAnalyst.from_config(
        resolved,
        model_override=model_override,
    )
    return CommonSatelliteSceneAnalyzer(
        OpenAIAgentsSatelliteVisionBackend(
            analyst.model,
            model_name=analyst.model_name,
            max_assets=vision_config.max_assets,
            image_detail=vision_config.image_detail,
            max_attempts=resolved.stage_max_attempts,
            retry_backoff_seconds=resolved.stage_retry_backoff_seconds,
            base_url=analyst.base_url,
            model_settings=analyst.model_settings,
        ),
        semantic_cache=(
            FileSatelliteSemanticCache(cache_directory)
            if cache_directory is not None
            else None
        ),
    )


def _build_radar_scene_analyzer(
    llm_config,
    vision_config,
    *,
    enabled: bool,
    model_override: str | None = None,
    cache_directory: Path | None = None,
) -> CommonRadarSceneAnalyzer:
    if not enabled:
        return CommonRadarSceneAnalyzer()
    resolved = vision_config.resolve_llm(llm_config)
    analyst = OpenAIWeatherAnalyst.from_config(
        resolved,
        model_override=model_override,
    )
    return CommonRadarSceneAnalyzer(
        OpenAIAgentsRadarVisionBackend(
            analyst.model,
            model_name=analyst.model_name,
            max_assets=vision_config.max_assets,
            image_detail=vision_config.image_detail,
            max_attempts=resolved.stage_max_attempts,
            retry_backoff_seconds=resolved.stage_retry_backoff_seconds,
            base_url=analyst.base_url,
            model_settings=analyst.model_settings,
        ),
        semantic_cache=(
            FileRadarSemanticCache(cache_directory)
            if cache_directory is not None
            else None
        ),
    )


async def _vision_check(llm_config, vision_config, model_override: str | None):
    """Test modality and structured output without downloading weather data."""
    observed_at = datetime.now(timezone.utc)
    image = Image.new("RGBA", (128, 128), (20, 45, 80, 255))
    draw = ImageDraw.Draw(image)
    draw.ellipse((22, 35, 105, 91), fill=(235, 235, 235, 255))
    draw.line((64, 52, 64, 76), fill=(255, 45, 45, 255), width=3)
    draw.line((52, 64, 76, 64), fill=(255, 45, 45, 255), width=3)
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    png_bytes = buffer.getvalue()
    with TemporaryDirectory(prefix="weather-vision-check-") as directory:
        path = Path(directory) / "synthetic-scene.png"
        path.write_bytes(png_bytes)
        request = SatelliteSceneRequest(
            station="VISION_CHECK",
            as_of=observed_at,
            frames=(
                SceneFrameInput(
                    product="VIS_TEST",
                    observed_at=observed_at,
                    png_bytes=png_bytes,
                    focus_pixel_x=64,
                    focus_pixel_y=64,
                ),
            ),
            visual_assets=(
                SceneVisualAsset(
                    asset_id="synthetic-vision-check",
                    role="capability_probe",
                    product="VIS_TEST",
                    path=path,
                    observed_at=observed_at,
                ),
            ),
        )
        analyzer = _build_scene_analyzer(
            llm_config,
            vision_config,
            enabled=True,
            model_override=model_override,
        )
        result = await analyzer.analyze(request)
    resolved = vision_config.resolve_llm(llm_config)
    return {
        "model": model_override or resolved.model,
        "api_mode": resolved.api_mode,
        "base_url": resolved.base_url,
        "semantic_status": result.semantic_status,
        "semantic_backend": result.semantic_backend,
        "failure_category": result.semantic_failure_category,
        "error_type": result.semantic_error_type,
        "validation_warnings": result.semantic_validation_warnings,
        "interpretation": (
            result.semantic_interpretation.model_dump(mode="json")
            if result.semantic_interpretation
            else None
        ),
    }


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
        "temperature_outlook",
        "solar_window",
        "observed_heating_status",
        "recovery_capacity",
        "upstream_surface_network",
        "nwp_consensus",
        "radiation_cloud",
        "surface_radiation",
        "forecast_context",
        "satellite_region",
        "satellite_scene",
        "radar_region",
        "radar_scene",
    }
    selected = {}
    for item in package.items:
        if item.source_group not in groups:
            continue
        values = item.values
        if item.source_group == "satellite_region":
            values = {
                key: item.values.get(key)
                for key in (
                    "products",
                    "frame_count",
                    "lookback_minutes",
                    "assumed_publication_lag_minutes",
                    "requested_latest_observed_at",
                    "unavailable_products",
                    "freshness_by_product",
                    "data_quality_status",
                    "product_summaries",
                    "scene_analysis_evidence_id",
                )
            }
        elif item.source_group == "satellite_scene":
            values = {
                key: item.values.get(key)
                for key in (
                    "analyzer_version",
                    "products",
                    "semantic_status",
                    "semantic_backend",
                    "semantic_interpretation",
                    "limitations",
                    "visual_assets",
                )
            }
        elif item.source_group == "radar_region":
            values = {
                key: item.values.get(key)
                for key in (
                    "radar_site",
                    "product",
                    "lookback_minutes",
                    "frame_count",
                    "timestamp_basis",
                    "contact_sheet_path",
                    "scene_analysis_evidence_id",
                )
            }
        elif item.source_group == "radar_scene":
            values = {
                key: item.values.get(key)
                for key in (
                    "analyzer_version",
                    "radar_site",
                    "frame_count",
                    "semantic_status",
                    "semantic_backend",
                    "semantic_interpretation",
                    "limitations",
                    "visual_assets",
                )
            }
        elif item.source_group in {"radiation_cloud", "surface_radiation"}:
            values = {
                key: item.values.get(key)
                for key in (
                    "product",
                    "unit",
                    "latest_value",
                    "recent_six_point_mean",
                    "recent_six_point_change",
                    "quality_status",
                    "qualifies_as_scalar_swr",
                    "freshness",
                    "data_age_minutes",
                    "maximum_data_age_minutes",
                    "supplier_retry_count",
                )
            }
        elif item.source_group == "forecast_context":
            values = {
                key: item.values.get(key)
                for key in (
                    "report_type",
                    "valid_from",
                    "valid_to",
                    "hazard_codes",
                    "temperature_highs",
                )
            }
        selected[item.source_group] = {
            "evidence_id": item.evidence_id,
            "summary": item.summary,
            "values": values,
        }
    missing = missing_evidence_requirements(package, profile)
    collection_missing = [
        requirement
        for requirement in missing
        if not requirement.endswith(":semantic_success")
    ]
    visual_groups = required_semantic_success_groups(package, profile)
    visual_status = {
        source_group: any(
            item.source_group == source_group
            and item.values.get("semantic_status") == "SUCCEEDED"
            for item in package.items
        )
        for source_group in sorted(visual_groups)
    }
    return json.dumps(
        {
            "station": package.station,
            "as_of": package.as_of.isoformat(),
            "evidence_collection_ready": not collection_missing,
            "visual_semantic_review_ready": (
                all(visual_status.values()) if visual_status else True
            ),
            "visual_semantic_status_by_group": visual_status,
            "formal_signal_inputs_ready": not missing,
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
