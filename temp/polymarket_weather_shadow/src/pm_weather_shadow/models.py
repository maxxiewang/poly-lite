from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from time import time
from typing import Deque


@dataclass(frozen=True)
class TemperatureLine:
    label: str
    temperature: int
    yes_token_id: str
    no_token_id: str
    market_id: str
    question: str


@dataclass
class WeatherGroup:
    event_id: str
    title: str
    city: str | None
    date_label: str | None
    lines: list[TemperatureLine]

    @property
    def sorted_lines(self) -> list[TemperatureLine]:
        return sorted(self.lines, key=lambda line: line.temperature)


@dataclass
class TokenState:
    token_id: str
    label: str
    best_bid: float | None = None
    best_ask: float | None = None
    last_price: float | None = None
    samples: Deque[tuple[float, float]] = field(default_factory=lambda: deque(maxlen=720))

    def signal_price(self) -> float | None:
        return self.best_bid if self.best_bid is not None else self.last_price

    def fill_price(self) -> float | None:
        return self.best_ask if self.best_ask is not None else self.last_price

    def record(self, ts: float | None = None) -> None:
        price = self.signal_price()
        if price is not None:
            self.samples.append((ts or time(), price))

    def price_at_or_before(self, seconds_ago: int) -> float | None:
        cutoff = time() - seconds_ago
        candidate: float | None = None
        for ts, price in self.samples:
            if ts <= cutoff:
                candidate = price
            else:
                break
        return candidate

    def max_since(self, seconds_ago: int) -> float | None:
        cutoff = time() - seconds_ago
        prices = [price for ts, price in self.samples if ts >= cutoff]
        return max(prices) if prices else None


@dataclass(frozen=True)
class SwitchSignal:
    ts: float
    group_title: str
    city: str | None
    old_line: str
    new_line: str
    old_yes: float
    old_no: float
    new_yes: float
    simulated_fill_price: float | None
    score: int
    reasons: list[str]
    max_notional_usd: float

