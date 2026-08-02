# ZSPD data preparation

This document prepares the Shanghai Pudong (ZSPD) data pipeline before any
model is trained. It uses the same 2016–2025 chronological split and local
12:00 decision time as the ZBAA experiment.

## Data sources

- METAR and IEM report-type 3/4 observations: Iowa Environmental Mesonet
  `CN__ASOS`.
- Historical TAF: OGIMET monthly `FT` archive.
- Local civil-day timezone: `Asia/Shanghai`.
- Raw files are immutable inputs. Audit and processed files are written
  separately.

The IEM `iem_special` label must not be interpreted as proof that the raw
message was an operational `SPECI`. In the checked ZSPD sample, all `:30`
scheduled observations were returned by IEM as report type 4, while `:00`
observations were type 3. The cleaning pipeline therefore uses the configured
`:00/:30` schedule to identify scheduled observations and keeps other minutes
as SPECI candidates.

## Install updated command aliases

From `ml/`:

```bash
.venv/bin/python -m pip install -e . --no-deps
```

## Download METAR/SPECI candidates

```bash
.venv/bin/airport-download --config configs/zspd.json
```

The downloader caches every three-month/type response under a hidden
`.zspd_iem_reports_2016_2025.parts` directory. An interrupted download can be
restarted with the same command.

After downloading, the SHA-256 in `configs/zspd.json` must match the immutable
raw CSV. Then run:

```bash
.venv/bin/airport-audit --config configs/zspd.json
.venv/bin/airport-prepare --config configs/zspd.json
```

Expected outputs:

- `data/stations/zspd/raw/metar/ZSPD_METAR_SPECI_2016_2025.csv`
- `artifacts/stations/zspd/reports/zspd_raw_audit.json`
- `artifacts/stations/zspd/reports/zspd_raw_audit.md`
- `data/stations/zspd/processed/zspd_hourly_training_2016_2025.csv`
- `artifacts/stations/zspd/reports/zspd_hourly_training_manifest.json`

## Download ten years of TAF

Run from the repository root (`poly_data/`). The 10-second interval is retained
to avoid aggressive repeated requests to OGIMET. With 120 monthly requests,
the intentional waiting time alone is about 19 minutes 50 seconds.

```bash
python docs/download_ogimet_taf.py \
  --station ZSPD \
  --start 2016-01 \
  --months 120 \
  --interval 10 \
  --output-dir ml/data/stations/zspd/raw/taf/ogimet_2016_2025
```

The downloader retains monthly raw HTML and CSV files, so it is restartable.
After the combined CSV is complete, build the causal local-12:00 table:

```bash
cd ml
.venv/bin/airport-prepare-taf \
  --input data/stations/zspd/raw/taf/ogimet_2016_2025/ZSPD_TAF_2016-01_to_2025-12.csv \
  --output data/stations/zspd/processed/zspd_taf_12h_daily_2016_2025.csv \
  --audit artifacts/stations/zspd/reports/zspd_taf_12h_daily_audit.json \
  --start-date 2016-01-02 \
  --end-date 2025-12-31 \
  --timezone Asia/Shanghai \
  --decision-hour 12 \
  --availability-delay-minutes 10 \
  --station ZSPD
```

The causal rule is unchanged: at local 12:00, only TAFs timestamped no later
than 11:50 are eligible. A later AMD/COR report cannot enter that day's input.

## Completed-data audit

The full 2016–2025 preparation was completed and audited:

- METAR/IEM raw rows: 175,965;
- scheduled `:00/:30` completeness: 99.93556% (113 missing);
- raw/IEM temperature agreement: 175,965/175,965;
- off-schedule observations retained: 734;
- processed hourly rows: 87,648, covering 3,652 complete local days;
- primary-task eligible hourly rows: 87,502;
- TAF months present: 120/120;
- raw TAF records: 15,008, of which 15,003 are usable;
- TAF status counts: 14,584 routine, 407 AMD, 15 COR and 2 NIL;
- causal local-12:00 rows: 3,652;
- latest selected TAF target-day TX coverage: 86.53%;
- causal last target-day TX fallback coverage: 99.9726% (3,651/3,652);
- post-cutoff selected reports: 0;
- post-cutoff fallback TX sources: 0.

The one missing fallback TX is 2022-07-11. It remains missing rather than
being filled from later information. Training code must use a missing-value
indicator or exclude that single row.

## Initial smoke-test evidence

Before the full download, the generalized scripts were tested with:

- two ZSPD IEM days in July 2025: 96 observations;
- ZSPD OGIMET TAF for July 2025: 129 records, all parseable;
- all 31 days had a causally available target-day `TX`.

These are format-compatibility checks, not proof of ten-year completeness. The
full audit reports above are the acceptance criteria for the complete source
files.
