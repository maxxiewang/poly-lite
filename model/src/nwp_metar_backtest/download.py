"""CLI for source capture. It does not create strategy labels or trade signals."""

import argparse
from datetime import datetime, timedelta, timezone

from .ingest.iem_asos import as_records as metar_records
from .ingest.iem_asos import fetch_observations
from .ingest.open_meteo_single_runs import as_records as nwp_records
from .ingest.open_meteo_single_runs import fetch_run
from .storage import write_parquet


def parse_utc(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise argparse.ArgumentTypeError("Timestamp must include an explicit UTC offset or Z")
    return parsed.astimezone(timezone.utc)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Download raw NWP/METAR history and write normalized Parquet.")
    subparsers = parser.add_subparsers(dest="source", required=True)

    nwp = subparsers.add_parser("ecmwf-run", help="Download one historical ECMWF single run.")
    nwp.add_argument("--icao", required=True)
    nwp.add_argument("--latitude", type=float, required=True)
    nwp.add_argument("--longitude", type=float, required=True)
    nwp.add_argument("--run", required=True, type=parse_utc, help="UTC model initialization, e.g. 2025-07-01T06:00Z")

    metar = subparsers.add_parser("iem-metar", help="Download one METAR time range through IEM.")
    metar.add_argument("--icao", required=True)
    metar.add_argument("--iem-station", required=True)
    metar.add_argument("--iem-network", help="Verified IEM network identifier, e.g. FL_ASOS")
    metar.add_argument("--start", required=True, type=parse_utc)
    metar.add_argument("--end", required=True, type=parse_utc)
    return parser


def main() -> None:
    args = build_parser().parse_args()
    if args.source == "ecmwf-run":
        rows = fetch_run(args.icao, args.latitude, args.longitude, args.run)
        path = write_parquet("nwp_forecast_points", nwp_records(rows))
    else:
        if args.end <= args.start:
            raise SystemExit("--end must be later than --start")
        rows = fetch_observations(args.icao, args.iem_station, args.start, args.end, network=args.iem_network)
        if not rows:
            raise SystemExit("No METAR rows returned. Check IEM station mapping and requested period.")
        path = write_parquet("metar_observations", metar_records(rows))
    print(path)


if __name__ == "__main__":
    main()
