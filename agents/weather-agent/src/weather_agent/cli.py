"""Small operational CLI for inspecting the initial implementation."""

from __future__ import annotations

import argparse
import asyncio
import json
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw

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
from weather_agent.himawari_region import (
    JaxaHimawariRegionClient,
    JaxaHimawariRegionEvidenceProvider,
    SatelliteArtifactStore,
)
from weather_agent.investigation import (
    InvestigationToolRegistry,
    RegisteredEvidenceTool,
)
from weather_agent.investigation_service import WeatherInvestigationService
from weather_agent.metar_features import MetarHeatingFeatureEnricher
from weather_agent.models import SUPPORTED_STATIONS
from weather_agent.ncei_history import NceiGlobalHourlyClient, NceiMetarHistoryStore
from weather_agent.observation_store import SQLiteRawWeatherStore
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.openai_investigator import OpenAIWeatherInvestigator
from weather_agent.profiles import StationProfile, StationProfileRepository
from weather_agent.prediction import (
    ObservedHeatingStatusEnricher,
    RecoveryCapacityEnricher,
    SolarHeatingWindowEnricher,
)
from weather_agent.repository import SQLiteWeatherRepository
from weather_agent.satellite_scene import (
    CommonSatelliteSceneAnalyzer,
    FileSatelliteSemanticCache,
    OpenAIAgentsSatelliteVisionBackend,
    SatelliteSceneRequest,
    SceneFrameInput,
    SceneVisualAsset,
)
from weather_agent.service import WeatherAnalysisService
from weather_agent.validation import missing_evidence_requirements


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
        help="fetch and archive regional Himawari PNG sequences without an LLM call",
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
        "--himawari", action=argparse.BooleanOptionalAction, default=None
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
            )
        )
        print(package.model_dump_json(indent=2))
        return
    if args.command == "vision-check":
        result = asyncio.run(
            _vision_check(config.llm, config.vision, args.model)
        )
        print(json.dumps(result, ensure_ascii=False, indent=2))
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
                config.weather,
                config.vision,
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
    provider = _live_provider(database, hours, himawari, profile)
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
):
    profile = StationProfileRepository().load(station)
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
        scene_analyzer=_build_scene_analyzer(
            llm_config,
            vision_config,
            enabled=vision_enabled,
            model_override=vision_model,
            cache_directory=Path(artifact_directory) / ".semantic-cache",
        ),
    )
    return await provider.collect(station, datetime.now(timezone.utc), profile)


def _live_provider(
    database: str, hours: int, himawari: bool, profile: StationProfile
):
    raw_store = SQLiteRawWeatherStore(database)
    providers = [
        AviationWeatherEvidenceProvider(
            AviationWeatherClient(), raw_store, metar_hours=hours
        )
    ]
    if himawari and profile.himawari_supported:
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
    station: str,
    hours: int,
    database: str,
    himawari: bool,
    llm_config,
    model: str | None,
):
    service = WeatherAnalysisService(
        evidence_provider=_live_provider(
            database,
            hours,
            himawari,
            StationProfileRepository().load(station),
        ),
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
    weather_config,
    vision_config,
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
                            scene_analyzer=_build_scene_analyzer(
                                llm_config,
                                vision_config,
                                enabled=vision_config.enabled,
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
        ),
        semantic_cache=(
            FileSatelliteSemanticCache(cache_directory)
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
