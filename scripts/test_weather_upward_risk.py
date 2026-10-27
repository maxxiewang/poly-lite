"""Offline behavioral tests and a deliberately slow independent replay oracle.

The oracle performs a fresh scan of every token history for every checkpoint.
It does not call the production replay's panel, ordering, or timestamp helpers,
so it can also verify selected real archived days without running the full study.
"""
from __future__ import annotations

import copy
from datetime import datetime, time, timezone
import math
import re
import unittest
from zoneinfo import ZoneInfo

from weather_upward_risk_replay import checkpoint_labels, is_upper_open, replay_day


CITY = {"id": 49, "name": "Qingdao", "name_cn": "青岛", "timezone": "Asia/Shanghai"}
DAY = "2026-09-01"
TOKENS = ("a", "b", "c", "d")


def local_timestamp(clock: str, day: str = DAY, city: dict | None = None) -> int:
    zone = ZoneInfo((city or CITY)["timezone"])
    return int(datetime.fromisoformat(f"{day}T{clock}").replace(tzinfo=zone).timestamp())


def iso_utc(timestamp: int) -> str:
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat()


def fixture(prices=(), *, titles=("20°C", "21°C"), winner="b", day=DAY, city=None,
            start="09:00", close="20:00"):
    city = city or CITY
    start_utc = iso_utc(local_timestamp(start, day, city))
    close_utc = iso_utc(local_timestamp(close, day, city))
    tokens = TOKENS[:len(titles)]
    metadata = [dict(market_date=day, event_slug=f"test-{city['id']}-{day}",
                     event_start_utc=start_utc, event_closed_utc=close_utc,
                     yes_token=token, bucket_title=title, bucket_threshold=str(index),
                     final_yes_price=1 if token == winner else 0,
                     is_winner=str(token == winner).lower())
                for index, (token, title) in enumerate(zip(tokens, titles))]
    histories = {token: [] for token in tokens}
    for clock, values in prices:
        for token, value in values.items():
            histories[token].append({"t": local_timestamp(clock, day, city), "p": value})
    return dict(event=dict(slug=metadata[0]["event_slug"], startDate=start_utc, closedTime=close_utc),
                metadata=metadata, histories=histories, exclusion=None, fidelity_minutes=1)


def at(rows, checkpoint):
    return next(row for row in rows if row["checkpoint_local"] == checkpoint)


