# ZBAA 08:00–15:00 decision-hour comparison

## Protocol

The ZBAA 08:00–15:00 comparison uses the same frozen data protocol for every
hour:

- train: 2016–2023;
- validation and hour-specific model/weight selection: 2024;
- final evaluation only: 2025;
- TAF availability cutoff: ten minutes before each decision time;
- no later routine, AMD or COR report is allowed into an earlier sample.

The shared LSTM and hourly LightGBM base models were trained without test-set
tuning. Each hour received its own TAF daily table, residual candidates and
validation-selected blend.

## Results

| Local time | Validation MAE | Test MAE | Persistence MAE | Maximum already observed | Integer exact | Integer within ±1°C |
|---|---:|---:|---:|---:|---:|---:|
| 08:00 | 1.0566°C | 0.9878°C | 7.2055°C | 5.21% | 32.60% | 77.81% |
| 09:00 | 0.9716°C | 0.9669°C | 5.6986°C | 5.21% | 33.70% | 80.27% |
| 10:00 | 0.9432°C | 0.9010°C | 4.3123°C | 6.30% | 34.52% | 83.56% |
| 11:00 | 0.8556°C | 0.8331°C | 3.0466°C | 9.04% | 38.63% | 83.84% |
| 12:00 | 0.7032°C | 0.7313°C | 1.9699°C | 14.79% | 44.93% | 89.04% |
| 13:00 | 0.5925°C | 0.6197°C | 1.1233°C | 31.51% | 47.67% | 93.97% |
| 14:00 | 0.4233°C | 0.4381°C | 0.5123°C | 58.90% | 61.10% | 97.26% |
| 15:00 | **0.1618°C** | **0.1753°C** | **0.1753°C** | **84.38%** | **84.38%** | **98.08%** |

Test maximum absolute errors decline from 4.43°C at 10:00 to 2.00°C at
15:00.

## Selected models

- 08:00: 90% residual L1 LightGBM (15 leaves), 10% METAR ensemble.
- 09:00: 85% residual L1 LightGBM (7 leaves), 15% METAR ensemble.
- 10:00: 75% residual Huber LightGBM (15 leaves), 25% METAR ensemble.
- 11:00: 75% residual Huber LightGBM (7 leaves), 25% METAR ensemble.
- 12:00: 55% residual L1 LightGBM (7 leaves), 45% METAR ensemble.
- 13:00: 55% residual L1 LightGBM (15 leaves), 45% METAR ensemble.
- 14:00: 100% METAR ensemble.
- 15:00: 100% METAR ensemble.

TAF/residual features retain useful validation skill from 08:00 through 13:00. At 14:00
and 15:00, validation rejects them.

## Monthly 2025 fusion MAE

Monthly grouping is descriptive only. It is performed after the frozen 2025
predictions and is not used to choose models or weights.

| Month | 08 | 09 | 10 | 11 | 12 | 13 | 14 | 15 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 0.806 | 0.852 | 0.769 | 0.674 | 0.601 | 0.563 | 0.299 | 0.097 |
| 2 | 0.760 | 0.884 | 0.742 | 0.759 | 0.521 | 0.389 | 0.499 | 0.071 |
| 3 | 1.189 | 1.250 | 1.070 | 0.974 | 0.936 | 0.783 | 0.518 | 0.225 |
| 4 | 1.225 | 1.216 | 1.140 | 0.939 | 0.955 | 0.814 | 0.604 | 0.264 |
| 5 | 0.921 | 0.875 | 0.981 | 0.750 | 0.633 | 0.558 | 0.603 | 0.131 |
| 6 | 0.953 | 0.984 | 0.866 | 0.957 | 0.870 | 0.749 | 0.553 | 0.435 |
| 7 | 0.936 | 0.988 | 0.987 | 0.809 | 0.829 | 0.706 | 0.479 | 0.515 |
| 8 | 0.943 | 0.845 | 0.787 | 0.795 | 0.629 | 0.619 | 0.654 | 0.226 |
| 9 | 1.285 | 1.106 | 0.989 | 0.959 | 0.698 | 0.568 | 0.255 | 0.034 |
| 10 | 0.853 | 0.819 | 0.758 | 0.740 | 0.720 | 0.636 | 0.381 | 0.065 |
| 11 | 1.091 | 1.003 | 0.935 | 0.954 | 0.819 | 0.579 | 0.113 | 0.000 |
| 12 | 0.890 | 0.789 | 0.783 | 0.696 | 0.558 | 0.457 | 0.299 | 0.032 |

At 12:00, January, February, May, August and December are the strongest
months. March, April, June and July are relatively difficult, consistent with
more variable spring transitions and warm-season convection/cloud/rain
effects. At 13:00, MAE is lower than 12:00 in every month in this 2025 sample,
but the later time also means that more daily maxima have already occurred.

The monthly samples contain only 28–31 days. These differences should be
checked with rolling out-of-year evaluation before introducing month-specific
models.

## Interpretation

The 15:00 result is not a genuine 0.175°C forecasting achievement. On 84.38%
of 2025 days, the daily maximum had already appeared by 15:00. Returning the
maximum observed so far also has MAE 0.1753°C, so the model adds effectively no
skill at that hour.

At 14:00, 58.90% of maxima had already appeared. The METAR model improves
slightly over persistence (0.4381°C versus 0.5123°C), but it is primarily a
late nowcast.

The earlier hours show substantial genuine skill over the observed-maximum
baseline:

- 08:00 and 09:00 still provide useful early-day forecasts, but their absolute
  MAE remains close to 1°C;
- 10:00: about 79% MAE reduction versus persistence;
- 11:00: about 73%;
- 12:00: about 63%;
- 13:00: about 45%;
- 14:00: about 14%;
- 15:00: approximately 0%.

For a pre-maximum forecast, 12:00 remains conservative and meaningful.
13:00 offers a useful accuracy improvement to 0.620°C, but nearly one third of
days have already reached their maximum. For a late operational confirmation,
14:00 is strong; 15:00 is essentially an observed-result estimate.

## Artifacts

- `artifacts/stations/zbaa/reports/zbaa_decision_hour_comparison_v1.json`
- `artifacts/stations/zbaa/reports/zbaa_decision_hour_comparison_v2.json`
- `artifacts/stations/zbaa/reports/zbaa_decision_hour_monthly_v2.csv`
- `artifacts/stations/zbaa/reports/zbaa_taf_three_way_report_08h_v1.json`
- `artifacts/stations/zbaa/reports/zbaa_taf_three_way_report_09h_v1.json`
- `artifacts/stations/zbaa/reports/zbaa_taf_three_way_report_10h_v1.json`
- `artifacts/stations/zbaa/reports/zbaa_taf_three_way_report_11h_v1.json`
- `artifacts/stations/zbaa/reports/zbaa_taf_three_way_report_v1.json`
- `artifacts/stations/zbaa/reports/zbaa_taf_three_way_report_13h_v1.json`
- `artifacts/stations/zbaa/reports/zbaa_taf_three_way_report_14h_v1.json`
- `artifacts/stations/zbaa/reports/zbaa_taf_three_way_report_15h_v1.json`
