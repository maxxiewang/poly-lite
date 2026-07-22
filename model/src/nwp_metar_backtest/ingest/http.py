"""Small dependency-free HTTP client for reproducible source capture."""

from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


class DownloadError(RuntimeError):
    pass


def fetch_bytes(url: str, timeout_seconds: int = 60) -> bytes:
    request = Request(url, headers={"User-Agent": "nwp-metar-backtest/0.1"})
    try:
        with urlopen(request, timeout=timeout_seconds) as response:
            return response.read()
    except HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")[:500]
        raise DownloadError(f"HTTP {error.code} from {url}: {detail}") from error
    except URLError as error:
        raise DownloadError(f"Network error from {url}: {error.reason}") from error

