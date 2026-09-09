# BTC 65¢ + ETH 75¢：15 分钟跳过回补策略

## 结论摘要

基于本地 60 天 BTC/ETH 15 分钟 Polymarket 历史报价，在当前的固定阈值成交代理下：

| 资产 | 固定阈值 H | 60 天交易数 | 胜率 | 平均净收益/份 | 60 天模型净收益 | 模型日均净收益 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| BTC | 65¢ | 1,977 | 78.25% | 11.6574¢ | $230.47 | $3.84 |
| ETH | 75¢ | 2,566 | 86.52% | 10.2035¢ | $261.82 | $4.36 |
| **合计** | — | **4,543** | **82.92%** | **10.8362¢** | **$492.29** | **$8.20** |

这里的“日均”以输入窗口的 60 个日历日计算；每次信号假设买入 1 share，未施加资金上限或并发仓位限制。

## 策略定义

BTC 使用 `10m/65 → 11m/65 → 12m/65 → 13m/65 → 14m/65`；ETH 使用
`10m/75 → 11m/75 → 12m/75 → 13m/75 → 14m/75`。

每个 15 分钟市场最多成交一次。对任一资产和其固定 H：

1. 在 10m 读取 Up/Down 两边的最新报价，要求都不超过 90 秒陈旧；取价格较高的一边为 favourite。
2. 若 favourite 已 `≥ H`，10m 不下单，转到 11m 使用相同规则。
3. 若 favourite `< H`，10m 成为该市场唯一的 owner，并持续监控至结算：首次有 fresh quote 使任一边达到 `H` 时，选择当前价格更高的一边，按 H 记为成交，结束该市场。
4. 若 owner 在到期前未触发，不会转交给后面的分钟；后面的分钟只接收前序分钟在 gate 时已经 `≥ H` 而跳过的市场。
5. 14m 也跳过时，市场不交易。

这使每个市场落入唯一的分支：`10m`、`11m`、`12m`、`13m`、`14m`、未触发、缺数据或所有 gate 均跳过，避免重复计数。

## PnL 口径

对阈值 H（美元概率）和 1 share：

- 胜出毛收益：`(1 - H) × 100¢`
- 失败毛收益：`-H × 100¢`
- 当市场标注费用启用时，费用：`0.07 × H × (1 - H) × 100¢`
- 净收益：毛收益减上述费用。

例如 BTC 的 H=65¢，费用为 1.5925¢；胜出净收益为 33.4075¢，失败净收益为 -66.5925¢。

## 已生成的结果

- BTC 汇总：`polymarket_crypto_15m_skip_fallback_summary_assetsbtc_h65-65-65-65-65_m10-11-12-13-14_last_60_days.csv`
- BTC 信号：`polymarket_crypto_15m_skip_fallback_signals_assetsbtc_h65-65-65-65-65_m10-11-12-13-14_last_60_days.csv`
- ETH 汇总：`polymarket_crypto_15m_skip_fallback_summary_assetseth_h75-75-75-75-75_m10-11-12-13-14_last_60_days.csv`
- ETH 信号：`polymarket_crypto_15m_skip_fallback_signals_assetseth_h75-75-75-75-75_m10-11-12-13-14_last_60_days.csv`

输入窗口为 `2026-07-10T15:39:17Z` 至 `2026-09-08T15:39:17Z`；BTC 5,759 个市场，ETH 5,758 个市场。

## 复跑命令

```bash
python scripts/backtest_polymarket_crypto_15m_skip_fallback.py \
  --assets BTC \
  --takeover-minutes 10,11,12,13,14 \
  --threshold-cents 65

python scripts/backtest_polymarket_crypto_15m_skip_fallback.py \
  --assets ETH \
  --takeover-minutes 10,11,12,13,14 \
  --threshold-cents 75
```

## 当前限制与后续验证

这是固定 H 的历史报价代理，当前实现并不重建真实订单簿成交：当后续报价达到或超过 H 时，仍假设可按 H 成交。它也未模拟滑点、排队、部分成交、交易失败、资金约束或并发风险。

因此，这份结果用于固定候选参数和确定回放规则；尚不能视为生产实盘收益证明。后续应在冻结 BTC=65¢、ETH=75¢ 参数后，以实时记录的盘口、订单与成交数据进行样本外 paper trading 验证。
