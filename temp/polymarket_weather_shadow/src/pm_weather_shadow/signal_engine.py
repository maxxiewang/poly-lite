from __future__ import annotations

from datetime import datetime
from time import time

from .config import AppConfig
from .models import SwitchSignal, TokenState, WeatherGroup


class SignalEngine:
    def __init__(self, config: AppConfig) -> None:
        self.config = config
        self._seen: set[tuple[str, str, str]] = set()

    def in_window(self, dt: datetime | None = None) -> bool:
        dt = dt or datetime.now()
        minute = dt.minute
        return any(start <= minute <= end for start, end in self.config.watch.minute_windows)

    def evaluate(self, group: WeatherGroup, states: dict[str, TokenState]) -> list[SwitchSignal]:
        if not self.in_window():
            return []

        signals: list[SwitchSignal] = []
        lines = group.sorted_lines
        for old_line, new_line in zip(lines, lines[1:]):
            old_yes = states.get(old_line.yes_token_id)
            old_no = states.get(old_line.no_token_id)
            new_yes = states.get(new_line.yes_token_id)
            if not old_yes or not old_no or not new_yes:
                continue
            signal = self._evaluate_pair(group, old_line.label, new_line.label, old_yes, old_no, new_yes)
            if signal:
                key = (group.event_id, old_line.label, new_line.label)
                if key not in self._seen:
                    self._seen.add(key)
                    signals.append(signal)
        return signals

    def _evaluate_pair(
        self,
        group: WeatherGroup,
        old_label: str,
        new_label: str,
        old_yes_state: TokenState,
        old_no_state: TokenState,
        new_yes_state: TokenState,
    ) -> SwitchSignal | None:
        cfg = self.config.signal
        old_yes = old_yes_state.signal_price()
        old_no = old_no_state.signal_price()
        new_yes = new_yes_state.signal_price()
        fill_price = new_yes_state.fill_price()
        if old_yes is None or old_no is None or new_yes is None:
            return None

        old_yes_then = old_yes_state.price_at_or_before(cfg.move_lookback_seconds)
        old_no_then = old_no_state.price_at_or_before(cfg.move_lookback_seconds)
        new_yes_then = new_yes_state.price_at_or_before(cfg.move_lookback_seconds)
        prior_new_max = new_yes_state.max_since(cfg.prior_lookback_seconds)
        if old_yes_then is None or old_no_then is None or new_yes_then is None:
            return None

        score = 0
        reasons: list[str] = []

        if new_yes >= cfg.min_current_price:
            score += 15
            reasons.append(f"new_yes_current={new_yes:.2f}")
        if old_no >= cfg.min_current_price:
            score += 15
            reasons.append(f"old_no_current={old_no:.2f}")
        if new_yes > old_yes:
            score += 15
            reasons.append("new_yes_crossed_above_old_yes")
        if new_yes - new_yes_then >= cfg.min_new_yes_rise:
            score += 15
            reasons.append(f"new_yes_rise={new_yes - new_yes_then:.2f}")
        if old_yes_then - old_yes >= cfg.min_old_yes_fall:
            score += 15
            reasons.append(f"old_yes_fall={old_yes_then - old_yes:.2f}")
        if old_no - old_no_then >= cfg.min_old_no_rise:
            score += 15
            reasons.append(f"old_no_rise={old_no - old_no_then:.2f}")
        if prior_new_max is not None and prior_new_max <= cfg.max_prior_new_yes:
            score += 10
            reasons.append(f"new_yes_not_prepriced_max={prior_new_max:.2f}")
        if fill_price is not None and fill_price <= cfg.max_chase_price:
            score += 10
            reasons.append(f"fill_price_under_cap={fill_price:.2f}")

        if fill_price is not None and fill_price > cfg.max_chase_price:
            score -= 30
            reasons.append(f"fill_price_too_high={fill_price:.2f}")
        if prior_new_max is not None and prior_new_max > cfg.max_prior_new_yes:
            score -= 20
            reasons.append(f"new_yes_may_be_prepriced={prior_new_max:.2f}")

        if score < cfg.min_score_to_log:
            return None

        return SwitchSignal(
            ts=time(),
            group_title=group.title,
            city=group.city,
            old_line=old_label,
            new_line=new_label,
            old_yes=old_yes,
            old_no=old_no,
            new_yes=new_yes,
            simulated_fill_price=fill_price,
            score=score,
            reasons=reasons,
            max_notional_usd=cfg.max_notional_usd,
        )

