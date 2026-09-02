我按“当前真实代码”梳理了一遍，而不是按 `agents/trading-agnet/tempDoc.md` 里的设想。现在这套“三源保守下限交易”本质上是：

> 三个来源都完整 → 取三者最低预测温度 `T` → 买 `T-1` 温度档的 NO → 通过价格、盘口排名、天气熔断和重复成交限制 → 先被动挂单，连续未成交后才可能扫单。

## 1. 三源数据从哪里来

系统每秒扫描一次所有配置了机场的城市，跳过黑名单机场，然后取城市当地“今天”的三份数据：

1. Weather.com 当日最高温预报，原始单位为 °F。
2. 当前有效的 TAF，从中提取属于目标当地日期的 `TX` 最高温。
3. 当日最新一次成功的天气模型推理结果 `predicted_tmax_c`。

具体限制是：

- 三个来源缺一不可；
- TAF 不能是 `CNL`；
- TAF 必须正处于有效期；
- TAF 中必须存在属于目标当地日期的 `TX`；
- 模型推理状态必须是 `succeeded`；
- 必须能在 Polymarket 找到目标温度对应的市场档位。

需要注意：TAF 有明确的当前有效期检查；WU 和模型只取当日最新记录，目前没有额外的“最多允许老多少分钟”限制。[三源读取代码](</D:/CODE/poly-lite/next/services/model-agreement-trader/model-agreement-trader-worker.ts:607>)

## 2. 三源如何计算信号温度

计算方法是：

```text
WU：°F 转成 °C，再四舍五入
TAF：直接使用 TX 整数温度
模型：predicted_tmax_c 四舍五入

T = min(WU取整, TAF TX, 模型取整)
目标温度 = T - 1℃
交易方向 = 买这个目标温度档的 NO
```

对应代码在 [threeWayTemperatureFloor](</D:/CODE/poly-lite/next/services/model-agreement-trader/model-agreement-trader-worker.ts:165>)。

例如：

```text
WU = 89.6°F = 32℃
TAF TX = 31℃
模型 = 31.6℃ → 32℃

T = min(32, 31, 32) = 31℃
目标 = 30℃
最终：BUY 30℃ 桶的 NO
```

如果市场用华氏温度，目标温度会先转换为华氏，再四舍五入后匹配档位。例如 `32℃ → 89.6℉ → 90℉`。[档位匹配代码](</D:/CODE/poly-lite/next/services/model-agreement-trader/model-agreement-trader-worker.ts:641>)

### “要突破多少”的准确答案

这里有三个容易混淆的“突破”：

- 温度上：只要求目标比三源保守下限低 1℃，即 `目标 = T-1`。
- 三源之间：没有“三源误差不得超过多少度”的限制，也不要求三源真正接近。
- 市场上：目标档 YES 必须排名第三或更后，即至少存在两个温度档的 YES bid 严格高于它。

所以它虽然叫“三源一致”，实际上并不要求三源数值一致。哪怕三源分别是 `25℃、30℃、24℃`，仍然会取 `T=24℃`，尝试交易 `23℃ NO`。测试也明确覆盖了这种情况。[现有测试](</D:/CODE/poly-lite/next/tests/model-agreement-trader.test.ts:74>)

## 3. 候选温度什么时候成为正式信号

计算出 `T-1` 后，还要满足以下条件，数据库里才会创建 `armed` 信号：

1. 找得到对应温度档和 YES/NO 资产。
2. 行情连接正常，报价不超过 10 秒。
3. 天气风险守门返回 `clear`。
4. 目标档 YES bid 至少有两个档位的 YES bid 比它高。
5. 可以生成合法的 NO 被动挂单价。
6. NO 挂单价必须严格满足：

```text
0.50 < NO价格 < 0.95
```

50¢ 和 95¢ 本身都不允许。

被动挂单价的计算是：

```text
正常情况：NO bid + 1¢
但不能碰到 NO ask
因此最终价格 = min(bid + 1¢, ask - 1¢)
```

如果 spread 只有 1¢，系统会继续挂在原 bid，避免 post-only 订单立即吃单。[挂单价格计算](</D:/CODE/poly-lite/next/services/model-agreement-trader/model-agreement-trader-worker.ts:995>)

### 30¢ 配置实际上没有生效

生产配置注释写着：

> 目标 NO 档上方第 1、第 2 档的 YES bid 必须同时严格大于 30¢。

也配置了：

```text
MODEL_AGREEMENT_TRADER_HIGHER_YES_MIN_BID=0.30
```

但当前代码没有读取这个变量。真实实现只是：

```text
至少两个 YES bid > 目标档 YES bid
```

并不要求那两个价格高于 30¢。[真实排名判断](</D:/CODE/poly-lite/next/services/model-agreement-trader/model-agreement-trader-worker.ts:657>)、[生产配置](</D:/CODE/poly-lite/next/.env.production:80>)

这是一个明确的“配置描述与代码行为不一致”。

## 4. 天气风险守门

