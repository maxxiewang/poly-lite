from __future__ import annotations

import asyncio
import json
from collections.abc import Iterable

import websockets

from .config import AppConfig
from .models import TokenState, WeatherGroup
from .paper import PaperLogger
from .signal_engine import SignalEngine


def _float_or_none(value: object) -> float | None:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


class MarketWatcher:
    def __init__(self, config: AppConfig, groups: list[WeatherGroup]) -> None:
        self.config = config
        self.groups = groups
        self.states: dict[str, TokenState] = {}
        self.engine = SignalEngine(config)
        self.paper = PaperLogger(config.data_path)
        self.token_to_label: dict[str, str] = {}
        for group in groups:
            for line in group.lines:
                self.token_to_label[line.yes_token_id] = f"{group.title} / {line.label} YES"
                self.token_to_label[line.no_token_id] = f"{group.title} / {line.label} NO"

    def asset_ids(self) -> list[str]:
        ids: list[str] = []
        for group in self.groups:
            for line in group.lines:
                ids.extend([line.yes_token_id, line.no_token_id])
        return sorted(set(ids))

    async def run(self) -> None:
        asset_ids = self.asset_ids()
        if not asset_ids:
            raise RuntimeError("No asset ids to watch.")

        async with websockets.connect(self.config.clob_ws_url, ping_interval=10, ping_timeout=10) as ws:
            await ws.send(json.dumps({"type": "market", "assets_ids": asset_ids}))
            async for raw in ws:
                for message in self._normalize_messages(raw):
                    self._handle_message(message)
                await self._evaluate()

    def _normalize_messages(self, raw: str) -> Iterable[dict]:
        payload = json.loads(raw)
        if isinstance(payload, list):
            return [item for item in payload if isinstance(item, dict)]
        if isinstance(payload, dict):
            return [payload]
        return []

    def _state(self, token_id: str) -> TokenState:
        if token_id not in self.states:
            self.states[token_id] = TokenState(token_id=token_id, label=self.token_to_label.get(token_id, token_id))
        return self.states[token_id]

    def _handle_message(self, message: dict) -> None:
        event_type = message.get("event_type") or message.get("type")
        if event_type in {"book", "orderbook"} or "bids" in message or "asks" in message:
            self._handle_book(message)
        elif event_type in {"price_change", "price_changes"}:
            changes = message.get("price_changes") or message.get("changes") or [message]
            for change in changes:
                if isinstance(change, dict):
                    self._handle_price_change(change)
        elif event_type in {"last_trade_price", "trade"}:
            token_id = str(message.get("asset_id") or message.get("token_id") or "")
            state = self._state(token_id)
            state.last_price = _float_or_none(message.get("price"))
            state.record()

    def _handle_book(self, message: dict) -> None:
        token_id = str(message.get("asset_id") or message.get("token_id") or "")
        if not token_id:
            return
        state = self._state(token_id)
        bids = message.get("bids") or []
        asks = message.get("asks") or []
        if bids:
            state.best_bid = max(_float_or_none(level.get("price")) or 0.0 for level in bids)
        if asks:
            ask_prices = [_float_or_none(level.get("price")) for level in asks]
            ask_prices = [price for price in ask_prices if price is not None]
            state.best_ask = min(ask_prices) if ask_prices else state.best_ask
        state.record()

    def _handle_price_change(self, change: dict) -> None:
        token_id = str(change.get("asset_id") or change.get("token_id") or "")
        if not token_id:
            return
        state = self._state(token_id)
        side = str(change.get("side") or "").upper()
        price = _float_or_none(change.get("price"))
        best_bid = _float_or_none(change.get("best_bid"))
        best_ask = _float_or_none(change.get("best_ask"))
        if best_bid is not None:
            state.best_bid = best_bid
        if best_ask is not None:
            state.best_ask = best_ask
        if price is None:
            return
        if side == "BUY" and best_bid is None:
            state.best_bid = price
        elif side == "SELL" and best_ask is None:
            state.best_ask = price
        else:
            state.last_price = price
        state.record()

    async def _evaluate(self) -> None:
        for group in self.groups:
            for signal in self.engine.evaluate(group, self.states):
                self.paper.write_signal(signal)
                print(
                    f"SIGNAL score={signal.score} city={signal.city} "
                    f"{signal.old_line} -> {signal.new_line} fill={signal.simulated_fill_price}"
                )
        await asyncio.sleep(0)
