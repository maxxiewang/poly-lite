# ZBAA unified hour and season experiment

## Question

This experiment tests whether the eight ZBAA 08:00–15:00 products should be
replaced by one hour-aware model, and whether explicit month/season features or
month residual calibration improve it.

All schemes use the same chronological protocol:

- train: 2016–2023;
- validation and candidate selection: 2024;
- frozen test: 2025;
- test rows: 2,920 (365 days × 8 hours);
- no 2025 label is used for training, candidate selection or calibration.

## Schemes

- **A — per-hour fusion:** the current independently selected 08:00–15:00
  TAF+METAR fusion models.
- **B — unified hour:** one LightGBM for all eight hours, with hour and
  remaining-day features but without the explicit seasonal clock.
- **C — unified season:** B plus day-of-year cycle, month sine/cosine, month
  one-hot and four-season one-hot features.
- **D — month calibration:** C plus month residual corrections fitted only on
  2024 validation residuals and then frozen for 2025.

B, C and D do not use the legacy hour-specific METAR ensemble. They are genuine
single unified model designs.

## Overall results

| Scheme | Validation MAE | Test MAE | Test RMSE | Integer exact | Integer within ±1°C |
|---|---:|---:|---:|---:|---:|
| A per-hour fusion | **0.7135°C** | **0.7067°C** | **0.9850°C** | **47.19%** | **87.98%** |
| B unified hour | 0.7580°C | 0.7419°C | 1.0215°C | 45.96% | 86.71% |
| C unified season | 0.7593°C | 0.7367°C | 1.0143°C | 46.20% | 86.78% |
| D month calibration | 0.7585°C* | 0.7562°C | 1.0308°C | 45.03% | 86.10% |

`*` D's displayed validation value is calibration-fit performance and is not
an independent validation estimate.

Explicit season features improve B by only 0.0052°C on the 2025 test. C remains
0.0301°C worse than A. Month calibration makes the test result worse by
0.0195°C relative to C.

## Test MAE by hour

| Hour | A | B | C | D |
|---:|---:|---:|---:|---:|
| 08 | 0.9878 | 1.0759 | 1.0305 | 1.0442 |
| 09 | 0.9669 | 0.9853 | 0.9732 | 0.9888 |
| 10 | 0.9010 | 0.9272 | 0.9348 | 0.9464 |
| 11 | 0.8331 | **0.8306** | 0.8447 | 0.8541 |
| 12 | **0.7313** | 0.7506 | 0.7665 | 0.7875 |
| 13 | **0.6197** | 0.6355 | 0.6402 | 0.6637 |
| 14 | **0.4381** | 0.4509 | 0.4507 | 0.4844 |
| 15 | **0.1753** | 0.2796 | 0.2530 | 0.2808 |

The unified model is competitive near 11:00, but loses most strongly at the
two ends of the time range. A single tree model smooths over different
remaining-rise regimes that the per-hour models can specialize for.

## Test MAE by month

| Month | A | B | C | D |
|---:|---:|---:|---:|---:|
| 1 | **0.5825** | 0.6108 | 0.6471 | 0.6470 |
| 2 | **0.5780** | 0.6581 | 0.6613 | 0.6592 |
| 3 | 0.8683 | **0.8667** | 0.8864 | 0.9182 |
| 4 | 0.8946 | 0.9184 | **0.8914** | 0.8954 |
| 5 | 0.6815 | 0.7257 | **0.6643** | 0.6756 |
| 6 | **0.7959** | 0.8316 | 0.8376 | 0.8317 |
| 7 | 0.7810 | **0.7778** | 0.7920 | 0.9194 |
| 8 | 0.6873 | **0.6690** | 0.6970 | 0.6918 |
| 9 | 0.7366 | 0.7219 | **0.7073** | 0.7104 |
| 10 | **0.6215** | 0.7103 | 0.6547 | 0.6757 |
| 11 | **0.6866** | 0.7568 | 0.7660 | 0.8117 |
| 12 | **0.5631** | 0.6563 | 0.6365 | 0.6363 |

A wins six months, B wins three, C wins three and D wins none. Month/season
features help in some transition or warm-season months, but do not produce a
stable whole-year gain over the specialized models.

The largest warning is D: the July correction learned from 2024 changes July
2025 MAE from 0.7920°C to 0.9194°C. A month label is only a proxy; the actual
cloud, rain, air-mass and circulation regime can differ substantially between
years.

## Decision

For maximum accuracy, retain A as the production champion. C is a reasonable
challenger if reducing the number of model files is worth an approximately
0.03°C MAE cost. Do not deploy D.

The next production-oriented experiment should keep the unified architecture
but train it on every historical METAR/SPECI event anchor, including half-hour
reports, rather than only eight hourly anchors. That tests the real operational
benefit of one event-driven model.

## Artifacts

- `artifacts/stations/zbaa/reports/zbaa_unified_season_report_v1.json`
- `artifacts/stations/zbaa/reports/zbaa_unified_season_predictions_v1.csv`
- `artifacts/stations/zbaa/checkpoints/zbaa_unified_scheme_b_v1.txt`
- `artifacts/stations/zbaa/checkpoints/zbaa_unified_scheme_c_v1.txt`