信号创建前和真正提交订单前，都会检查天气风险。真正下单前还会强制刷新一次。

要返回 `clear`，大致需要：

- 最近 4 小时有属于当地今天的 METAR/SPECI；
- 没有发现异常天气；
- 没有 SPECI 冲击；
- 当前有效 TAF 没有异常天气；
- METAR 和 TAF 刷新成功。

如果数据拿不到，则返回 `unavailable`，暂停下单；发现异常天气则触发城市当日熔断。[天气风险守门](</D:/CODE/poly-lite/next/services/weather-position-fuse/weather-risk-guard.ts:35>)

这不是调用 Weather Agent，而是当前 Next.js 内部的确定性天气熔断模块。

## 5. 信号成立后，实际下单前还有哪些约束

信号状态成为 `armed` 后，会立即进入订单评估，但还必须满足：

- 实盘开关开启；
- 信号和市场没有过期；
- 距离到期至少还有 190 秒；
- 城市事件没有触发天气熔断；
- 当前 NO 资产没有触发条件熔断；
- 同一城市、同一天、同一个 NO 资产没有活动订单或已有成交；
- 同一城市、同一天没有任何其他真实成交；
- 最新 NO bid 仍有效；
- 最新挂单价格仍严格位于 `(0.50, 0.95)`；
- 订单意图能够在数据库事务中成功占用信号。

其中“同一城市当天只下一次”的真实含义是：

> 只有发生过真实成交才阻止当天再次下单，不是仅仅创建过信号或挂过零成交订单就永久锁死。

而且它不区分温度档。北京当天如果 28℃ 桶已经真实成交，即使后来信号变化到 29℃ 桶，也会拒绝再次开仓。[城市当日成交检查](</D:/CODE/poly-lite/next/database/repositories/model-agreement-trader-repository.ts:342>)

## 6. 第一次订单怎么下

满足全部条件后：

```text
BUY NO
post-only GTD
默认 5 shares
价格约为当前 NO bid + 1¢
```

最低名义金额配置为 1 美元，但由于允许的 NO 价格严格大于 50¢，5 shares 至少需要 2.50 美元，因此在这套策略中实际基本永远是 5 shares。

订单提交使用数据库事务先把信号从 `armed` 改为 `submitting`，再创建本地订单记录，以阻止同一个信号并发重复提交。[订单占用事务](</D:/CODE/poly-lite/next/database/repositories/model-agreement-trader-repository.ts:626>)

## 7. 连续不成交时怎么处理

当前并不是 AI 动态判断，而是一套固定三阶段状态机：

```text
第1张 GTD：挂 60 秒
零成交 → 撤单 → 按最新完整盘口重新定价

第2张 GTD：挂 120 秒
零成交 → 撤单 → 再次重新定价

第3张 GTD：挂 360 秒
零成交 → 判断是否允许扫单
```

第三阶段后，只有同时满足以下条件才扫当前 NO ask：

- 已完成三次零成交撤单；
- 扣除自己挂单后的真实 NO spread ≤ 10¢；
- 当前 NO ask 仍严格位于 `(0.50, 0.95)`；
- 天气守门、熔断、到期时间仍然全部通过。

所以 94¢ 并不会无条件扫：

```text
ask = 0.94，spread ≤ 0.10，其他条件正常
→ 可以扫 5 shares

ask = 0.95
→ 不允许扫

ask = 0.94，但 spread > 0.10
→ 不扫，第三张 GTD 继续留着并不断复查
```

当前主动路径是 `TAKER` 可成交限价单，不再是单纯“重试次数到了就无条件 FAK”。[三阶段管理](</D:/CODE/poly-lite/next/services/model-agreement-trader/model-agreement-trader-worker.ts:1044>)

## 8. 到底什么时候算“最后成立”

目前存在四层不同状态：

```text
三源候选成立
= 三个温度都存在，计算出 T 和 T-1

正式信号成立
= 盘口、价格、排名、天气守门全部通过，创建 armed 信号

订单成立
= 交易所返回可确认的 order ID，订单进入 live 或 filled

交易成立
= 交易所确认 filled_shares > 0，信号进入 executed
```

即使只成交了一部分，也会认定交易已经成立，并停止继续挂单或加仓，避免重复暴露。

如果交易所订单状态无法确认、撤单无法确认、进程在提交期间崩溃，系统会 fail closed，停止自动重试并等待对账或人工确认。前面标注的边界正体现在这里：数据库幂等、订单恢复、成交和持仓真相由 Next.js、SQLite 和交易所对账承担，而不是由 Agent SDK 提供。:codex-annotation{index="1"}

一句话总结当前策略：

> 三源并不需要彼此接近；它只取最低值 `T`，选择 `T-1` 桶买 NO。正式信号需要目标 YES 排名第三以后且 NO 可挂价在 50–95¢ 之间；真实下单还要通过天气、重复暴露和城市当日成交限制；之后按 60/120/360 秒机械改价，满足三次零成交和 spread≤10¢ 后才允许扫 ask。