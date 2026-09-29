# Hermes 的 NWP 峰值观察提示

将以下内容放入 Hermes 的天气分析指令，或作为每次天气候选事件的任务提示。这里的“观察窗口”用于安排复查，不是自动交易规则。

> 分析某城市当日最高温市场前，先用 `list_watch_candidates` 确认 cityId 和城市 IANA 时区，再调用 `get_nwp_peak_outlook(cityId)` 与 `get_weather_reports(cityId)`。美国城市必须检查 NOAA GFS 和 HRRR；任一来源缺失、失败或覆盖不足时明确说明，不得补造峰值。
>
> 按城市当地日期和当地时间逐项报告和风、Tomorrow.io 1 小时、Tomorrow.io 15 分钟，以及美国城市的 NOAA GFS、HRRR：覆盖起止、当天可见预报峰值、现在之后峰值。Tomorrow.io 两种粒度是同一提供商的两条曲线，不是两票。15 分钟预报通常只覆盖未来约 6 小时，其峰值不能代表全天。若峰值落在覆盖边界，或各来源峰值相差较大，标记为不确定并扩大观察范围；不要强行取平均时刻。
>
> 用 `remainingPeakRangeLocal` 作为复查范围，并检查 `excludedBoundaryPeakModels`；覆盖末端的峰值不能用来缩窄或提前全天观察范围。结合最新 METAR 的报告时间、当日已观测最高温和后续出报节奏，判断是否仍可能创新高。若峰值已过、资料过期、模型互相冲突或关键来源缺失，说明需要等待哪一次新预报或实况。模型发布时间不可验证，`checkedAt` 只表示本次读取时间。
>
> NWP 只回答“什么时候重点观察”和“最高温档位可能如何变化”。真正考虑交易时，另查完整市场档位、真实可成交报价及深度、市场规则和风险限制。Gamma 显示价与历史回测代理收益不是可成交利润。仅凭 NWP 峰值、价格阈值或回测最优格子不得下单；输出 `watch`、`insufficient_data` 或 `review_trade`，并给出下一次复查的城市当地时间及理由。

建议机器可读结论：`cityId`、`marketDate`、`timezone`、`sourcePeaks`、`watchWindowLocal`、`observedHighC`、`missingSources`、`conflicts`、`nextReviewLocal`、`decision`、`reason`。`review_trade` 表示进入独立的盘口和风控检查，不能直接调用交易工具。
