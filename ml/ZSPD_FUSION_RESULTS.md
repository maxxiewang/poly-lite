# ZSPD fresh fusion experiment

## Protocol

- Decision time: 12:00 Asia/Shanghai.
- Input window: current hour plus the previous 23 hours.
- Train: 2016-01-02 through 2023-12-31.
- Validation: 2024-01-01 through 2024-12-31.
- Test: 2025-01-01 through 2025-12-31.
- LSTM checkpoint, LightGBM variants, early stopping, hourly blend weights,
  residual-model variant and final blend weights are selected with train and
  validation data only.
- The frozen pipeline is evaluated on 2025 after all selections.
- TAF availability ends at 11:50 local. Later routine, AMD or COR reports are
  excluded.
- The single missing causal TAF TX in the training period uses the observed
  maximum as of 12:00 as a safe fallback and keeps the TAF missing indicators.

The final residual LightGBM uses 143 columns: 125 METAR-derived columns and 18
TAF columns.

## Selected model

Validation selected:

- residual LightGBM with L1 loss and 7 leaves: 50%;
- frozen 12:00 METAR LSTM+LightGBM ensemble: 50%.

The choice was made on 2024 validation MAE of 0.4525°C.

## Results

| Method | 2024 validation MAE | 2025 test MAE | Test RMSE | Test bias |
|---|---:|---:|---:|---:|
| Operational TAF TX | 0.6749°C | 0.8959°C | 1.2353°C | +0.5233°C |
| 12:00 METAR ensemble | 0.4805°C | 0.4734°C | 0.7021°C | -0.1791°C |
| Validation-selected fusion | **0.4525°C** | **0.4944°C** | **0.6584°C** | **-0.0060°C** |

The fusion has lower validation MAE and lower test RMSE and bias than the
METAR-only model. METAR-only has a 0.0210°C lower test MAE. This observation
must not be used to retrospectively change the selected 2025 model; doing so
would tune on the test set.

Fusion 2025 error distribution:

- absolute error at most 0.5°C: 60.55%;
- absolute error at most 1.0°C: 90.14%;
- errors above 2.0°C: 4/365;
- errors above 3.0°C: 0/365;
- maximum absolute error: 2.4314°C.

With ROUND_HALF_UP integer conversion:

- exact integer hit: 221/365 = 60.55%;
- within integer ±1°C: 351/365 = 96.16%;
- within integer ±2°C: 365/365 = 100%;
- integer MAE: 0.4329°C.

## Reproduction

```bash
cd /Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/ml
.venv/bin/airport-train-fusion \
  --config configs/zspd.json \
  --device auto
```

This command trains every model from scratch and does not reuse ZBAA
checkpoints.

## Artifacts

- `artifacts/stations/zspd/checkpoints/zspd_multitask_lstm_v3.pt`
- `artifacts/stations/zspd/checkpoints/zspd_boost_ensemble_v1/`
- `artifacts/stations/zspd/checkpoints/zspd_taf_fusion_12h_v1.txt`
- `artifacts/stations/zspd/reports/zspd_fresh_fusion_pipeline_v1.json`
- `artifacts/stations/zspd/reports/zspd_taf_three_way_report_v1.json`
- `artifacts/stations/zspd/reports/zspd_taf_three_way_predictions_v1.csv`
- `artifacts/stations/zspd/reports/zspd_taf_vs_fusion_integer_hits_v1.json`

## Decision-hour comparison

The same leakage controls were applied independently at 11:00, 12:00 and
13:00 local time. Here, 13:00 corresponds to the colloquial “afternoon 1
o'clock.”

| Decision time | 2024 validation MAE | 2025 test MAE | Persistence MAE | Daily maximum already observed | Integer exact hit |
|---|---:|---:|---:|---:|---:|
| 11:00 | 0.6381°C | 0.6349°C | 1.1589°C | 118/365 (32.33%) | 171/365 (46.85%) |
| 12:00 | 0.4525°C | 0.4944°C | 0.6301°C | 185/365 (50.68%) | 221/365 (60.55%) |
| 13:00 | **0.3010°C** | **0.2715°C** | **0.2712°C** | 282/365 (77.26%) | 282/365 (77.26%) |

The 11:00 and 12:00 validation procedures selected a 50/50 blend of the
hour-specific METAR ensemble and a learned TAF+METAR residual model. At 13:00,
validation selected 100% METAR and zero TAF/residual contribution.

The 13:00 result must be interpreted as a late nowcast rather than a comparable
forecasting improvement. By 13:00, the final daily maximum had already been
observed on 77.26% of 2025 days. Simply returning the maximum observed so far
had MAE 0.2712°C, marginally better than the model's 0.2715°C. In contrast:

- at 11:00, fusion improves over persistence by about 45%;
- at 12:00, fusion improves over persistence by about 22%;
- at 13:00, nearly all apparent accuracy comes from waiting until the high has
  already occurred.

For an actual pre-maximum forecast, 12:00 remains the best balance in this
three-hour comparison. For the most accurate final estimate regardless of
lead time, 13:00 is numerically best but adds essentially no skill over the
observed maximum.
