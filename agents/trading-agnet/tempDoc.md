原来的想法设计是next.js中的信号自己挖掘，产生信号后，通过天气Agent里面调用一下看看是否支持，如果支持的话就正常下单。包括很多熔断逻辑也是，也能过天气Agent调用一下看看，要不要甩了仓位。原来的业务困扰是，熔断太死板，就是靠我自己一点点的调试，有的时候不成交就自己FAK去扫单成交，像是原来94 直接扫对面的，这种还扫它干嘛，不如不交易或是90FTD在那挂着，当然这里面要动态去查看盘口异动情况等。这只是其中一个例子，这样维护起来非常麻烦。

所以我就想如果做一个ai-agent用来trade，会不会有像人一样的灵活。

对，这个例子正是 Trading Agent 最有价值的地方。

你想要的不是一个“信号审核 Agent”，而是一个真正管理交易生命周期的 Agent：

> 从发现信号开始，一直到是否入场、怎么挂单、是否追价、什么时候放弃、持仓是否继续成立、如何退出，都由它根据当前环境动态判断。

### 它应该怎样接入

保留 Next.js 现有的信号挖掘：

```text
Next.js 挖掘出候选信号
          ↓
创建一个 TradeCase
          ↓
Trading Agent 接管
```

Trading Agent 可以使用这些工具：

- 查询当前盘口和近期盘口变化；
- 查询挂单、成交和持仓；
- 调用 Weather Agent，询问天气是否支持原交易论点；
- 挂被动单；
- 改价或撤单；
- 主动成交；
- 放弃交易；
- 对持仓执行退出。

Weather Agent 此时是 Trading Agent 的一个专业顾问，而不是交易逻辑的容器。

### 你的 94¢ 例子

原来的固定逻辑可能是：

```text
90¢ 挂单未成交
→ 等待
→ 再挂
→ 达到次数
→ FAK 扫到 94¢
```

它并没有重新考虑：

- 94¢ 时只剩多少理论收益；
- 原信号的优势是否还能覆盖手续费和风险；
- 盘口为什么突然从 90 走到 94；
- 是真实信息进入市场，还是短期流动性不足；
- 距离结算还有多久；
- 不成交是否反而是最好的结果。

Trading Agent 每次重新观察后，可以选择：

```text
KEEP_PASSIVE       继续在 90¢ 等
REPRICE_PASSIVE    调整到 91¢
CANCEL_ENTRY       价格已经没有优势，放弃
ENTER_AGGRESSIVE   时间紧迫且优势仍明显，主动成交
WAIT               盘口异动原因不明，暂不行动
```

所以它不会因为“已经重试三次”就机械地 FAK。它可以判断：

> 94¢ 的预期收益已经不足，不交易优于为了成交而成交。

这就是你说的“像人一样灵活”。

### Trading Agent 应该持续维护一份交易论点

每个信号对应一个持续存在的 `TradeCase`：

```json
{
  "signal": "三源天气预测共同不支持目标温度档",
  "entry_thesis": "目标档概率明显低于市场隐含概率",
  "weather_support": "SUPPORTED",
  "desired_entry": "0.90",
  "current_market": "0.94",
  "position": null,
  "status": "WAITING_FOR_ENTRY"
}
```

每次出现重要事件就唤醒它：

- 盘口明显变化；
- 挂单超过一定时间；
- 成交或部分成交；
- 新的 METAR、SPECI、TAF；
- Weather Agent 结论变化；
- 距离市场结束进入新的时间阶段。

它读取完整 TradeCase，再决定下一步，而不是执行预先写死的升级路径。

### 仍然保留很薄的安全限制

Agent 可以灵活，但订单工具应该拒绝明显危险的请求：

- 超过最大仓位；
- 重复下单；
- 使用过期盘口；
- 订单或持仓状态未确认；
- 已触发全局停止；
- Agent 输出格式不合法。

除此之外，不必再把“第几次挂单应该加几分钱”“第几次必须 FAK”写死。

官方 OpenAI 文档对高影响操作也建议在工具调用后进行验证；所以 Agent 可以决定订单策略，但成交、挂单和持仓必须由交易所数据复核。[官方 OpenAI 文档](https://developers.openai.com/api/docs/guides/latest-model?model=gpt-5.2)

最终关系应该是：

```text
Next.js：发现机会、提供市场工具、可靠执行
Trading Agent：像交易员一样管理 TradeCase
Weather Agent：提供独立天气意见
```

因此答案是：**可以获得比当前规则明显更接近人的灵活性。** 真正应该被 Trading Agent 替代的，是当前“挂几次后自动追价、自动 FAK”的入场下单状态机；底层下单和对账代码则继续保留。持仓熔断不属于下单域：它是对已有持仓是否退出的独立决策，下单执行仍由 Next.js 负责；是否真实熔断可在确定性触发之上引入 LLM 裁决（例如 SPECI 冲击），与天气信号判断流程解耦。



可以，而且应该交互。只是不要让两个 Agent 随意聊天，而要通过结构化任务交互。

主要有两种方式：

```text
Trading Agent 主动询问 Weather Agent
```

例如准备入场、盘口异动或考虑熔断时：

```json
{
  "station": "ZBAA",
  "local_date": "2026-09-02",
  "threshold_c": 35,
  "as_of": "2026-09-02T06:30:00Z",
  "question": "当前证据是否仍支持最高温不超过35℃？"
}
```

Weather Agent 返回：

```json
{
  "decision": "NO",
  "confidence": "MEDIUM",
  "reason": "升温速度已经放缓，但午后云量仍存在不确定性",
  "evidence_ids": ["metar-123", "satellite-456"],
  "request_id": "weather-check-789"
}
```

Trading Agent 再结合盘口、持仓和剩余时间决定：

```text
继续挂单 / 改价 / 放弃 / 持有 / 退出
```

另一种是 Weather Agent 主动发布变化：

```text
Weather Agent 产生新的正式结论
            ↓
weather_decision_updated 事件
            ↓
唤醒相关 Trading Agent
            ↓
重新检查持仓论点
```

例如天气从“不超过”变成 `WAIT`，Trading Agent 不一定马上平仓；它会结合价格和风险判断。如果天气明确变成“超过”，则可能取消入场或退出持仓。

需要保持一个重要边界：

- Trading Agent 可以读取 Weather Agent 的结论；
- Weather Agent 不读取盘口、仓位或盈亏；
- Trading Agent 不能要求 Weather Agent 为某个持仓“证明”想要的结果；
- 每次交互都记录任务、冻结时间、策略版本和结果。

所以关系更像：

```text
Trading Agent = 主交易员
Weather Agent = 独立天气研究员
Next.js = 券商与执行平台
```

技术上可以把 Weather Agent 暴露为 Trading Agent 的一个工具，例如：

```python
check_weather_support(...)
reanalyze_threshold(...)
get_latest_weather_decision(...)
```

这样 Trading Agent 既有自主性，又不会污染 Weather Agent 的独立天气判断。

======================================================
需要注意的一点（顺带修复，非本次范围）
src/weather_agent/replay.py:361 存在一处未提交的、进行中的笔误：def replay_frozen_forecasts( 被误写成了 class DistributionReplayScore(BaseModel):，导致全部测试无法收集。我把它恢复为 def replay_frozen_forecasts( 才得以运行测试——请确认这与你手上正在进行的 analog-shadow-verification 工作一致。
当前状态对应交付口径：配置完成 / 离线链路验证；真实 GOES/航空/雷达来源、付费视觉与完整模型链、阈值命中/弃权/翻转评价尚未完成。