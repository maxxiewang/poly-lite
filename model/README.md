# NWP METAR Path Backtest

This project tests one hypothesis before any market-price or execution work:

> When consecutive airport METAR observations contradict the NWP warming path,
> is a high temperature threshold less likely to be reached later that day?

The project deliberately separates data available at a decision time from data
that can only be used as an ex-post label. A forecast is eligible only when its
`run_available_at_utc` is no later than the decision time. The model run start
time alone is not enough.

## Initial scope

1. Build canonical METAR and NWP-run tables.
2. Construct point-in-time decision snapshots without leakage.
3. Measure the rule baseline before adding any ML model or market prices.

## Layout

- `configs/`: source assumptions and pilot station definitions.
- `src/nwp_metar_backtest/contracts.py`: canonical, source-independent records.
- `src/nwp_metar_backtest/snapshot.py`: strict as-of forecast selection.
- `src/nwp_metar_backtest/quality.py`: rejection reasons for incomplete samples.
- `tests/`: leakage and snapshot-selection checks.
- `data/raw/`: immutable source payloads; ignored by git.
- `data/curated/`: normalized datasets; ignored by git.

## Core time rule

For a decision at `t`, an NWP point is usable only if:

```text
run_available_at_utc <= t <= valid_at_utc
```

METAR observations after `t` and the final daily maximum are never inputs to a
decision snapshot. They are labels only.

## Local verification

```bash
cd model
PYTHONPATH=src python3 -m unittest discover -s tests -v
```

## Source capture

Install the declared Parquet dependency in an isolated environment, then fetch
one ECMWF run. `run` is the model initialization time; the normalizer assigns a
conservative five-hour ECMWF availability delay before the run can enter a
decision snapshot.

```bash
cd model
python3 -m venv .venv
.venv/bin/pip install -e .
.venv/bin/python -m nwp_metar_backtest.download ecmwf-run \
  --icao LIMC --latitude 45.63 --longitude 8.72 \
  --run 2025-07-01T06:00Z
```

For METAR, provide a verified IEM station mapping explicitly. It is not safe to
derive it automatically from ICAO or IATA code.

```bash
.venv/bin/python -m nwp_metar_backtest.download iem-metar \
  --icao KMIA --iem-station MIA --iem-network FL_ASOS \
  --start 2025-07-01T00:00Z --end 2025-07-02T00:00Z
```

## Strict pilot

The first cross-climate pilot uses four airport stations with verified IEM
mappings: Beijing Capital (ZBAA), Shanghai Pudong (ZSPD), Munich (EDDM), and
Seattle (KSEA). It creates no price data or trading signals. The city labels
refer to their airport METAR stations, not to city-centre weather stations.

```bash
.venv/bin/python -m nwp_metar_backtest.pilot backfill --start 2025-07-01 --end 2025-07-31
.venv/bin/python -m nwp_metar_backtest.pilot evaluate --start 2025-07-01 --end 2025-07-31
```

## Frozen holdout experiment

`configs/experiment_v1.json` freezes the first rule before the August 2025
evaluation. July remains an exploratory construction set. The held-out command
uses the frozen configuration by default:

```bash
.venv/bin/python -m nwp_metar_backtest.pilot backfill --start 2025-08-01 --end 2025-08-31
.venv/bin/python -m nwp_metar_backtest.pilot evaluate --start 2025-08-01 --end 2025-08-31
```

The original North American holdout collector and evaluator both use the
prior-local-day 18Z ECMWF run. It is a valid point-in-time path for a US
daytime decision because its conservative availability timestamp is 23:00Z on
the prior day, and it avoids
silently changing coverage based on which historical intraday runs the upstream
source still retains. Source-declared unavailable runs are recorded locally and
not retried on resume.

## Cross-climate pilot v4

The current four-city pilot uses `configs/experiment_v4_global.json`. Unlike
the original North American experiments, it identifies the 18Z run by the
preceding UTC date so the same run definition works for Beijing, Shanghai,
Munich, and Seattle.

```bash
.venv/bin/python -m nwp_metar_backtest.pilot backfill --start 2025-08-01 --end 2025-08-31
.venv/bin/python -m nwp_metar_backtest.pilot evaluate --start 2025-08-01 --end 2025-08-31
```

Each evaluation writes its JSON result to `data/reports/`; it includes the
frozen rule, airport-day coverage, raw report-level rates, and the matched
airport-day comparison. These outputs are ignored by git because they are
derived from cached source data.

## Recovery-feasibility v2

`configs/experiment_v2.json` adds a separate mechanism test: a trigger must
need at least 2C of remaining warming, occur 60--240 minutes before the model
peak, show recent observed warming of no more than 0.5C/hour, and require a
catch-up rate at least 0.35C/hour faster than the model's own remaining path.
September 2025 is reserved as its first holdout period.

## Mechanism screen

The `experiment_v3_*.json` files are a predeclared exploratory screen, not
candidate production strategies. They compare three distinct explanations for
failed warming: a temperature plateau, observed thermal suppression, and an
observed-suppression versus model-clear conflict. Any candidate that survives
this screen must be frozen and tested on a later, unseen period.
