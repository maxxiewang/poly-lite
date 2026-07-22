"""Strict pilot backfill and baseline evaluation, with no market-price inputs."""
import argparse, json, math, time
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import pyarrow.parquet as pq

from .ingest.iem_asos import as_records as metar_records, fetch_observations
from .ingest.open_meteo_single_runs import as_records as nwp_records, fetch_run
from .paths import CURATED_ROOT, DATA_ROOT, PROJECT_ROOT
from .storage import write_parquet

UTC = timezone.utc

DEFAULT_EXPERIMENT_CONFIG = PROJECT_ROOT / "configs" / "experiment_v4_global.json"
UNAVAILABLE_RUNS_PATH = DATA_ROOT / "nwp_unavailable_runs.jsonl"
REPORTS_ROOT = DATA_ROOT / "reports"

def stations():
    return json.loads((PROJECT_ROOT / "configs" / "research_stations.json").read_text())

def experiment_config(path: Path | None = None):
    return json.loads((path or DEFAULT_EXPERIMENT_CONFIG).read_text())

def unavailable_runs():
    if not UNAVAILABLE_RUNS_PATH.exists():
        return set()
    return {
        (row["station_icao"], row["run_initialized_at_utc"])
        for row in (json.loads(line) for line in UNAVAILABLE_RUNS_PATH.read_text().splitlines() if line)
    }

def record_unavailable_run(station_icao: str, run: datetime, error: Exception):
    UNAVAILABLE_RUNS_PATH.parent.mkdir(parents=True, exist_ok=True)
    entry = {
        "station_icao": station_icao,
        "run_initialized_at_utc": run.isoformat(),
        "reason": str(error),
        "recorded_at_utc": datetime.now(UTC).isoformat(),
    }
    with UNAVAILABLE_RUNS_PATH.open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(entry, sort_keys=True) + "\n")

def save_report(report: dict, start: date, end: date):
    REPORTS_ROOT.mkdir(parents=True, exist_ok=True)
    path = REPORTS_ROOT / f"{report['experiment']['name']}_{start}_{end}.json"
    path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return path

def days(start: date, end: date):
    while start <= end:
        yield start
        start += timedelta(days=1)

def selected_dates(path: Path | None, start: date, end: date):
    if path is None:
        return tuple(days(start, end))
    payload = json.loads(path.read_text(encoding="utf-8"))
    values = tuple(sorted(date.fromisoformat(value) for value in payload["dates"] if start <= date.fromisoformat(value) <= end))
    if not values:
        raise ValueError("dates file contains no dates within --start/--end")
    return values

def utc_range(local_day: date, zone: str):
    tz = ZoneInfo(zone)
    start = datetime.combine(local_day, datetime.min.time(), tzinfo=tz).astimezone(UTC)
    end = datetime.combine(local_day + timedelta(days=1), datetime.min.time(), tzinfo=tz).astimezone(UTC)
    return start, end

