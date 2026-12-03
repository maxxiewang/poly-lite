#!/usr/bin/env python3
"""Find and verify each configured weather city's first Polymarket event."""

from __future__ import annotations

import argparse
import json
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


GAMMA_EVENTS_API = "https://gamma-api.polymarket.com/events"
GAMMA_EVENTS_KEYSET_API = "https://gamma-api.polymarket.com/events/keyset"
USER_AGENT = "poly-lite-weather-city-slug-probe/3.0"
CITY_PATTERN = re.compile(r"\{\s*id:\s*(\d+),\s*(?:nameCn:\s*'[^']*',\s*)?nameEn:\s*'([^']+)'")
MONTHS = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
]
MONTH_VARIANTS = {
    1: ("january", "jan"),
    2: ("february", "feb"),
    3: ("march", "mar"),
    4: ("april", "apr"),
    5: ("may",),
    6: ("june", "jun"),
    7: ("july", "jul"),
    8: ("august", "aug"),
    9: ("september", "sep", "sept"),
    10: ("october", "oct"),
    11: ("november", "nov"),
    12: ("december", "dec"),
}
MONTH_NUMBER = {
    month_name: month
    for month, names in MONTH_VARIANTS.items()
    for month_name in names
}
MONTH_PATTERN = "|".join(sorted(MONTH_NUMBER, key=len, reverse=True))
SLUG_DATE_PATTERN = re.compile(
    rf"-on-({MONTH_PATTERN})-(\d{{1,2}})(?:-(\d{{2}}|\d{{4}}))?$"
)
TITLE_CITY_PATTERN = re.compile(r"^Highest temperature in (.+?) on ", re.IGNORECASE)

# Historical labels/slugs that refer to a current enum city.
CITY_ALIASES = {
    "NYC": ("NYC", "New York City"),
    "Seoul": ("Seoul", "Seoul (Incheon)"),
}


def get_json(url: str, attempts: int = 6) -> Any:
    request = Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(1, attempts + 1):
        try:
            with urlopen(request, timeout=60) as response:
                return json.load(response)
        except HTTPError as exc:
            if exc.code < 500 and exc.code != 429:
                raise
            error: Exception = exc
        except (URLError, TimeoutError, json.JSONDecodeError) as exc:
            error = exc
        if attempt == attempts:
            raise RuntimeError(f"Request failed after {attempts} attempts: {url}: {error}") from error
        time.sleep(min(16, 2 ** (attempt - 1)))
    raise AssertionError("unreachable")


def load_city_enums(path: Path) -> list[tuple[int, str]]:
    text = path.read_text(encoding="utf-8")
    rows = [(int(city_id), name) for city_id, name in CITY_PATTERN.findall(text)]
    if not rows:
        raise ValueError(f"No city definitions found in {path}")
    if len({city_id for city_id, _ in rows}) != len(rows):
        raise ValueError(f"Duplicate city IDs found in {path}")
    if len({name.casefold() for _, name in rows}) != len(rows):
        raise ValueError(f"Duplicate city names found in {path}")
    return rows


def slugify_city(name: str) -> str:
    # This intentionally matches buildCityEventSlug() in market-rankings/route.ts.
    return re.sub(r"\s+", "-", name.lower())


def modern_event_slug(city: str, market_date: date) -> str:
    date_slug = f"{MONTHS[market_date.month - 1]}-{market_date.day}-{market_date.year}"
    return f"highest-temperature-in-{slugify_city(city)}-on-{date_slug}"


def city_labels(city: str) -> tuple[str, ...]:
    return CITY_ALIASES.get(city, (city,))


def legacy_event_slugs(city: str, month: int, day: int) -> list[tuple[str, str]]:
    slugs: list[tuple[str, str]] = []
    for label in city_labels(city):
        for month_name in MONTH_VARIANTS[month]:
            slug = f"highest-temperature-in-{slugify_city(label)}-on-{month_name}-{day}"
            source = "legacy-full-month" if month_name == MONTHS[month - 1] else "legacy-short-month"
            slugs.append((slug, source))
    return slugs


def iter_dates(start_date: date, end_date: date):
    cursor = start_date
    while cursor <= end_date:
        yield cursor
        cursor += timedelta(days=1)


