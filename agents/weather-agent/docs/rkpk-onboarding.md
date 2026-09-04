# RKPK v1 科学阈值工作流接入记录

准入状态：**`SHADOW_ONLY`。Station Profile、公共科学阈值链、HTTP入口和离线失败门槛已接入；真实航空/JAXA来源已完成只读探测。付费视觉、完整模型链、无前视效果和生产范围尚未验收。**

## 任务与结算口径

- 机场：RKPK，釜山/金海国际机场；时区`Asia/Seoul`；任务使用机场当地日期。
- 事件：本站当日有效METAR/SPECI最高整数摄氏度是否严格超过显式阈值；例如
  `>30℃`要求至少一次有效报文达到31℃。
- Weather Underground当前把釜山机场站标为`Gimhae Intl Airport (RKPK)`；本次按用户
  确认接受釜山任务与RKPK观测站的映射。具体市场若另有结算条款，仍须把当期
  `resolutionSource`和站点保存进审计，不能只凭城市名称推断。
- 站点策略：`rkpk-v1`，复用`scientific_threshold_debate`、公共Investigator、
  CaseFile、两侧研究员、Threshold Manager、Python发布门槛和SQLite审计；没有釜山
  专属Agent或工作流。

## 身份、地形与来源核验

2026-09-04完成以下只读核验：

- [韩国AIP RKPK AD 2](https://aim.koca.go.kr/eaipPub/Package/2026-09-02-AIRAC/html/eAIP/KR-AD-2.RKPK-en-GB.html?ver=20250728)
  将机场标为`BUSAN / Gimhae International`，ARP为351050N 1285617E，机场标高4米；
  机场三面近山、南侧开口并邻海，海雾常见，季节风使冬夏常用跑道方向不同，西南侧
  低云移入时降水机会增加。
- [Weather Underground Busan](https://www.wunderground.com/weather/kr/busan)当前站点标识为
  `Gimhae Intl Airport (RKPK)`。它在业务侧是展示/结算入口，天气Agent仍归档并依据
  RKPK METAR/SPECI本身；二者职责不混写。
- Aviation Weather Center可取得RKPK METAR与TAF，站点身份和时间均由公共航空适配器
  保存；JAXA Himawari点位CLOT、SWR及区域VIS/TIR/CLOT/CLTP/SWR位于既有覆盖内。
- 实际探测中CLOT序列可用；SWR主序列曾出现空/零结果，但公共点位快照回退取得有效
  标量。此情况必须保留来源质量和回退信息，不能把零值解释为真实零辐射。
- 尚未配置韩国雷达适配器，因此雷达不是`rkpk-v1`发布必需项；模型不得把卫星或TAF
  风险描述成雷达已经确认的降水、冷池或出流边界。

## 全周期画像与机制约束

首次研究使用NOAA/NCEI 2021至2025年RKPK同站资料，共约44,006条独立温度观测、
1,688个当地日，其中1,663日达到研究定义的完整度。它支持“值得研究和影子接入”，
不等价于Agent阈值准确率。

| 季节 | 样本日 | 日最高温中位时刻 | 13时前已达日高 | 15时前已达日高 |
| --- | ---: | ---: | ---: | ---: |
| 冬季 DJF | 412 | 14:00 | 31% | 92% |
| 春季 MAM | 447 | 13:00 | 62% | 94% |
| 夏季 JJA | 448 | 13:00 | 69% | 94% |
| 秋季 SON | 356 | 13:00 | 60% | 98% |

因此`rkpk-v1`刻意不配置单一全年`expected_peak_local_hour_median`。冬季峰值相对偏晚，
暖季通常较早；实际任务必须由当地季节、太阳窗口、当日METAR路径和云辐射共同判断。

同一历史样本还显示：10至11时形成整数温度平台后，后续刷新日高在各季节仍很常见；
13至14时平台后的刷新比例明显降低。夏季约一成样本出现午间至少2℃下降后、18时前
又恢复至少2℃。所以“上午不动”和“短时掉温”都不是自动封顶信号，需查明云、降水、
冷池及后续SWR恢复。

历史符号也不是全年一致：暖季低云/降水通常限制最高温，但冬季降水日可能位于较暖
天气尺度气团。Agent必须检验竞争解释，不能使用“下雨必冷”或“海风必冷”的固定规则。

RKPK优先检查：

1. 三面地形和南侧海洋开口下，海洋边界层或地形风是否真的到达本站；
2. 海雾、低云及西南侧云系何时侵入、消散，标量SWR是否持续恢复；
3. 当前季节的典型峰值时段与剩余有效太阳窗口；
4. 夏季对流冷池造成的是暂时中断、恢复，还是不可追回的能量损失；
5. TAF TX、确定性路径与同季节相似日之间是否一致，Agent是否提供了可复核的增量信息。

## 证据门槛和调用

必需组为`surface_observation`、`forecast_context`、`radiation_cloud`、
`surface_radiation`、`satellite_region`、`satellite_scene`和`solar_window`；点位CLOT、
标量SWR、合格区域质量和成功视觉语义进入发布门槛。只有公共晴空替代条件全部满足时，
缺失CLOT才可被替代，CAVOK/NSC本身不够。

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station RKPK --threshold-c 30 --vision \
  --request-id nextjs-rkpk-20260904-gt30
```

```http
POST /v1/weather/tasks
Content-Type: application/json

{
  "request_id": "nextjs-rkpk-20260904-gt30",
  "station": "RKPK",
  "threshold_c": 30
}
```

## 已验证与尚未完成

- 已接入Station Profile、支持白名单、CLI/HTTP入口和Weather Agent审计页选项。
- 离线验收覆盖公共四角色调用、冻结CaseFile、严格GT、缺阈值前置拒绝，以及缺TAF、
  CLOT/SWR、区域图或视觉语义时扣留YES/NO。
- 真实来源只读探测覆盖METAR/TAF、JAXA点位和区域图，但尚未通过一次真实付费视觉与
  完整文本模型任务；不宣称模型端点已经生产验收。
- 多年历史证明温度路径具有季节结构，但尚未完成按冻结时刻的Agent对比基线、WAIT
  覆盖率、错误YES/NO和阈值单调性评价；不得宣称预测准确度。
- 近期TAF TX侦察表现较好，但样本集中在一个阶段且历史TAF可得性有限；它只是后续
  无前视评价的强基线，不是准入结论。
- 在积累真实影子任务并完成日终同口径核验前，RKPK保持`SHADOW_ONLY`，不得直接接入
  自动下单。
