from __future__ import annotations

import json
import re
from typing import Any

import httpx

from .config import AppConfig
from .models import TemperatureLine, WeatherGroup


TEMP_RE = re.compile(r"(?P<temp>-?\d+)\s*(?:°|degrees?|deg|c|celsius)", re.IGNORECASE)
CITY_DATE_RE = re.compile(r"temperature in (?P<city>.+?) on (?P<date>[^?]+)", re.IGNORECASE)


def _maybe_json(value: Any) -> Any:
    if isinstance(value, str):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return value
    return value


def _extract_temp(*parts: str | None) -> int | None:
    for part in parts:
        if not part:
            continue
        match = TEMP_RE.search(part)
        if match:
            return int(match.group("temp"))
    return None


def _extract_city_date(title: str) -> tuple[str | None, str | None]:
    match = CITY_DATE_RE.search(title)
    if not match:
        return None, None
    return match.group("city").strip(), match.group("date").strip()


def _is_weather_event(event: dict[str, Any], keywords: list[str]) -> bool:
    text = " ".join(
        str(event.get(key) or "")
        for key in ("title", "slug", "description", "ticker")
    ).lower()
    return any(keyword.lower() in text for keyword in keywords)


def _line_from_market(market: dict[str, Any]) -> TemperatureLine | None:
    outcomes = _maybe_json(market.get("outcomes")) or []
    token_ids = _maybe_json(market.get("clobTokenIds")) or _maybe_json(market.get("clob_token_ids")) or []
    if len(outcomes) < 2 or len(token_ids) < 2:
        return None

    normalized = [str(outcome).strip().lower() for outcome in outcomes]
    try:
        yes_idx = normalized.index("yes")
        no_idx = normalized.index("no")
    except ValueError:
        return None

    question = str(market.get("question") or market.get("title") or "")
    label = str(market.get("groupItemTitle") or market.get("title") or question)
    temp = _extract_temp(label, question, str(market.get("slug") or ""))
    if temp is None:
        return None

    return TemperatureLine(
        label=label,
        temperature=temp,
        yes_token_id=str(token_ids[yes_idx]),
        no_token_id=str(token_ids[no_idx]),
        market_id=str(market.get("id") or ""),
        question=question,
    )


async def fetch_weather_groups(config: AppConfig) -> list[WeatherGroup]:
    async with httpx.AsyncClient(base_url=config.gamma_base_url, timeout=20) as client:
        events: list[dict[str, Any]] = []
        seen_ids: set[str] = set()

        for slug in config.market_filters.event_slugs:
            response = await client.get("/events", params={"slug": slug})
            response.raise_for_status()
            for event in response.json():
                event_id = str(event.get("id") or "")
                if event_id not in seen_ids:
                    seen_ids.add(event_id)
                    events.append(event)

        for page in range(config.market_filters.scan_pages):
            params: dict[str, Any] = {
                "limit": config.market_filters.max_events,
                "offset": page * config.market_filters.max_events,
                "order": "volume",
                "ascending": "false",
            }
            if not config.market_filters.include_closed:
                params["closed"] = "false"
            response = await client.get("/events", params=params)
            response.raise_for_status()
            for event in response.json():
                event_id = str(event.get("id") or "")
                if event_id not in seen_ids:
                    seen_ids.add(event_id)
                    events.append(event)

    groups: list[WeatherGroup] = []
    for event in events:
        if not _is_weather_event(event, config.market_filters.keywords):
            continue
        title = str(event.get("title") or event.get("question") or event.get("slug") or "")
        lines = [_line_from_market(market) for market in event.get("markets") or []]
        parsed_lines = [line for line in lines if line is not None]
        if len(parsed_lines) < 2:
            continue
        city, date_label = _extract_city_date(title)
        if config.watch.cities and city and city.lower() not in {c.lower() for c in config.watch.cities}:
            continue
        groups.append(
            WeatherGroup(
                event_id=str(event.get("id") or ""),
                title=title,
                city=city,
                date_label=date_label,
                lines=parsed_lines,
            )
        )
    return groups
