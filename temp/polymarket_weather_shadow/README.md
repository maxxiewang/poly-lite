# Polymarket Weather Shadow

First-pass shadow trader for Polymarket weather temperature markets.

This version does not place real orders. It:

- discovers likely weather temperature events from Gamma
- builds YES/NO token mappings for temperature lines
- subscribes to Polymarket market WebSocket data
- detects sudden line switches during configured minute windows
- writes signals and simulated taker fills to JSONL for review

## Install

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
```

## Run

```bash
python -m pm_weather_shadow discover --config config.example.yaml
python -m pm_weather_shadow watch --config config.example.yaml
```

The first command prints discovered market groups. The second command watches
configured groups and writes signals to `data/signals.jsonl`.

## Safety

Real execution is intentionally not implemented in this first version. The
`max_notional_usd` field is kept in config so the signal logs show the intended
test size, but no transaction is submitted.

