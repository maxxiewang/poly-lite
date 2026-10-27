"""Offline checkpoint observations for upward settlement risk.

Every checkpoint is an independent observation of the full favourite panel.
This module neither waits for a later signal nor reconstructs unavailable NWP
decisions. Histories are scanned per token, without a global price-point index.
"""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
import math
import re
from zoneinfo import ZoneInfo

from backtest_weather_price_bands import degree
from download_polymarket_temperature_city_history import parse_time
from restore_weather_price_archives import metadata_error


def checkpoint_labels():
    """Return the 109 independent city-local checkpoints, including 19:00."""
    return [f"{minute // 60:02d}:{minute % 60:02d}"
            for minute in range(10 * 60, 19 * 60 + 1, 5)]


def is_upper_open(title):
    """Whether a temperature bucket has an unbounded upper endpoint."""
    return isinstance(title, str) and bool(
        re.search(r"\bor\s+(?:higher|above)\s*$", title, re.IGNORECASE)
    )


def _checked_history(points):
    """Validate all points, sort only if necessary, and reject conflicting ties."""
    if not isinstance(points, list):
        return None, "invalid_price_history", False, 0
    ordered = True
    previous_time = None
    previous_price = None
    duplicates = 0
    for point in points:
        if not isinstance(point, dict):
            return None, "invalid_price_points", False, 0
        stamp, price = point.get("t"), point.get("p")
        if (isinstance(stamp, bool) or isinstance(price, bool)
                or not isinstance(stamp, (int, float))
                or not isinstance(price, (int, float))
                or not math.isfinite(stamp) or not math.isfinite(price)
                or stamp != int(stamp) or not 0 <= price <= 1):
            return None, "invalid_price_points", False, 0
        if previous_time is not None:
            if stamp < previous_time:
                ordered = False
            elif stamp == previous_time:
                if price != previous_price:
                    return None, "conflicting_duplicate_price_points", False, 0
                duplicates += 1
        previous_time, previous_price = stamp, price
    if ordered:
        return points, None, False, duplicates

    # Most archives are already ordered. Only malformed ordering needs an
    # additional list of references; no timestamp dictionary is constructed.
    points = sorted(points, key=lambda point: point["t"])
    duplicates = 0
    for previous, current in zip(points, points[1:]):
        if previous["t"] == current["t"]:
            if previous["p"] != current["p"]:
                return None, "conflicting_duplicate_price_points", True, 0
            duplicates += 1
    return points, None, True, duplicates


