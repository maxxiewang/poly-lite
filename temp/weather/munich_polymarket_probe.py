import argparse
import json
import re
from dataclasses import dataclass
from typing import Dict, List, Optional

import requests


DEFAULT_EVENT_SLUG = "highest-temperature-in-munich-on-april-8-2026"
GAMMA_EVENT_URL = "https://gamma-api.polymarket.com/events?slug={slug}"
USER_AGENT = "poly-lite-polymarket-probe/0.1"


@dataclass
class MarketBracket:
    kind: str
    value_c: Optional[int]
    low_c: Optional[int]
    high_c: Optional[int]
    label: str


def f_to_c_bucket(value_f: int) -> int:
    return int(round((value_f - 32) * 5 / 9))


def parse_bracket(question: str) -> MarketBracket:
    below_match = re.search(r"be (\d+)°C or below", question)
    if below_match:
        value = int(below_match.group(1))
        return MarketBracket(kind="le", value_c=value, low_c=None, high_c=value, label=f"<= {value}C")

    above_match = re.search(r"be (\d+)°C or higher", question)
    if above_match:
        value = int(above_match.group(1))
        return MarketBracket(kind="ge", value_c=value, low_c=value, high_c=None, label=f">= {value}C")

    exact_match = re.search(r"be (\d+)°C", question)
    if exact_match:
        value = int(exact_match.group(1))
        return MarketBracket(kind="exact", value_c=value, low_c=value, high_c=value, label=f"{value}C")

    below_match_f = re.search(r"be (\d+)(?:°|掳)F or below", question)
    if below_match_f:
        value_f = int(below_match_f.group(1))
        value_c = f_to_c_bucket(value_f)
        return MarketBracket(kind="le", value_c=value_c, low_c=None, high_c=value_c, label=f"<= {value_f}F")

    above_match_f = re.search(r"be (\d+)(?:°|掳)F or higher", question)
    if above_match_f:
        value_f = int(above_match_f.group(1))
        value_c = f_to_c_bucket(value_f)
        return MarketBracket(kind="ge", value_c=value_c, low_c=value_c, high_c=None, label=f">= {value_f}F")

    exact_match_f = re.search(r"be (\d+)(?:°|掳)F", question)
    if exact_match_f:
        value_f = int(exact_match_f.group(1))
        value_c = f_to_c_bucket(value_f)
        return MarketBracket(kind="exact", value_c=value_c, low_c=value_c, high_c=value_c, label=f"{value_f}F")

    range_match_f = re.search(r"be between (\d+)-(\d+)(?:°|掳)F", question)
    if range_match_f:
        low_f = int(range_match_f.group(1))
        high_f = int(range_match_f.group(2))
        low_c = f_to_c_bucket(low_f)
        high_c = f_to_c_bucket(high_f)
        value_c = int(round((low_c + high_c) / 2))
        return MarketBracket(kind="exact", value_c=value_c, low_c=low_c, high_c=high_c, label=f"{low_f}-{high_f}F")

    raise ValueError(f"cannot parse bracket from question: {question}")


def decode_json_list(value) -> List[str]:
    if isinstance(value, list):
        return value
    if not value:
        return []
    return json.loads(value)


def fetch_event(slug: str) -> Dict[str, object]:
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    response = requests.get(GAMMA_EVENT_URL.format(slug=slug), headers=headers, timeout=30)
    response.raise_for_status()
    data = response.json()
    if not data:
        raise ValueError(f"no event returned for slug={slug}")
    return data[0]


