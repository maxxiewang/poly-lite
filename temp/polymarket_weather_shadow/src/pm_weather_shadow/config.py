from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml
from pydantic import BaseModel, Field


class MarketFilters(BaseModel):
    event_slugs: list[str] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=lambda: ["highest temperature", "temperature"])
    include_closed: bool = False
    max_events: int = 80
    scan_pages: int = 5


class WatchConfig(BaseModel):
    cities: list[str] = Field(default_factory=list)
    minute_windows: list[tuple[int, int]] = Field(default_factory=lambda: [(54, 59), (0, 2), (28, 32)])
    history_seconds: int = 90
    confirm_seconds: int = 2


class SignalConfig(BaseModel):
    max_notional_usd: float = 1.0
    max_chase_price: float = 0.85
    min_current_price: float = 0.70
    min_new_yes_rise: float = 0.25
    min_old_yes_fall: float = 0.20
    min_old_no_rise: float = 0.20
    max_prior_new_yes: float = 0.65
    prior_lookback_seconds: int = 60
    move_lookback_seconds: int = 25
    min_score_to_log: int = 70
    min_score_to_trade_later: int = 85


class PaperConfig(BaseModel):
    followup_seconds: list[int] = Field(default_factory=lambda: [30, 120])


class AppConfig(BaseModel):
    gamma_base_url: str = "https://gamma-api.polymarket.com"
    clob_ws_url: str = "wss://ws-subscriptions-clob.polymarket.com/ws/market"
    data_dir: str = "data"
    market_filters: MarketFilters = Field(default_factory=MarketFilters)
    watch: WatchConfig = Field(default_factory=WatchConfig)
    signal: SignalConfig = Field(default_factory=SignalConfig)
    paper: PaperConfig = Field(default_factory=PaperConfig)

    @property
    def data_path(self) -> Path:
        return Path(self.data_dir)


def load_config(path: str | Path) -> AppConfig:
    with Path(path).open("r", encoding="utf-8") as fh:
        raw: dict[str, Any] = yaml.safe_load(fh) or {}
    return AppConfig.model_validate(raw)
