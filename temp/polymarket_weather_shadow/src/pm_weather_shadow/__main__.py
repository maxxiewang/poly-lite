from __future__ import annotations

import argparse
import asyncio

from .config import load_config
from .gamma import fetch_weather_groups
from .watcher import MarketWatcher


async def _discover(args: argparse.Namespace) -> None:
    config = load_config(args.config)
    groups = await fetch_weather_groups(config)
    for group in groups:
        city = group.city or "unknown city"
        print(f"{group.event_id} | {city} | {group.title}")
        for line in group.sorted_lines:
            print(f"  {line.temperature:>3} | {line.label} | yes={line.yes_token_id} no={line.no_token_id}")


async def _watch(args: argparse.Namespace) -> None:
    config = load_config(args.config)
    groups = await fetch_weather_groups(config)
    print(f"watching {len(groups)} weather groups")
    watcher = MarketWatcher(config, groups)
    print(f"subscribing to {len(watcher.asset_ids())} token ids")
    await watcher.run()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["discover", "watch"])
    parser.add_argument("--config", default="config.example.yaml")
    args = parser.parse_args()
    if args.command == "discover":
        asyncio.run(_discover(args))
    elif args.command == "watch":
        asyncio.run(_watch(args))


if __name__ == "__main__":
    main()