def probe_slugs(slugs: list[str]) -> dict[str, dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    # Keep URLs small and stay below the endpoint's list limit.
    for start in range(0, len(slugs), 50):
        batch = slugs[start : start + 50]
        params: list[tuple[str, str | int]] = [("slug", slug) for slug in batch]
        params.append(("limit", 100))
        payload = get_json(f"{GAMMA_EVENTS_API}?{urlencode(params)}")
        if not isinstance(payload, list):
            raise ValueError(f"Events endpoint returned {type(payload).__name__}, expected list")
        requested = set(batch)
        found.update(
            {
                str(event.get("slug")): event
                for event in payload
                if isinstance(event, dict) and str(event.get("slug")) in requested
            }
        )
    return found


def event_target_date(event: dict[str, Any]) -> date | None:
    value = event.get("endDate")
    if not value:
        return None
    return datetime.fromisoformat(str(value).replace("Z", "+00:00")).date()


def infer_legacy_date(month: int, day: int, event: dict[str, Any]) -> date | None:
    end_date = event_target_date(event)
    if end_date is None:
        return None
    possible: list[date] = []
    for year in (end_date.year - 1, end_date.year, end_date.year + 1):
        try:
            possible.append(date(year, month, day))
        except ValueError:
            pass
    return min(possible, key=lambda candidate: abs((candidate - end_date).days), default=None)


def market_date_from_slug(event: dict[str, Any]) -> date | None:
    slug = str(event.get("slug") or "").lower()
    match = SLUG_DATE_PATTERN.search(slug)
    if not match:
        return None
    month = MONTH_NUMBER[match.group(1)]
    day = int(match.group(2))
    raw_year = match.group(3)
    if raw_year:
        year = int(raw_year)
        if year < 100:
            year += 2000
        try:
            explicit = date(year, month, day)
        except ValueError:
            return None
        end_date = event_target_date(event)
        # A handful of 2025 legacy slugs contain an erroneous "-2024" suffix.
        if end_date is None or abs((explicit - end_date).days) <= 183:
            return explicit
    return infer_legacy_date(month, day, event)


def event_city_label(event: dict[str, Any]) -> str | None:
    match = TITLE_CITY_PATTERN.match(str(event.get("title") or ""))
    return match.group(1) if match else None


def probe_modern_date(
    city_enums: list[tuple[int, str]], market_date: date
) -> dict[str, tuple[date, dict[str, Any], str]]:
    slug_to_city = {modern_event_slug(city, market_date): city for _, city in city_enums}
    events = probe_slugs(list(slug_to_city))
    return {
        slug_to_city[slug]: (market_date, event, "modern-with-year")
        for slug, event in events.items()
    }


def probe_legacy_day(
    city_enums: list[tuple[int, str]], month: int, day: int
) -> dict[str, tuple[date, dict[str, Any], str]]:
    slug_details: dict[str, tuple[str, str]] = {}
    for _, city in city_enums:
        for slug, source in legacy_event_slugs(city, month, day):
            slug_details[slug] = (city, source)
    slug_to_city = {slug: details[0] for slug, details in slug_details.items()}
    events = probe_slugs(list(slug_to_city))
    matches: dict[str, tuple[date, dict[str, Any], str]] = {}
    for slug, event in events.items():
        target_date = infer_legacy_date(month, day, event)
        if target_date is None:
            continue
        city, source = slug_details[slug]
        matches[city] = (target_date, event, source)
    return matches


def search_city_history(
    city: str, start_date: date, end_date: date
) -> tuple[date, dict[str, Any], str] | None:
    allowed_labels = {label.casefold() for label in city_labels(city)}
    candidates: list[tuple[date, dict[str, Any], str]] = []
    for label in city_labels(city):
        params = {
            "title_search": f"Highest temperature in {label}",
            "limit": 100,
            "order": "endDate",
            "ascending": "true",
            "end_date_min": f"{start_date.isoformat()}T00:00:00Z",
            "end_date_max": f"{(end_date + timedelta(days=2)).isoformat()}T00:00:00Z",
        }
        payload = get_json(f"{GAMMA_EVENTS_KEYSET_API}?{urlencode(params)}")
        if not isinstance(payload, dict) or not isinstance(payload.get("events"), list):
            raise ValueError("Keyset events endpoint returned an unexpected response")
        for event in payload["events"]:
            if not isinstance(event, dict):
                continue
            found_label = event_city_label(event)
            if found_label is None or found_label.casefold() not in allowed_labels:
                continue
            target_date = market_date_from_slug(event)
            if target_date is None or not start_date <= target_date <= end_date:
                continue
            candidates.append((target_date, event, "history-search-variant"))
    return min(candidates, key=lambda candidate: candidate[0], default=None)


def audit_city_histories(
    city_enums: list[tuple[int, str]], start_date: date, end_date: date, workers: int
) -> dict[str, tuple[date, dict[str, Any], str]]:
    found: dict[str, tuple[date, dict[str, Any], str]] = {}
    with ThreadPoolExecutor(max_workers=workers) as executor:
        futures = {
            executor.submit(search_city_history, city, start_date, end_date): city
            for _, city in city_enums
        }
        for future in as_completed(futures):
            city = futures[future]
            candidate = future.result()
            if candidate is not None:
                found[city] = candidate
    return found


def verify_final_matches(
    city_enums: list[tuple[int, str]],
    matches: dict[str, tuple[date, dict[str, Any], str]],
    workers: int,
) -> int:
    def verify(city: str) -> None:
        expected_date, event, _ = matches[city]
        slug = str(event.get("slug") or "")
        payload = probe_slugs([slug])
        verified = payload.get(slug)
        if verified is None:
            raise ValueError(f"{city}: final slug did not resolve: {slug}")
        label = event_city_label(verified)
        allowed = {value.casefold() for value in city_labels(city)}
        if label is None or label.casefold() not in allowed:
            raise ValueError(f"{city}: title mismatch for {slug}: {verified.get('title')}")
        verified_date = market_date_from_slug(verified)
        if verified_date != expected_date:
            raise ValueError(
                f"{city}: date mismatch for {slug}: expected {expected_date}, got {verified_date}"
            )

    with ThreadPoolExecutor(max_workers=workers) as executor:
        futures = [executor.submit(verify, city) for _, city in city_enums if city in matches]
        for future in as_completed(futures):
            future.result()
    return len(futures)


def find_first_events(
    city_enums: list[tuple[int, str]], start_date: date, end_date: date, workers: int
) -> tuple[dict[str, tuple[date, dict[str, Any], str]], int]:
    dates = list(iter_dates(start_date, end_date))
    # A leap-year calendar covers every possible legacy month/day slug once.
    legacy_days = list(iter_dates(date(2024, 1, 1), date(2024, 12, 31)))
    matches: dict[str, tuple[date, dict[str, Any], str]] = {}
    lock = threading.Lock()
    completed = 0
    total_tasks = len(dates) + len(legacy_days)
    with ThreadPoolExecutor(max_workers=workers) as executor:
        futures = {
            executor.submit(probe_modern_date, city_enums, day): ("modern", day)
            for day in dates
        }
        futures.update(
            {
                executor.submit(probe_legacy_day, city_enums, day.month, day.day): ("legacy", day)
                for day in legacy_days
            }
        )
        for future in as_completed(futures):
            day_matches = future.result()
            with lock:
                completed += 1
                for city, candidate in day_matches.items():
                    day, _, _ = candidate
                    current = matches.get(city)
                    if current is None or day < current[0]:
                        matches[city] = candidate
                if completed % 25 == 0 or completed == total_tasks:
                    print(
                        f"probed {completed}/{total_tasks} date patterns; "
                        f"{len(matches)}/{len(city_enums)} cities matched",
                        file=sys.stderr,
                    )
    modern_count = len(dates) * len(city_enums)
    legacy_count = sum(
        sum(len(legacy_event_slugs(city, day.month, day.day)) for _, city in city_enums)
        for day in legacy_days
    )
    candidate_count = modern_count + legacy_count
    return matches, candidate_count


def render_document(
    city_enums: list[tuple[int, str]],
    matches: dict[str, tuple[date, dict[str, Any], str]],
    *,
    start_date: date,
    end_date: date,
    candidate_slug_count: int,
    search_confirmed_count: int,
    verified_count: int,
    city_source: Path,
) -> str:
    generated_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    lines = [
        "# Polymarket highest-temperature city start dates",
        "",
        f"Generated at `{generated_at}`.",
        "",
        f"City enum source: `{city_source.as_posix()}`.",
        "",
        "The date below means the date named in the event slug/title, not the API `startDate`.",
        "",
        "Verification method:",
        "",
        "1. Construct and query modern and legacy slug forms for every city/date.",
        "2. Search each city's history independently to catch old aliases such as `jan`, `feb`, and `new-york-city`.",
        "3. Query every selected first-event slug again and verify its title and date.",
        "",
        "```text",
        "highest-temperature-in-{city}-on-{month}-{day}-{year}  # modern",
        "highest-temperature-in-{city}-on-{month}-{day}        # legacy full month",
        "highest-temperature-in-{city}-on-{mon}-{day}          # legacy short month",
        "```",
        "",
        f"- Checked range: **{start_date.isoformat()} through {end_date.isoformat()}**",
        f"- City enum count: **{len(city_enums)}**",
        f"- Candidate slugs checked: **{candidate_slug_count}**",
        f"- Cities with a matching slug: **{len(matches)}**",
        f"- Earliest dates independently confirmed by `title_search`: **{search_confirmed_count}/{len(matches)}**",
        f"- Final slugs individually reverified: **{verified_count}/{len(matches)}**",
        "",
        "| ID | City enum | First market date | First market opened (UTC) | First event slug |",
        "|---:|---|---:|---|---|",
    ]
    for city_id, city in city_enums:
        match = matches.get(city)
        if match is None:
            lines.append(f"| {city_id} | {city} | — | — | no exact slug found |")
            continue
        first_date, event, _ = match
        slug = str(event.get("slug") or modern_event_slug(city, first_date))
        opened = str(event.get("startDate") or "—").replace("+00:00", "Z")
        lines.append(
            f"| {city_id} | {city} | {first_date.isoformat()} | {opened} | "
            f"[{slug}](https://polymarket.com/event/{slug}) |"
        )
    count_2025 = sum(1 for first_date, _, _ in matches.values() if first_date.year == 2025)
    count_2026 = sum(1 for first_date, _, _ in matches.values() if first_date.year == 2026)
    lines.extend(
        [
            "",
            "## Year summary",
            "",
            f"- Started in 2025: **{count_2025}** current-enum cities",
            f"- Started in 2026: **{count_2026}** current-enum cities",
            "",
            "This table is restricted to the current project enum. Historical weather events also exist for labels not in that enum, including DC, Dubai, Phoenix, Jakarta, and Lagos.",
            "",
            "## Rebuild",
            "",
            "```powershell",
            "python scripts/generate_polymarket_weather_city_starts.py",
            "```",
            "",
            "Regenerate after changing the city enum or when Polymarket backfills historical slugs.",
            "",
        ]
    )
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="Probe exact Polymarket highest-temperature slugs by city and date.")
    parser.add_argument(
        "--cities-file",
        type=Path,
        default=Path("next/app/weather/cities.ts"),
        help="TypeScript city enum source",
    )
    parser.add_argument("--start-date", type=date.fromisoformat, default=date(2025, 1, 1))
    parser.add_argument("--end-date", type=date.fromisoformat, default=date.today())
    parser.add_argument("--workers", type=int, default=16)
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("docs/polymarket_weather_city_start_dates.md"),
    )
    args = parser.parse_args()
    if args.end_date < args.start_date:
        parser.error("end-date must not be earlier than start-date")
    if not 1 <= args.workers <= 32:
        parser.error("workers must be between 1 and 32")

    city_enums = load_city_enums(args.cities_file)
    matches, candidate_slug_count = find_first_events(
        city_enums, args.start_date, args.end_date, args.workers
    )
    history_matches = audit_city_histories(city_enums, args.start_date, args.end_date, args.workers)
    for city, candidate in history_matches.items():
        current = matches.get(city)
        if current is None or candidate[0] < current[0]:
            matches[city] = candidate
    search_confirmed_count = sum(
        1
        for _, city in city_enums
        if city in matches
        and city in history_matches
        and matches[city][0] == history_matches[city][0]
    )
    if search_confirmed_count != len(matches):
        disagreements = [
            city
            for _, city in city_enums
            if city not in history_matches or matches[city][0] != history_matches[city][0]
        ]
        raise ValueError(f"title_search did not confirm the earliest date for: {', '.join(disagreements)}")
    verified_count = verify_final_matches(city_enums, matches, args.workers)
    document = render_document(
        city_enums,
        matches,
        start_date=args.start_date,
        end_date=args.end_date,
        candidate_slug_count=candidate_slug_count,
        search_confirmed_count=search_confirmed_count,
        verified_count=verified_count,
        city_source=args.cities_file,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_suffix(args.output.suffix + ".tmp")
    temporary.write_text(document, encoding="utf-8")
    temporary.replace(args.output)
    print(f"Wrote {len(matches)}/{len(city_enums)} cities to {args.output.resolve()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

