"""Small dependency-free HTTP server for airport Tmax inference."""

from __future__ import annotations

import argparse
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .online_inference import RuntimeRegistry


def handler_factory(registry: RuntimeRegistry, api_key: str | None):
    class Handler(BaseHTTPRequestHandler):
        server_version = "AirportTmaxInference/1.0"

        def send_json(self, status: int, payload: dict) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/healthz":
                self.send_json(200, {"success": True, "status": "ok"})
            else:
                self.send_json(404, {"success": False, "error": "not_found"})

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/v1/predict/tmax":
                self.send_json(404, {"success": False, "error": "not_found"})
                return
            if api_key and self.headers.get("Authorization") != f"Bearer {api_key}":
                self.send_json(401, {"success": False, "error": "unauthorized"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > 2_000_000:
                    raise ValueError("invalid request size")
                payload = json.loads(self.rfile.read(length))
                self.send_json(200, registry.predict(payload))
            except (KeyError, ValueError) as error:
                self.send_json(422, {"success": False, "error": "invalid_request", "detail": str(error)})
            except Exception as error:  # pragma: no cover - defensive boundary
                self.send_json(500, {"success": False, "error": "inference_failed", "detail": str(error)})

        def log_message(self, format: str, *args) -> None:
            print(f"[INFERENCE-HTTP] {self.address_string()} {format % args}", flush=True)

    return Handler


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--registry", type=Path, required=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8081)
    args = parser.parse_args()
    registry = RuntimeRegistry(args.registry.resolve())
    api_key = os.getenv("WEATHER_MODEL_INFERENCE_API_KEY")
    server = ThreadingHTTPServer(
        (args.host, args.port), handler_factory(registry, api_key)
    )
    print(f"inference server listening on http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
