# Hermes 的 NWP 峰值观察提示

将以下内容放入 Hermes 的天气分析指令，或作为每次天气候选事件的任务提示。这里的“观察窗口”用于安排复查，不是自动交易规则。

日常扫尾复查使用以下顺序。盘口 worker 自行复查盘口与执行条件，Hermes 负责解释天气变化。

> 已知 cityId 时直接查询；城市或时区不明时再查 list_watch_candidates。评分≥3的城市先调用 get_nwp_city_history(cityId, view="recent") 和 get_weather_reports(cityId)，对齐当地日期、抓取时间和实测报告时间。比较两版覆盖范围；上一版峰值已移出窗口时，标明窗口变化。只有一版时暂不判断趋势。需要全天修订过程时改查 view="full"。较早判断时刻的复盘使用完整历史，并剔除判断时刻之后抓到的版本。
>
> 按问题追加查询：跨模型比较用 get_nwp_model_peaks，实时源 unconfigured 时单列归档的时间和峰值；需要 Tomorrow.io 15 分钟预报或美国 HRRR 时查 get_nwp_peak_outlook。各工具缺失、失败或过期时保留状态。
>
> 调用 get_nwp_peak_outlook 时按城市当地日期和当地时间逐项报告和风、Tomorrow.io 1 小时、Tomorrow.io 15 分钟，以及美国城市的 NOAA HRRR：覆盖起止、当天可见预报峰值、现在之后峰值。Tomorrow.io 两种粒度是同一提供商的两条曲线，不是两票。15 分钟预报通常只覆盖未来约 6 小时，其峰值不能代表全天。若峰值落在覆盖边界，或各来源峰值相差较大，标记为不确定并扩大观察范围；不要强行取平均时刻。
>
> 取得 outlook 后，用 `remainingPeakRangeLocal` 作为复查范围，并检查 `excludedBoundaryPeakModels`；覆盖末端的峰值不能用来缩窄或提前全天观察范围。结合最新 METAR 的报告时间、当日已观测最高温和后续出报节奏，判断是否仍可能创新高。若峰值已过、资料过期、模型互相冲突或关键来源缺失，说明需要等待哪一次新预报或实况。模型发布时间不可验证，`checkedAt` 只表示本次读取时间。
>
> NWP 只回答“什么时候重点观察”和“最高温档位可能如何变化”。真正考虑交易时，另查完整市场档位、真实可成交报价及深度、市场规则和风险限制。Gamma 显示价与历史回测代理收益不是可成交利润。仅凭 NWP 峰值、价格阈值或回测最优格子不得下单；输出 `watch`、`insufficient_data` 或 `review_trade`，并给出下一次复查的城市当地时间及理由。

建议机器可读结论：`cityId`、`marketDate`、`timezone`、`sourcePeaks`、`watchWindowLocal`、`observedHighC`、`missingSources`、`conflicts`、`nextReviewLocal`、`decision`、`reason`。`review_trade` 表示进入独立的盘口和风控检查，不能直接调用交易工具。