def naive_replay_oracle(payload, city, day, price_cap=.92, max_staleness_seconds=300,
                        price_floor=0.0):
    """Independently evaluate *valid* archive days using naive as-of scans.

    Invalid or contradictory source days raise ValueError: use the production
    exclusion audit and dedicated tests for those days, rather than treating
    invalid inputs as no-trade observations. Returned dictionaries contain only
    fields whose semantics are independent of serialization/audit details.
    """
    metadata = payload["metadata"]
    if payload.get("exclusion"):
        raise ValueError("Oracle needs an unexcluded archive day")
    winners = [row for row in metadata if row["is_winner"] == "true"]
    if len(winners) != 1:
        raise ValueError("Oracle needs one final winner")
    winner = winners[0]
    parse_utc = lambda value: int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp())
    start = parse_utc(payload["event"].get("startDate") or payload["event"]["creationDate"])
    close = parse_utc(payload["event"]["closedTime"])
    if close <= start:
        raise ValueError("Oracle needs a valid actual closedTime")
    tokens = [row["yes_token"] for row in metadata]
    if len(set(tokens)) != len(tokens) or set(tokens) != set(payload["histories"]):
        raise ValueError("Oracle needs one complete token history set")
    titles = {row["yes_token"]: row["bucket_title"] for row in metadata}
    explicit_units = set()
    lower = {}
    for token, title in titles.items():
        normalized = title.replace("−", "-").replace("–", "-")
        number = re.match(r"\s*(-?\d+(?:\.\d+)?)", normalized)
        units = re.findall(r"°\s*([CF])", title)
        if not number or len(units) > 1:
            raise ValueError("Unrecognized temperature bucket")
        explicit_units.update(units)
        lower[token] = float(number.group(1))
    if len(explicit_units) != 1:
        raise ValueError("Oracle needs a consistent event temperature unit")
    validated = {}
    for token in tokens:
        distinct = {}
        for point in payload["histories"][token]:
            timestamp, price = point["t"], point["p"]
            if (isinstance(timestamp, bool) or isinstance(price, bool)
                    or not isinstance(timestamp, (int, float)) or not isinstance(price, (int, float))
                    or not math.isfinite(timestamp) or not math.isfinite(price)
                    or int(timestamp) != timestamp or not 0 <= price <= 1):
                raise ValueError("Invalid price point")
            if timestamp in distinct and distinct[timestamp] != price:
                raise ValueError("Conflicting duplicate price point")
            distinct[timestamp] = price
        validated[token] = list(distinct.items())

    rows = []
    zone = ZoneInfo(city["timezone"])
    date = datetime.fromisoformat(day).date()
    for minute in range(10 * 60, 19 * 60 + 1, 5):
        label = f"{minute // 60:02d}:{minute % 60:02d}"
        timestamp = int(datetime.combine(date, time(minute // 60, minute % 60), zone).timestamp())
        row = {"checkpoint_local": label}
        if timestamp < start:
            row["status"] = "not_open"
        elif timestamp >= close:
            row["status"] = "closed"
        else:
            latest = {}
            for token in tokens:
                available = [(t, p) for t, p in validated[token] if start <= t <= timestamp and t < close]
                if available:
                    latest[token] = max(available, key=lambda pair: pair[0])
            if len(latest) != len(tokens):
                row["status"] = "missing_panel"
            else:
                age = max(timestamp - point[0] for point in latest.values())
                row["oldest_price_age_seconds"] = age
                if age > max_staleness_seconds:
                    row["status"] = "stale_panel"
                else:
                    selected = min(tokens, key=lambda token: (-latest[token][1], lower[token], titles[token], token))
                    price, title = latest[selected][1], titles[selected]
                    row.update(entry_price=price, entry_bucket=title, winning_bucket=winner["bucket_title"])
                    upper_open = re.search(r"(?:\bor\s+(?:higher|above)|\+)\s*$", title, re.IGNORECASE) is not None
                    if upper_open:
                        row["status"] = "upper_open_bucket"
                    elif price > price_cap:
                        row["status"] = "price_above_cap"
                    elif price <= 0:
                        row["status"] = "nonpositive_price"
                    elif price < price_floor:
                        row["status"] = "price_below_floor"
                    else:
                        direction = lower[winner["yes_token"]] - lower[selected]
                        row.update(status="eligible", final_winner_is_higher=direction > 0,
                                   outcome="up" if direction > 0 else "down" if direction < 0 else "same")
        rows.append(row)
    return rows


def compare_with_naive_oracle(payload, city, day, price_cap=.92, max_staleness_seconds=300,
                              price_floor=0.0):
    """Raise AssertionError on a mismatch; return audited checkpoint count."""
    actual, audit = replay_day(payload, city, day, price_cap=price_cap,
                               max_staleness_seconds=max_staleness_seconds,
                               price_floor=price_floor)
    if audit.get("exclusion"):
        raise AssertionError(f"Unexpected day exclusion: {audit['exclusion']}")
    expected = naive_replay_oracle(payload, city, day, price_cap, max_staleness_seconds,
                                   price_floor)
    assert len(actual) == len(expected), (len(actual), len(expected))
    actual_by_time = {row["checkpoint_local"]: row for row in actual}
    assert len(actual_by_time) == len(actual), "Duplicate checkpoint rows"
    for want in expected:
        got = actual_by_time[want["checkpoint_local"]]
        for field, value in want.items():
            assert got.get(field) == value, (day, want["checkpoint_local"], field, value, got.get(field))
    return len(expected)


class UpwardRiskReplayTests(unittest.TestCase):
    def test_checkpoint_grid_includes_late_extension_and_endpoints(self):
        labels = list(checkpoint_labels())
        self.assertEqual(len(labels), 109)
        self.assertEqual((labels[0], labels[-1]), ("10:00", "19:00"))
        self.assertEqual(labels[84:87], ["17:00", "17:05", "17:10"])
        self.assertEqual(len(set(labels)), 109)

    def test_cap_is_inclusive_and_each_checkpoint_decides_without_waiting(self):
        p = fixture([("10:00", {"a": .9201, "b": .07}),
                     ("10:01", {"a": .91, "b": .08}),
                     ("10:05", {"a": .92, "b": .07})])
        rows, _ = replay_day(p, CITY, DAY)
        self.assertEqual(at(rows, "10:00")["status"], "price_above_cap")
        self.assertEqual(at(rows, "10:05")["status"], "eligible")
        self.assertEqual(at(rows, "10:05")["entry_price"], .92)
        self.assertEqual(len(rows), 109)

    def test_no_implicit_minimum_price_and_zero_price_excluded(self):
        p = fixture([("10:00", {"a": .12, "b": .08}), ("10:05", {"a": 0, "b": 0})])
        rows, _ = replay_day(p, CITY, DAY)
        self.assertEqual(at(rows, "10:00")["status"], "eligible")
        self.assertEqual(at(rows, "10:00")["entry_price"], .12)
        self.assertEqual(at(rows, "10:05")["status"], "nonpositive_price")

    def test_explicit_price_floor_and_cap_include_both_boundaries(self):
        p = fixture([("10:00", {"a": .7499, "b": .2}),
                     ("10:05", {"a": .75, "b": .2}),
                     ("10:10", {"a": .90, "b": .09}),
                     ("10:15", {"a": .9001, "b": .09})])
        rows, audit = replay_day(p, CITY, DAY, price_floor=.75, price_cap=.90)
        self.assertEqual([at(rows, t)["status"] for t in ("10:00", "10:05", "10:10", "10:15")],
                         ["price_below_floor", "eligible", "eligible", "price_above_cap"])
        below = at(rows, "10:00")
        self.assertEqual(below["entry_price"], .7499)
        self.assertEqual(below["oldest_price_age_seconds"], 0)
        self.assertIsNone(below["outcome"])
        self.assertIsNone(below["final_winner_is_higher"])
        self.assertIsNone(audit["exclusion"])
        self.assertEqual(compare_with_naive_oracle(p, CITY, DAY, .90, 300, .75), 109)

    def test_floor_does_not_wait_and_cap_does_not_select_second_favourite(self):
        p = fixture([("10:00", {"a": .74, "b": .2}),
                     ("10:01", {"a": .80, "b": .19}),
                     ("10:05", {"a": .80, "b": .19}),
                     ("10:10", {"a": .91, "b": .80})])
        rows, _ = replay_day(p, CITY, DAY, price_floor=.75, price_cap=.90)
        self.assertEqual(at(rows, "10:00")["status"], "price_below_floor")
        self.assertEqual(at(rows, "10:05")["status"], "eligible")
        self.assertEqual(at(rows, "10:10")["status"], "price_above_cap")
        self.assertEqual(at(rows, "10:10")["entry_bucket"], "20°C")

    def test_floor_validation_and_default_preserve_existing_behavior(self):
        p = fixture([("10:00", {"a": .69, "b": .30}),
                     ("10:05", {"a": 0, "b": 0})])
        self.assertEqual(replay_day(p, CITY, DAY), replay_day(p, CITY, DAY, price_floor=0))
        self.assertEqual(at(replay_day(p, CITY, DAY)[0], "10:00")["status"], "eligible")
        self.assertEqual(at(replay_day(p, CITY, DAY, price_floor=.75)[0], "10:05")["status"],
                         "nonpositive_price")
        for value in (-.01, .9001, float("nan"), float("inf"), True, "0.75", None):
            with self.subTest(value=value), self.assertRaises(ValueError):
                replay_day(p, CITY, DAY, price_cap=.90, price_floor=value)
        same = fixture([("10:00", {"a": .90, "b": .09})])
        self.assertEqual(at(replay_day(same, CITY, DAY, price_cap=.90, price_floor=.90)[0],
                            "10:00")["status"], "eligible")

    def test_upper_open_favourite_is_excluded_without_substituting_second_place(self):
        p = fixture([("10:00", {"a": .10, "b": .85})], titles=("20°C", "21°C or higher"))
        row = at(replay_day(p, CITY, DAY)[0], "10:00")
        self.assertEqual(row["status"], "upper_open_bucket")
        self.assertEqual(row["entry_bucket"], "21°C or higher")
        for title in ("21°C or higher", "21°C or above", "57 or higher", "−2°F or higher"):
            self.assertTrue(is_upper_open(title), title)
        for title in ("20°C", "20°C or below", "50–51°F", "-3°C or lower"):
            self.assertFalse(is_upper_open(title), title)

    def test_final_winner_can_be_upper_open_and_still_counts_up(self):
        p = fixture([("10:00", {"a": .85, "b": .1})], titles=("20°C", "21°C or higher"))
        row = at(replay_day(p, CITY, DAY)[0], "10:00")
        self.assertEqual(row["status"], "eligible")
        self.assertTrue(row["final_winner_is_higher"])
        self.assertEqual(row["outcome"], "up")

    def test_downward_and_same_settlement_are_not_upward(self):
        for winner, expected in (("a", "down"), ("b", "same")):
            p = fixture([("10:00", {"a": .1, "b": .85})], winner=winner)
            row = at(replay_day(p, CITY, DAY)[0], "10:00")
            self.assertEqual(row["outcome"], expected)
            self.assertFalse(row["final_winner_is_higher"])

    def test_future_quotes_are_not_backfilled(self):
        p = fixture([("10:00", {"a": .85}), ("10:00:01", {"b": .1})])
        rows, _ = replay_day(p, CITY, DAY)
        self.assertEqual(at(rows, "10:00")["status"], "missing_panel")
        self.assertEqual(at(rows, "10:05")["status"], "eligible")

    def test_empty_token_history_remains_missing_and_invalid_points_exclude(self):
        p = fixture([("10:00", {"a": .85})])
        rows, audit = replay_day(p, CITY, DAY)
        self.assertIsNone(audit.get("exclusion"))
        self.assertTrue(all(row["status"] == "missing_panel" for row in rows))
        for value in (float("nan"), -0.01, 1.01, True):
            with self.subTest(value=value):
                bad = fixture([("10:00", {"a": value, "b": .1})])
                rows, audit = replay_day(bad, CITY, DAY)
                self.assertTrue(audit.get("exclusion"))
                self.assertTrue(all(row["status"] == "excluded_day" for row in rows))

    def test_explicit_cap_and_age_parameters_are_applied(self):
        p = fixture([("09:59", {"a": .85, "b": .1})])
        rows, _ = replay_day(p, CITY, DAY, price_cap=.84)
        self.assertEqual(at(rows, "10:00")["status"], "price_above_cap")
        rows, _ = replay_day(p, CITY, DAY, max_staleness_seconds=59)
        self.assertEqual(at(rows, "10:00")["status"], "stale_panel")
        self.assertEqual(compare_with_naive_oracle(p, CITY, DAY, .84, 60), 109)

    def test_whole_panel_oldest_age_300_inclusive_and_301_excluded(self):
        p = fixture([("09:55", {"a": .85}), ("09:59:59", {"b": .1}),
                     ("10:04:59", {"a": .86})])
        rows, _ = replay_day(p, CITY, DAY)
        self.assertEqual(at(rows, "10:00")["status"], "eligible")
        self.assertEqual(at(rows, "10:00")["oldest_price_age_seconds"], 300)
        self.assertEqual(at(rows, "10:05")["status"], "stale_panel")
        self.assertEqual(at(rows, "10:05")["oldest_price_age_seconds"], 301)

    def test_actual_close_not_end_date_and_close_is_exclusive(self):
        p = fixture([("17:30", {"a": .85, "b": .1}), ("18:00", {"a": .85, "b": .1})], close="18:00")
        p["event"]["endDate"] = iso_utc(local_timestamp("16:00"))
        rows, _ = replay_day(p, CITY, DAY)
        self.assertEqual(at(rows, "17:30")["status"], "eligible")
        self.assertEqual(at(rows, "18:00")["status"], "closed")
        p["event"].pop("closedTime")
        rows, audit = replay_day(p, CITY, DAY)
        self.assertTrue(audit.get("exclusion"))
        self.assertTrue(all(row["status"] == "excluded_day" for row in rows))
        self.assertEqual(len(rows), 109)

    def test_opening_boundary_and_quotes_before_open_do_not_create_panel(self):
        p = fixture([("10:00", {"a": .85, "b": .1}), ("10:10", {"a": .85})], start="10:10")
        rows, _ = replay_day(p, CITY, DAY)
        self.assertEqual(at(rows, "10:05")["status"], "not_open")
        self.assertEqual(at(rows, "10:10")["status"], "missing_panel")

    def test_nonunique_winner_is_excluded_not_a_no_trade_day(self):
        p = fixture([("10:00", {"a": .85, "b": .1})])
        p["metadata"][0].update(is_winner="true", final_yes_price=1)
        rows, audit = replay_day(p, CITY, DAY)
        self.assertTrue(audit.get("exclusion"))
        self.assertEqual(len(rows), 109)
        self.assertTrue(all(row["status"] == "excluded_day" for row in rows))

    def test_city_timezone_including_dst_not_host_timezone(self):
        city = {**CITY, "id": 22, "timezone": "Europe/Madrid"}
        for day, utc_hour in (("2026-03-28", 9), ("2026-03-29", 8),
                              ("2026-10-24", 8), ("2026-10-25", 9)):
            with self.subTest(day=day):
                p = fixture([("10:00", {"a": .85, "b": .1})], day=day, city=city)
                self.assertEqual(datetime.fromtimestamp(p["histories"]["a"][0]["t"], timezone.utc).hour, utc_hour)
                rows, _ = replay_day(p, city, day)
                self.assertEqual(at(rows, "10:00")["status"], "eligible")
                self.assertEqual(at(rows, "10:00")["oldest_price_age_seconds"], 0)

    def test_independent_checkpoints_can_observe_same_day_but_once_each(self):
        p = fixture([(f"10:{minute:02d}", {"a": .85, "b": .1}) for minute in range(0, 31)])
        rows, _ = replay_day(p, CITY, DAY)
        self.assertEqual(len(rows), len({row["checkpoint_local"] for row in rows}))
        self.assertEqual([row["checkpoint_local"] for row in rows if row["status"] == "eligible"],
                         [f"10:{minute:02d}" for minute in range(0, 36, 5)])

    def test_negative_fahrenheit_ranges_and_same_event_unit_inheritance(self):
        for titles in (("−3–−2°F", "−1–0°F"), ("50–51°F", "52–53°F"), ("56°F", "57 or higher")):
            with self.subTest(titles=titles):
                p = fixture([("10:00", {"a": .85, "b": .1})], titles=titles)
                row = at(replay_day(p, CITY, DAY)[0], "10:00")
                self.assertEqual(row["status"], "eligible")
                self.assertTrue(row["final_winner_is_higher"])
        p = fixture([("10:00", {"a": .85, "b": .1})], titles=("20°C", "70°F"))
        rows, audit = replay_day(p, CITY, DAY)
        self.assertTrue(audit.get("exclusion"))
        self.assertTrue(all(row["status"] == "excluded_day" for row in rows))

    def test_identical_duplicate_is_harmless_but_conflicting_duplicate_excludes_day(self):
        p = fixture([("10:00", {"a": .85, "b": .1})])
        p["histories"]["a"].append(copy.deepcopy(p["histories"]["a"][0]))
        self.assertEqual(at(replay_day(p, CITY, DAY)[0], "10:00")["status"], "eligible")
        p["histories"]["a"][-1]["p"] = .86
        rows, audit = replay_day(p, CITY, DAY)
        self.assertTrue(audit.get("exclusion"))
        self.assertEqual(len(rows), 109)
        self.assertTrue(all(row["status"] == "excluded_day" for row in rows))

    def test_naive_oracle_checks_unsorted_asof_panels_outcomes_and_ties(self):
        p = fixture([("10:10", {"a": .1, "b": .88}), ("09:59", {"a": .85, "b": .1}),
                     ("10:05", {"a": .5, "b": .5}), ("10:20", {"a": .93, "b": .06}),
                     ("17:30", {"a": .9, "b": .09})])
        self.assertEqual(compare_with_naive_oracle(p, CITY, DAY), 109)


if __name__ == "__main__":
    unittest.main()