def replay_day(payload, city, day, *, price_cap=0.92, price_floor=0.0,
               max_staleness_seconds=300):
    """Return 109 checkpoint rows and a day audit from a local raw archive.

    Outcomes are populated only for eligible observations. Rejected favourite
    prices remain in the row where a complete panel exists, for auditability.
    Invalid archives exclude the whole day explicitly at every checkpoint.
    """
    if (isinstance(price_cap, bool) or not isinstance(price_cap, (int, float))
            or not math.isfinite(price_cap) or not 0 < price_cap <= 1):
        raise ValueError("price_cap must be finite and in (0, 1]")
    if (isinstance(price_floor, bool) or not isinstance(price_floor, (int, float))
            or not math.isfinite(price_floor) or not 0 <= price_floor <= price_cap):
        raise ValueError("price_floor must be finite and in [0, price_cap]")
    if (isinstance(max_staleness_seconds, bool)
            or not isinstance(max_staleness_seconds, (int, float))
            or not math.isfinite(max_staleness_seconds)
            or max_staleness_seconds < 0):
        raise ValueError("max_staleness_seconds must be finite and nonnegative")

    local_zone = ZoneInfo(city["timezone"])
    labels = checkpoint_labels()
    checkpoints = [datetime.fromisoformat(f"{day}T{label}:00").replace(
        tzinfo=local_zone).astimezone(timezone.utc) for label in labels]
    checkpoint_stamps = [int(checkpoint.timestamp()) for checkpoint in checkpoints]
    event = payload.get("event") or {}
    if not isinstance(event, dict):
        event = {}
    history = payload.get("histories")
    point_count = sum(len(points) for points in history.values()
                      if isinstance(points, list)) if isinstance(history, dict) else 0
    audit = dict(city_id=city["id"], market_date=day,
                 price_points=point_count, exclusion=None, status_counts={},
                 unit_inferred_from_same_event=[], identical_duplicate_points=0,
                 unsorted_histories_sorted=0)
    rows = [dict(city_id=city["id"],
                 city=city.get("name_cn", city.get("name", str(city["id"]))),
                 timezone=city["timezone"], market_date=day,
                 checkpoint_local=label, checkpoint_utc=checkpoint.isoformat(),
                 status="excluded_day", entry_price=None, entry_bucket=None,
                 winning_bucket=None, final_winner_is_higher=None, outcome=None,
                 oldest_price_age_seconds=None, event_slug=event.get("slug"))
            for label, checkpoint in zip(labels, checkpoints)]

    def finish(exclusion=None):
        if exclusion:
            audit["exclusion"] = exclusion
            for row in rows:
                row["status"] = "excluded_day"
                row["final_winner_is_higher"] = None
                row["outcome"] = None
        audit["status_counts"] = dict(Counter(row["status"] for row in rows))
        return rows, audit

    if payload.get("exclusion"):
        return finish(payload["exclusion"])
    if (isinstance(payload.get("fidelity_minutes"), bool)
            or payload.get("fidelity_minutes") != 1):
        return finish("invalid_price_fidelity")
    meta = payload.get("metadata")
    try:
        error = metadata_error(meta)
    except (KeyError, TypeError, ValueError, AttributeError, OverflowError):
        return finish("invalid_market_metadata")
    if error:
        return finish(error)
    if any(market["market_date"] != day for market in meta):
        return finish("market_date_mismatch")
    start = parse_time(event.get("startDate") or event.get("creationDate"))
    close = parse_time(event.get("closedTime"))
    if start is None or close is None or close <= start:
        return finish("invalid_actual_closed_time")
    if any(parse_time(market["event_start_utc"]) != start
           or parse_time(market["event_closed_utc"]) != close for market in meta):
        return finish("inconsistent_event_times")
    if any(market["event_slug"] != event.get("slug") for market in meta):
        return finish("inconsistent_event_slug")

    try:
        titles = {market["yes_token"]: market["bucket_title"] for market in meta}
        order = {token: degree(title) for token, title in titles.items()}
    except (KeyError, TypeError, AttributeError):
        return finish("temperature_bucket_order_unverifiable")
    units = {value[1] for value in order.values() if value is not None}
    if len(units) == 1:
        unit = next(iter(units))
        for token, value in order.items():
            if value is None:
                inferred = degree(titles[token], unit)
                if inferred is not None:
                    order[token] = inferred
                    audit["unit_inferred_from_same_event"].append(titles[token])
    if (any(value is None for value in order.values())
            or len({value[1] for value in order.values()}) != 1
            or len({value[0] for value in order.values()}) != len(order)):
        return finish("temperature_bucket_order_unverifiable")
    upper_tokens = [token for token in order if is_upper_open(titles[token])]
    if (len(upper_tokens) > 1 or upper_tokens
            and order[upper_tokens[0]][0] != max(value[0] for value in order.values())):
        return finish("temperature_bucket_order_unverifiable")
    tokens = list(order)
    if not isinstance(history, dict) or set(history) != set(tokens):
        return finish("history_token_set_mismatch")
    winner = next(market for market in meta if market["is_winner"] == "true")
    winner_token = winner["yes_token"]
    for row in rows:
        row["winning_bucket"] = winner["bucket_title"]

    # Memory is O(tokens * checkpoints), apart from sorting an individual
    # unordered token history. Every raw point is validated, even outside the
    # observation window. Future updates are never carried backward.
    panels = [{} for _ in checkpoints]
    for token in tokens:
        points, error, sorted_history, duplicate_count = _checked_history(history[token])
        if error:
            return finish(error)
        audit["identical_duplicate_points"] += duplicate_count
        audit["unsorted_histories_sorted"] += int(sorted_history)
        cursor = 0
        latest = None
        for index, stamp in enumerate(checkpoint_stamps):
            while cursor < len(points) and points[cursor]["t"] <= stamp:
                point = points[cursor]
                if start <= point["t"] < close:
                    latest = (int(point["t"]), float(point["p"]))
                cursor += 1
            if latest is not None:
                panels[index][token] = latest

    for row, stamp, panel in zip(rows, checkpoint_stamps, panels):
        if stamp < start:
            row["status"] = "not_open"
            continue
        if stamp >= close:
            row["status"] = "closed"
            continue
        if len(panel) != len(tokens):
            row["status"] = "missing_panel"
            continue
        oldest_age = max(stamp - point[0] for point in panel.values())
        token = min(tokens, key=lambda key: (
            -panel[key][1], order[key][0], titles[key], key))
        price = panel[token][1]
        row.update(entry_price=price, entry_bucket=titles[token],
                   oldest_price_age_seconds=oldest_age)
        if oldest_age > max_staleness_seconds:
            row["status"] = "stale_panel"
        elif is_upper_open(titles[token]):
            row["status"] = "upper_open_bucket"
        elif price > price_cap:
            row["status"] = "price_above_cap"
        elif price <= 0:
            row["status"] = "nonpositive_price"
        elif price < price_floor:
            row["status"] = "price_below_floor"
        else:
            outcome = ("same" if token == winner_token else "up"
                       if order[winner_token][0] > order[token][0] else "down")
            row.update(status="eligible", outcome=outcome,
                       final_winner_is_higher=outcome == "up")
    return finish()
