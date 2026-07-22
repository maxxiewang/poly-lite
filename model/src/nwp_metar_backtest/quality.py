"""Explicit sample rejection reasons used in audit reports."""

from enum import Enum


class RejectionReason(str, Enum):
    INSUFFICIENT_METAR_HISTORY = "insufficient_metar_history"
    METAR_AFTER_DECISION = "metar_after_decision"
    NWP_NOT_AVAILABLE_AT_DECISION = "nwp_not_available_at_decision"
    NWP_WRONG_STATION = "nwp_wrong_station"
    NWP_MISSING_FUTURE_PATH = "nwp_missing_future_path"

