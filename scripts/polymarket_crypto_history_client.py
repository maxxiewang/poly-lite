"""Small reusable public-API client for crypto history download scripts."""

from __future__ import annotations

from http.client import IncompleteRead, RemoteDisconnected
import json
import re
import socket
import sys
import threading
import time
from datetime import datetime
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


CLOB_BATCH_HISTORY_API = "https://clob.polymarket.com/batch-prices-history"
USER_AGENT = "poly-lite-crypto-history/1.0"


class ApiClient:
    """Rate-limited JSON client with retry handling for public Polymarket APIs."""

    def __init__(
        self,
        *,
        request_delay: float = 0.25,
        attempts: int = 7,
        opener: Callable[..., Any] = urlopen,
        sleeper: Callable[[float], None] = time.sleep,
    ) -> None:
        self.request_delay = request_delay
        self.attempts = attempts
        self.opener = opener
        self.sleeper = sleeper
        self.last_request_at = 0.0
        self.lock = threading.Lock()
        self.requests = 0
        self.retries = 0

    def _pace(self) -> None:
        with self.lock:
            remaining = self.request_delay - (time.monotonic() - self.last_request_at)
            if remaining > 0:
                self.sleeper(remaining)
            self.last_request_at = time.monotonic()

    def json(self, url: str, *, body: dict[str, Any] | None = None) -> Any:
        encoded = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"User-Agent": USER_AGENT}
        if encoded is not None:
            headers["Content-Type"] = "application/json"
        request = Request(url, data=encoded, headers=headers, method="POST" if encoded is not None else "GET")
        for attempt in range(self.attempts):
            self._pace()
            self.requests += 1
            try:
                with self.opener(request, timeout=60) as response:
                    return json.load(response)
            except HTTPError as exc:
                retryable = exc.code == 429 or exc.code >= 500
                if not retryable or attempt + 1 == self.attempts:
                    details = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
                    raise RuntimeError(f"HTTP {exc.code} for {url}: {details}") from exc
                retry_after = exc.headers.get("Retry-After") if exc.headers else None
                try:
                    wait_seconds = float(retry_after) if retry_after else min(30.0, 2.0 ** attempt)
                except ValueError:
                    wait_seconds = min(30.0, 2.0 ** attempt)
                self.retries += 1
                print(f"HTTP {exc.code}; retrying in {wait_seconds:.1f}s", file=sys.stderr)
                self.sleeper(wait_seconds)
            except (URLError, TimeoutError, socket.timeout, IncompleteRead, RemoteDisconnected, json.JSONDecodeError) as exc:
                if attempt + 1 == self.attempts:
                    raise RuntimeError(f"Request failed after {self.attempts} attempts: {url}: {exc}") from exc
                wait_seconds = min(30.0, 2.0 ** attempt)
                self.retries += 1
                print(f"Transient request error; retrying in {wait_seconds:.1f}s", file=sys.stderr)
                self.sleeper(wait_seconds)
        raise AssertionError("unreachable")


def parse_json_array(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    if isinstance(value, str):
        decoded = json.loads(value)
        if isinstance(decoded, list):
            return decoded
    raise ValueError(f"expected JSON array, received {value!r}")


def parse_time(value: Any) -> int | None:
    if not value:
        return None
    raw = str(value).replace("Z", "+00:00")
    match = re.match(r"^(.*\.)(\d+)([+-]\d{2}:\d{2})$", raw)
    if match:
        raw = f"{match.group(1)}{match.group(2)[:6].ljust(6, '0')}{match.group(3)}"
    return int(datetime.fromisoformat(raw).timestamp())


def fetch_price_batch(client: ApiClient, rows: list[dict[str, Any]], fidelity: int) -> dict[str, list[dict[str, Any]]]:
    histories: dict[str, list[dict[str, Any]]] = {str(row["_token"]): [] for row in rows}
    first_ts = min(int(row["_start_ts"]) for row in rows)
    last_ts = max(int(row["_end_ts"]) for row in rows)
    max_window_seconds = 5 * 86400
    window_start = first_ts
    while window_start < last_ts:
        window_end = min(window_start + max_window_seconds, last_ts)
        active_tokens = [
            str(row["_token"]) for row in rows
            if int(row["_start_ts"]) <= window_end and int(row["_end_ts"]) >= window_start
        ]
        payload = client.json(CLOB_BATCH_HISTORY_API, body={
            "markets": active_tokens, "start_ts": window_start, "end_ts": window_end, "fidelity": fidelity,
        })
        history = payload.get("history") if isinstance(payload, dict) else None
        if not isinstance(history, dict):
            raise ValueError("unexpected CLOB batch history response")
        for token, points in history.items():
            if token in histories and isinstance(points, list):
                histories[token].extend(points)
        if window_end == last_ts:
            break
        window_start = window_end + 1
    return histories


def group_price_batches(rows: list[dict[str, Any]], *, max_size: int = 20, max_span_days: int = 5) -> list[list[dict[str, Any]]]:
    """Group tokens without creating history requests spanning too many days."""
    batches: list[list[dict[str, Any]]] = []
    current: list[dict[str, Any]] = []
    max_span_seconds = max_span_days * 86400
    for row in rows:
        candidate = [*current, row]
        span = max(int(item["_end_ts"]) for item in candidate) - min(int(item["_start_ts"]) for item in candidate)
        if current and (len(candidate) > max_size or span > max_span_seconds):
            batches.append(current)
            current = [row]
        else:
            current = candidate
    if current:
        batches.append(current)
    return batches
