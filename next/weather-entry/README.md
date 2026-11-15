# 天气9城盘口扫尾任务

前端 `/weather-entry`（手机 `/m/weather-entry`）只读展示。worker 在 `next/` 下由 Node 24 运行：
`node --env-file=.env.production --import tsx scripts/weather-entry-worker.ts`。这是实盘入口，满足条件会提交 FAK。
Web 与 worker 共用 `DB_PATH`（默认仓库根目录 `poly_data.db`）。生产 PM2 使用单实例 `weather-entry`。

## 统一规则

全部城市使用同一流程，只处理该城市 IANA 时区的当地今天；每分钟刷新日期与市场，提交前再次检查日期。
青岛、卡拉奇、重庆、多伦多、休斯顿、亚特兰大、旧金山门槛90¢，开普敦93¢，巴拿马城91¢。

未真实下单、未因100¢结束的城市日，持续复查：

1. 当前卖一达到城市门槛。
2. 当前时刻前60分钟的60个分钟检查点历史价格全部≥65¢。
3. 当前卖一严格低于配置的价格上限（生产98¢，98¢不买）。
4. 当前买一严格大于60¢。
5. 当前买卖价差不超过配置上限（默认30¢）。

行情变化、历史刷新以及每5秒定时检查共用同一评估入口；每城市日提交前评估至少间隔5秒，且最多一条在途执行。
条件暂不满足则继续等待，不要求重新跨越门槛、不依赖旧的合格或拒绝日志，也没有5分钟恢复过期限制。
启动后同样检查当前条件。历史缺失或断流期间不交易，数据恢复后重新检查。
观测到有效100¢报价后，当地该市场日结束；结束记录持久化，重启不清除。

## 历史口径

历史来自公开 `prices-history`，不是历史best ask或可成交盘口。每个分钟检查点取该时刻之前最近的原始历史价格，最多允许陈旧5分钟；必须60个位置全部有效。可能多个位置沿用同一原始价格。
每10秒最多预取4个距离门槛20¢以内的档位，同一token至少间隔30秒请求，缓存有效期120秒。
每次检查以当前时间重算窗口，排除窗口截止时刻，不复用以前“已通过”的结论。

## 执行与防重复

合格后重新读取Gamma与REST盘口，核对市场开放、token身份、五条条件及交易所最小份数、tick。
单笔默认5美元，配置项 `WEATHER_ENTRY_MAX_SPEND_USD`；价格上限 `WEATHER_ENTRY_MAX_PRICE_CENTS`；价差 `WEATHER_ENTRY_MAX_SPREAD_CENTS`。
实际FAK限价取严格低于配置上限的最大合法tick，不绑定最初触发价。提交前再次检查当地日期、行情连续性及当前历史窗口。
手动管理与止损执行锁继续有效。

订单写入前使用城市日唯一账本防重。明确未发送的执行会释放本次预留，继续复查；已提交、已收到订单ID或结果不明均保持防重，不自动重复。
真实提交后即使FAK零成交，也保留当天订单记录；部分成交不自动补单。未知结果进入对账，有订单ID则核对订单和成交，无ID则人工核对。

## 日志与验收

- `first_touch`：当前条件检查（保留旧事件名以兼容诊断）。
- `pre_submit`：盘口复查结果，尤其是 `ask_above_cap`、`bid_at_or_below_60`、`spread_above_cap`。
- `order_not_sent`：明确未发送，允许后续复查。
- `order_result_unknown` / `reconcile_manual_review`：禁止重复提交，先查订单。
- `order_acknowledged` / `order_reconciled`：订单确认、成交核对。

预检：`node --env-file=.env.production --import tsx scripts/weather-entry-preflight.ts`，只读配置与文件权限。
日志：`pm2 logs weather-entry --lines 100 --nostream`。
离线测试使用模拟API及临时数据库，不启动实盘worker，不用生产数据库做测试。
旧跨越恢复辅助函数和表暂保留兼容，但实盘worker不再以其判定是否允许再次评估。

已有天气YES持仓的30¢止损由独立 `weather-stop-loss` 服务处理，见[止损说明](../weather-stop-loss/README.md)。
