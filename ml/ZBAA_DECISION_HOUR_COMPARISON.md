# ZBAA decision-hour comparison

## Protocol

The ZBAA 10:00–15:00 comparison uses the same frozen data protocol for every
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
| 10:00 | 0.9432°C | 0.9010°C | 4.3123°C | 6.30% | 34.52% | 83.56% |
| 11:00 | 0.8556°C | 0.8331°C | 3.0466°C | 9.04% | 38.63% | 83.84% |
| 12:00 | 0.7032°C | 0.7313°C | 1.9699°C | 14.79% | 44.93% | 89.04% |
| 13:00 | 0.5925°C | 0.6197°C | 1.1233°C | 31.51% | 47.67% | 93.97% |
| 14:00 | 0.4233°C | 0.4381°C | 0.5123°C | 58.90% | 61.10% | 97.26% |
| 15:00 | **0.1618°C** | **0.1753°C** | **0.1753°C** | **84.38%** | **84.38%** | **98.08%** |

Test maximum absolute errors decline from 4.43°C at 10:00 to 2.00°C at
15:00.

## Selected models

- 10:00: 75% residual Huber LightGBM (15 leaves), 25% METAR ensemble.
- 11:00: 75% residual Huber LightGBM (7 leaves), 25% METAR ensemble.
- 12:00: 55% residual L1 LightGBM (7 leaves), 45% METAR ensemble.
- 13:00: 55% residual L1 LightGBM (15 leaves), 45% METAR ensemble.
- 14:00: 100% METAR ensemble.
- 15:00: 100% METAR ensemble.

TAF/residual features retain useful validation skill through 13:00. At 14:00
and 15:00, validation rejects them.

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

- `artifacts/reports/zbaa_decision_hour_comparison_v1.json`
- `artifacts/reports/zbaa_taf_three_way_report_10h_v1.json`
- `artifacts/reports/zbaa_taf_three_way_report_11h_v1.json`
- `artifacts/reports/zbaa_taf_three_way_report_v1.json`
- `artifacts/reports/zbaa_taf_three_way_report_13h_v1.json`
- `artifacts/reports/zbaa_taf_three_way_report_14h_v1.json`
- `artifacts/reports/zbaa_taf_three_way_report_15h_v1.json`