def normalize_market(market: Dict[str, object]) -> Dict[str, object]:
    outcomes = decode_json_list(market.get("outcomes"))
    outcome_prices = decode_json_list(market.get("outcomePrices"))
    token_ids = decode_json_list(market.get("clobTokenIds"))
    yes_price = float(outcome_prices[0]) if outcome_prices else None
    no_price = float(outcome_prices[1]) if len(outcome_prices) > 1 else None
    bracket = parse_bracket(market["question"])
    return {
        "question": market["question"],
        "slug": market["slug"],
        "active": market.get("active"),
        "closed": market.get("closed"),
        "acceptingOrders": market.get("acceptingOrders"),
        "bestAsk": market.get("bestAsk"),
        "lastTradePrice": market.get("lastTradePrice"),
        "volume": float(market["volume"]) if market.get("volume") is not None else None,
        "outcomes": outcomes,
        "outcomePrices": outcome_prices,
        "yes_price": yes_price,
        "no_price": no_price,
        "yes_token_id": token_ids[0] if token_ids else None,
        "no_token_id": token_ids[1] if len(token_ids) > 1 else None,
        "bracket_kind": bracket.kind,
        "bracket_value_c": bracket.value_c,
        "bracket_low_c": bracket.low_c,
        "bracket_high_c": bracket.high_c,
        "bracket_label": bracket.label,
        "endDateIso": market.get("endDateIso"),
    }


def build_probe(slug: str) -> Dict[str, object]:
    event = fetch_event(slug)
    markets = [normalize_market(market) for market in event.get("markets", [])]
    markets.sort(
        key=lambda item: (
            10_000 if item["bracket_kind"] == "ge" else -10_000 if item["bracket_kind"] == "le" else item["bracket_value_c"]
        )
    )

    exact_markets = [market for market in markets if market["bracket_kind"] == "exact"]
    total_yes_mass = sum(market["yes_price"] for market in markets if market["yes_price"] is not None)
    top_exact = sorted(exact_markets, key=lambda item: item["yes_price"], reverse=True)[:3]

    return {
        "event": {
            "id": event["id"],
            "title": event["title"],
            "slug": event["slug"],
            "active": event.get("active"),
            "closed": event.get("closed"),
            "archived": event.get("archived"),
            "startDate": event.get("startDate"),
            "endDate": event.get("endDate"),
            "resolutionSource": event.get("resolutionSource"),
            "description": event.get("description"),
            "markets_count": len(markets),
        },
        "market_shape": {
            "type": "partitioned_binary_event",
            "exact_market_count": len(exact_markets),
            "has_lower_bound_bucket": any(market["bracket_kind"] == "le" for market in markets),
            "has_upper_bound_bucket": any(market["bracket_kind"] == "ge" for market in markets),
            "sum_yes_prices": round(total_yes_mass, 6),
            "note": "This weather event is represented as multiple binary markets, one exact integer Celsius bucket plus lower/upper bound buckets.",
        },
        "top_exact_markets": [
            {
                "label": market["bracket_label"],
                "yes_price": market["yes_price"],
                "bestAsk": market["bestAsk"],
                "lastTradePrice": market["lastTradePrice"],
                "volume": market["volume"],
            }
            for market in top_exact
        ],
        "markets": markets,
    }


def print_human_report(probe: Dict[str, object]) -> None:
    event = probe["event"]
    shape = probe["market_shape"]
    print("=" * 76)
    print(event["title"])
    print(f"slug: {event['slug']}")
    print(f"active={event['active']} closed={event['closed']} archived={event['archived']}")
    print(f"market shape: {shape['type']} | markets={event['markets_count']} | sum_yes_prices={shape['sum_yes_prices']}")
    print("=" * 76)
    for market in probe["markets"]:
        print(
            f"{market['bracket_label']:>6} | yes={market['yes_price']:.4f} | ask={market['bestAsk']} | "
            f"last={market['lastTradePrice']} | vol={market['volume']:.1f} | slug={market['slug']}"
        )


def main():
    parser = argparse.ArgumentParser(description="Probe Polymarket Munich temperature event structure.")
    parser.add_argument("--slug", default=DEFAULT_EVENT_SLUG)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    probe = build_probe(args.slug)
    if args.json:
        print(json.dumps(probe, ensure_ascii=False))
        return
    print_human_report(probe)


if __name__ == "__main__":
    main()