def backfill(start: date, end: date, requested_days: tuple[date, ...] | None = None):
    requested_days = requested_days or tuple(days(start, end))
    existing_runs = {
        (row["station_icao"], row["run_initialized_at_utc"])
        for row in records("nwp_forecast_points")
    }
    existing_metar = records("metar_observations")
    known_unavailable = unavailable_runs()
    for station in stations():
        tz = ZoneInfo(station["timezone"])
        wanted_days = set(requested_days)
        present_days = {
            iso(row["observed_at_utc"]).astimezone(tz).date()
            for row in existing_metar if row["station_icao"] == station["icao"]
        }
        missing_days = sorted(wanted_days - present_days)
        for year_month in sorted({(day.year, day.month) for day in missing_days}):
            month_days = [day for day in missing_days if (day.year, day.month) == year_month]
            range_start, _ = utc_range(min(month_days), station["timezone"])
            _, range_end = utc_range(max(month_days), station["timezone"])
            print(f"METAR {station['icao']} {min(month_days)}..{max(month_days)}", flush=True)
            metar = fetch_observations(station["icao"], station["iem_station_id"], range_start, range_end, station["iem_network"])
            if not metar:
                raise RuntimeError(f"No METAR rows returned for {station['icao']} {min(month_days)}..{max(month_days)}")
            write_parquet("metar_observations", metar_records(metar))
            time.sleep(1.1)
        for local_day in requested_days:
            # A prior-day 18Z run is a valid fallback for North American daytime
            # decisions when a historical intraday run is not retained upstream.
            candidate_runs = [
                datetime.combine(local_day - timedelta(days=1), datetime.min.time(), tzinfo=UTC).replace(hour=18),
            ]
            for run in candidate_runs:
                key = (station["icao"], run.isoformat())
                if key in existing_runs or key in known_unavailable:
                    continue
                for attempt in range(4):
                    try:
                        rows = fetch_run(station["icao"], station["latitude"], station["longitude"], run)
                        write_parquet("nwp_forecast_points", nwp_records(rows))
                        existing_runs.add(key)
                        time.sleep(0.25)
                        break
                    except Exception as error:
                        message = str(error)
                        if "HTTP 400" in message or "contains no usable forecast points" in message:
                            record_unavailable_run(station["icao"], run, error)
                            known_unavailable.add(key)
                            print(f"NWP unavailable {station['icao']} {run.isoformat()}", flush=True)
                            break
                        if attempt == 3:
                            print(f"NWP failed {station['icao']} {run.isoformat()}: {error}", flush=True)
                        else:
                            time.sleep(2 ** attempt)

def records(dataset: str):
    output, seen = [], set()
    for path in (CURATED_ROOT / dataset).glob("*.parquet"):
        for row in pq.read_table(path).to_pylist():
            if dataset == "metar_observations":
                key = (row["station_icao"], row["observed_at_utc"], row["raw_text"])
            elif dataset == "nwp_forecast_points":
                key = (row["station_icao"], row["run_initialized_at_utc"], row["valid_at_utc"])
            else:
                key = tuple(sorted(row.items()))
            if key not in seen:
                seen.add(key)
                output.append(row)
    return output

def iso(value): return datetime.fromisoformat(value).astimezone(UTC)

def interpolate(rows, at):
    ordered = sorted(rows, key=lambda row: iso(row["valid_at_utc"]))
    before = [row for row in ordered if iso(row["valid_at_utc"]) <= at]
    after = [row for row in ordered if iso(row["valid_at_utc"]) >= at]
    if not before or not after: return None
    left, right = before[-1], after[0]
    a, b = iso(left["valid_at_utc"]), iso(right["valid_at_utc"])
    if a == b: return left["temperature_2m_c"]
    ratio = (at - a).total_seconds() / (b - a).total_seconds()
    return left["temperature_2m_c"] + ratio * (right["temperature_2m_c"] - left["temperature_2m_c"])

def nearest_model_row(rows, at):
    return min(rows, key=lambda row: abs((iso(row["valid_at_utc"]) - at).total_seconds()))

def metar_suppression(row):
    clouds = set(row.get("cloud_codes") or [])
    weather = set(row.get("weather_codes") or [])
    severe = any(code in {"RA", "DZ", "SHRA", "TS", "TSRA", "BR", "FG", "HZ"} for code in weather)
    return severe or bool(clouds.intersection({"BKN", "OVC"}))

def is_experiment_run(run_initialized_at_utc: str, local_day: date, timezone: ZoneInfo, config: dict):
    run_at = iso(run_initialized_at_utc)
    if "forecast_run_utc_day_offset" in config:
        expected_day = local_day + timedelta(days=config["forecast_run_utc_day_offset"])
        actual_day = run_at.date()
    else:
        expected_day = local_day + timedelta(days=config["forecast_run_local_day_offset"])
        actual_day = run_at.astimezone(timezone).date()
    return (
        run_at.hour == config["forecast_run_hour_utc"]
        and actual_day == expected_day
    )

def recovery_filters_pass(config: dict, target_gap_c: float, minutes_to_peak: int, observed_warming_rate_cph: float, recovery_rate_excess_cph: float):
    return (
        target_gap_c >= config.get("minimum_target_gap_c", float("-inf"))
        and minutes_to_peak <= config.get("maximum_minutes_to_model_peak", float("inf"))
        and observed_warming_rate_cph <= config.get("maximum_observed_warming_rate_c_per_hour", float("inf"))
        and recovery_rate_excess_cph >= config.get("minimum_recovery_rate_excess_c_per_hour", float("-inf"))
    )

