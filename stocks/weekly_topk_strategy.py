"""Weekly variant of Qlib's Top-K dropout signal strategy."""

from __future__ import annotations

import pandas as pd

from qlib.backtest.decision import TradeDecisionWO
from qlib.contrib.strategy.signal_strategy import TopkDropoutStrategy


class WeeklyTopkDropoutStrategy(TopkDropoutStrategy):
    """Rebalance only on the first signal-bearing trading day of each ISO week."""

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self._last_rebalance_week = None

    def generate_trade_decision(self, execute_result=None):
        trade_step = self.trade_calendar.get_trade_step()
        trade_start, _ = self.trade_calendar.get_step_time(trade_step)
        iso = pd.Timestamp(trade_start).isocalendar()
        week_key = (int(iso.year), int(iso.week))
        if self._last_rebalance_week == week_key:
            return TradeDecisionWO([], self)

        pred_start, pred_end = self.trade_calendar.get_step_time(trade_step, shift=1)
        score = self.signal.get_signal(start_time=pred_start, end_time=pred_end)
        if score is None or len(score) == 0:
            return TradeDecisionWO([], self)

        self._last_rebalance_week = week_key
        return super().generate_trade_decision(execute_result)
