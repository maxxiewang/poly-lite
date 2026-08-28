"""Small operational CLI for inspecting the initial implementation."""

from __future__ import annotations

import argparse
import json

from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.profiles import StationProfileRepository


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="weather-agent")
    subparsers = parser.add_subparsers(dest="command", required=True)

    sdk = subparsers.add_parser(
        "sdk-check", help="construct the OpenAI Agents SDK agent without an API call"
    )
    sdk.add_argument("--station", choices=("ZBAA", "ZHHH"), default="ZBAA")
    sdk.add_argument("--model", default="gpt-5.5")

    profile = subparsers.add_parser("profile", help="print a station policy profile")
    profile.add_argument("--station", choices=("ZBAA", "ZHHH"), default="ZBAA")
    return parser


def main() -> None:
    args = _parser().parse_args()
    profile = StationProfileRepository().load(args.station)
    if args.command == "profile":
        print(profile.model_dump_json(indent=2))
        return

    agent = OpenAIWeatherAnalyst(model=args.model).build_agent(profile)
    print(
        json.dumps(
            {
                "sdk_object": f"{type(agent).__module__}.{type(agent).__name__}",
                "station": profile.station,
                "policy_version": profile.policy_version,
                "model": agent.model,
                "output_type": agent.output_type.__name__,
                "tools": [tool.name for tool in agent.tools],
                "network_call_made": False,
            },
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