def context_filters_pass(config: dict, observed_suppression: bool, model_clear_conflict: bool):
    return (
        (not config.get("requires_observed_suppression", False) or observed_suppression)
        and (not config.get("requires_model_clear_conflict", False) or model_clear_conflict)
    )

def fisher_exact_two_sided(success_a: int, total_a: int, success_b: int, total_b: int):
    if not total_a or not total_b:
        return None
    total_success = success_a + success_b
    total = total_a + total_b
    lower = max(0, total_success - total_b)
    upper = min(total_a, total_success)

    def probability(successes_in_a: int):
        return math.comb(total_a, successes_in_a) * math.comb(total_b, total_success - successes_in_a) / math.comb(total, total_success)

    observed = probability(success_a)
    return sum(probability(value) for value in range(lower, upper + 1) if probability(value) <= observed + 1e-12)

def evaluate(start: date, end: date, config_path: Path | None = None, requested_days: tuple[date, ...] | None = None):
    config = experiment_config(config_path)
    requested_days = requested_days or tuple(days(start, end))
    metar = records("metar_observations")
    nwp = records("nwp_forecast_points")
    by_station = defaultdict(list)
    for row in metar: by_station[row["station_icao"]].append(row)
    runs = defaultdict(list)
    for row in nwp: runs[(row["station_icao"], row["run_available_at_utc"])].append(row)
    station_timezones = {station["icao"]: ZoneInfo(station["timezone"]) for station in stations()}
    metar_by_station_day = defaultdict(lambda: defaultdict(list))
    for station_icao, station_rows in by_station.items():
        timezone_for_station = station_timezones.get(station_icao)
        if timezone_for_station is None:
            continue
        for row in station_rows:
            metar_by_station_day[station_icao][iso(row["observed_at_utc"]).astimezone(timezone_for_station).date()].append(row)
    path_by_station_day = defaultdict(dict)
    for (station_icao, available_at), path in runs.items():
        timezone_for_station = station_timezones.get(station_icao)
        if timezone_for_station is None or not path:
            continue
        initialized_at = path[0]["run_initialized_at_utc"]
        if "forecast_run_utc_day_offset" in config:
            decision_day = iso(initialized_at).date() - timedelta(days=config["forecast_run_utc_day_offset"])
        else:
            local_run_day = iso(initialized_at).astimezone(timezone_for_station).date()
            decision_day = local_run_day - timedelta(days=config["forecast_run_local_day_offset"])
        if not is_experiment_run(initialized_at, decision_day, timezone_for_station, config):
            continue
        current = path_by_station_day[station_icao].get(decision_day)
        if current is None or iso(available_at) > iso(current[0]):
            path_by_station_day[station_icao][decision_day] = (available_at, path)
    samples = []
    for station in stations():
        icao, tz = station["icao"], ZoneInfo(station["timezone"])
        for day in requested_days:
            day_rows = sorted(metar_by_station_day[icao][day], key=lambda row: iso(row["observed_at_utc"]))
            candidate_path = path_by_station_day[icao].get(day)
            if candidate_path is None:
                continue
            available_at, path = candidate_path
            for previous, current in zip(day_rows, day_rows[1:]):
                t0, t1 = iso(previous["observed_at_utc"]), iso(current["observed_at_utc"])
                local_hour = t1.astimezone(tz).hour
                if not (config["decision_local_hour_start"] <= local_hour <= config["decision_local_hour_end"]): continue
                if t1 <= t0: continue
                if (t1 - t0) > timedelta(minutes=config["max_metar_gap_minutes"]): continue
                if iso(available_at) > t1: continue
                m0, m1 = interpolate(path, t0), interpolate(path, t1)
                model_now = nearest_model_row(path, t1)
                future = [r["temperature_c"] for r in day_rows if iso(r["observed_at_utc"]) >= t1]
                day_end_utc = datetime.combine(day + timedelta(days=1), datetime.min.time(), tzinfo=tz).astimezone(UTC)
                model_future = [
                    r["temperature_2m_c"]
                    for r in path
                    if t1 <= iso(r["valid_at_utc"]) < day_end_utc
                ]
                if m0 is None or m1 is None or not future or not model_future: continue
                previous_level = previous["temperature_c"] - m0
                level = current["temperature_c"] - m1
                slope = (current["temperature_c"] - previous["temperature_c"]) - (m1 - m0)
                model_peak = max(model_future)
                model_peak_at = min(iso(r["valid_at_utc"]) for r in path if t1 <= iso(r["valid_at_utc"]) < day_end_utc and r["temperature_2m_c"] == model_peak)
                actual_peak = max(future)
                minutes_to_model_peak = int((model_peak_at - t1).total_seconds() / 60)
                interval_hours = (t1 - t0).total_seconds() / 3600
                target_gap = model_peak - current["temperature_c"]
                observed_warming_rate = (current["temperature_c"] - previous["temperature_c"]) / interval_hours
                model_remaining_rate = (model_peak - m1) / (minutes_to_model_peak / 60) if minutes_to_model_peak else float("inf")
                required_recovery_rate = target_gap / (minutes_to_model_peak / 60) if minutes_to_model_peak else float("inf")
                recovery_rate_excess = required_recovery_rate - model_remaining_rate
                trigger = (
                    previous_level <= config["previous_level_residual_max_c"]
                    and level <= config["latest_level_residual_max_c"]
                    and slope <= config["slope_residual_max_c"]
                )
                observed_suppression = metar_suppression(previous) or metar_suppression(current)
                model_cloud = model_now.get("cloud_cover_pct")
                model_clear_conflict = observed_suppression and model_cloud is not None and model_cloud <= 50
                trigger = (
                    trigger
                    and minutes_to_model_peak >= config["minimum_minutes_to_model_peak"]
                    and recovery_filters_pass(config, target_gap, minutes_to_model_peak, observed_warming_rate, recovery_rate_excess)
                    and context_filters_pass(config, observed_suppression, model_clear_conflict)
                )
                samples.append({"station":icao,"day":str(day),"decision_at_utc":t1.isoformat(),"local_hour":local_hour,"current_temp_c":current["temperature_c"],"target_gap_c":round(target_gap,2),"minutes_to_model_peak":minutes_to_model_peak,"observed_warming_rate_cph":round(observed_warming_rate,2),"model_remaining_rate_cph":round(model_remaining_rate,2),"required_recovery_rate_cph":round(required_recovery_rate,2),"recovery_rate_excess_cph":round(recovery_rate_excess,2),"trigger":trigger,"observed_suppression":observed_suppression,"model_cloud_cover_pct":model_cloud,"model_clear_conflict":model_clear_conflict,"previous_level_residual_c":round(previous_level,2),"level_residual_c":round(level,2),"slope_residual_c":round(slope,2),"model_peak_c":model_peak,"actual_peak_c":actual_peak,"model_peak_miss_c":round(model_peak-actual_peak,2),"missed_model_peak_by_1c":actual_peak <= model_peak-config["label_model_peak_miss_c"]})
    if samples:
        write_parquet("decision_snapshots", samples)
    def summarize(rows):
        n = len(rows); wins = sum(row["missed_model_peak_by_1c"] for row in rows)
        if not n: return {"samples":0}
        p, z = wins / n, 1.96
        denom = 1 + z*z/n; center = (p + z*z/(2*n))/denom
        half = z*math.sqrt((p*(1-p)+z*z/(4*n))/n)/denom
        return {"samples":n,"model_peak_miss_1c_count":wins,"unique_airport_days":len({(r["station"],r["day"]) for r in rows}),"miss_1c_rate":round(p,4),"miss_1c_wilson_95":[round(center-half,4),round(center+half,4)],"mean_model_peak_miss_c":round(sum(r["model_peak_miss_c"] for r in rows)/n,3)}
    grouped = defaultdict(list)
    for row in samples: grouped["trigger" if row["trigger"] else "control"].append(row)
    per_station = {}
    for station in sorted({row["station"] for row in samples}):
        per_station[station] = {name:summarize([row for row in rows if row["station"] == station]) for name,rows in grouped.items()}
    # One earliest trigger per airport-day; match to an unused non-trigger from a
    # different date but similar station/hour/current temperature/target gap.
    def match_variant(trigger_rows):
        earliest_triggers = {}
        for row in trigger_rows:
            key = (row["station"], row["day"])
            if key not in earliest_triggers or row["decision_at_utc"] < earliest_triggers[key]["decision_at_utc"]:
                earliest_triggers[key] = row
        used_controls = set(); used_control_days = set(); matched_trigger = []; matched_control = []
        for trigger_row in sorted(earliest_triggers.values(), key=lambda row: row["decision_at_utc"]):
            candidates = []
            for index, control in enumerate(grouped["control"]):
                if index in used_controls or (control["station"], control["day"]) in used_control_days or control["station"] != trigger_row["station"] or control["day"] == trigger_row["day"]:
                    continue
                hour_diff = abs(control["local_hour"] - trigger_row["local_hour"])
                temp_diff = abs(control["current_temp_c"] - trigger_row["current_temp_c"])
                gap_diff = abs(control["target_gap_c"] - trigger_row["target_gap_c"])
                if (hour_diff <= config["matching"]["local_hour_tolerance"]
                    and temp_diff <= config["matching"]["current_temperature_tolerance_c"]
                    and gap_diff <= config["matching"]["model_peak_gap_tolerance_c"]):
                    candidates.append((2 * hour_diff + temp_diff + gap_diff, index, control))
            if candidates:
                _, index, control = min(candidates, key=lambda item: item[0])
                used_controls.add(index); used_control_days.add((control["station"], control["day"])); matched_trigger.append(trigger_row); matched_control.append(control)
        trigger_summary, control_summary = summarize(matched_trigger), summarize(matched_control)
        trigger_wins = trigger_summary.get("model_peak_miss_1c_count", 0)
        control_wins = control_summary.get("model_peak_miss_1c_count", 0)
        pairs = len(matched_trigger)
        risk_difference = (trigger_wins / pairs - control_wins / pairs) if pairs else None
        return {
            "trigger": trigger_summary,
            "control": control_summary,
            "pairs": pairs,
            "risk_difference": round(risk_difference, 4) if risk_difference is not None else None,
            "fisher_exact_two_sided_p": round(fisher_exact_two_sided(trigger_wins, pairs, control_wins, pairs), 6) if pairs else None,
        }
    coverage = {
        station: len({row["day"] for row in samples if row["station"] == station})
        for station in sorted({row["station"] for row in samples})
    }
    summary = {"experiment":config,"period":[str(start),str(end)],"sampled_local_days":[str(day) for day in requested_days],"label":"model_peak_miss_1c means the future same-local-day METAR maximum was at least 1C below the point-in-time NWP peak","sample_coverage_airport_days":coverage,"overall":{name:summarize(rows) for name,rows in grouped.items()},"by_station":per_station,"matched_airport_day_comparison":match_variant(grouped["trigger"]),"matching":"same station; different local date; configured local-hour, current-temperature, and model-peak-gap tolerances","note":"Matched comparison uses one earliest trigger per airport-day. Treat results as exploratory unless the period is held out before the frozen rule is evaluated."}
    summary["report_path"] = str(save_report(summary, start, end))
    print(json.dumps(summary, indent=2))

def main():
    parser=argparse.ArgumentParser(); parser.add_argument("action", choices=["backfill","evaluate"]); parser.add_argument("--start", required=True); parser.add_argument("--end", required=True); parser.add_argument("--experiment-config", type=Path); parser.add_argument("--dates-file", type=Path); args=parser.parse_args()
    start, end = date.fromisoformat(args.start), date.fromisoformat(args.end)
    requested_days = selected_dates(args.dates_file, start, end)
    if args.action == "backfill": backfill(start,end,requested_days)
    else: evaluate(start,end,args.experiment_config,requested_days)
if __name__ == "__main__": main()
