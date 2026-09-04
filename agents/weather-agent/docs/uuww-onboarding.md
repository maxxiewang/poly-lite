# UUWW v1 科学阈值工作流接入记录

准入状态：**`SHADOW_ONLY`。Station Profile、公共科学阈值链、HTTP入口、审计页和
离线失败门槛已接入；真实航空与Meteosat来源已完成只读探测。冬季平流关键证据、
完整付费模型链及无前视增量效果尚未验收。**

## 任务与结算口径

- 机场：UUWW，莫斯科伏努科沃国际机场；时区`Europe/Moscow`，全年UTC+3；任务使用
  机场当地日期。
- 事件：UUWW本站当日有效METAR/SPECI最高整数摄氏度是否严格超过显式阈值；例如
  `>20℃`要求至少一次有效报文达到21℃。
- 已核验的[莫斯科市场样例](https://polymarket.com/event/highest-temperature-in-moscow-on-july-28-2026/highest-temperature-in-moscow-on-july-28-2026-28c)
  把结算来源明确指向NOAA的Vnukovo International Airport `UUWW`。其他莫斯科机场、
  市区站和天气应用显示值不得进入正式阈值证据；每个具体
  市场仍应把当期`resolutionSource`与站点写入审计。
- 站点策略为`uuww-v1`，复用`scientific_threshold_debate`、公共Investigator、冻结
  CaseFile、超过/不超过双侧研究、Threshold Manager、Python发布门槛和SQLite审计；
  没有莫斯科专属Agent或编排服务。

## 身份、资料与来源核验

2026-09-04完成以下研究和只读核验：

- [ICAO EUR eANP Vol II](https://www.icao.int/sites/default/files/EURNAT/Documents/EUR%20and%20Nat%20Docs/EUR%20Documents/_eANP%20EUR%20Doc7754/Doc-7754-EUR-eANP-Vol-II_October-2025.pdf)
  把UUWW列为提供METAR/SPECI与TAF的国际机场；站点配置使用
  55.5915N、37.2615E、标高209米和`Europe/Moscow`。
- 仓库现有UUWW 2016至2025年METAR/SPECI档案共180,098条记录；温度字段可用率
  99.998%，原始报文温度与IEM解析值一致率100%。按研究定义的计划观测完整度为
  99.159%，有1,474个计划时次缺失，最大间隙630分钟，因此原始资料严格审计仍为
  `FAIL`，不能隐去缺测或把它描述成完整无缺；详见
  [UUWW原始资料审计](../../../ml/artifacts/stations/uuww/reports/uuww_raw_audit.md)。
- Aviation Weather Center实时接口可取得UUWW METAR与TAF。Weather Agent按`as_of`
  归档原始JSON和报文，并只将冻结时刻前可用的记录写入本轮Evidence。
- Himawari不覆盖莫斯科；UUWW路由到EUMETSAT EUMETView的Meteosat/MTG FCI
  Geo Colour、IR10.5、Cloud Type与Dust图像。只读探测已返回有效PNG；渲染亮度不是
  定量辐射或校准云温，只有成功视觉语义才能引用具体云场解释。
- 当前未配置俄罗斯雷达、独立积雪深度以及NWP低层温度和平流场。这些来源不得由模型
  猜测；其缺失在冬季锋面或日落后临界任务中必须降低可预测性，无法区分时输出WAIT。

## 全周期画像与机制约束

2016至2025年资料包含3,653个完整当地日。下表是季节画像，不是阈值准确率，也不能
被当作当天最高温预测：

| 季节 | 样本日 | 日最高温中位值 | 日高中位时刻 | 15时前已达日高 | 18时后刷新日高 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 冬季 DJF | 903 | -2.8℃ | 12:30 | 77.5% | 14.1% |
| 春季 MAM | 920 | 10.9℃ | 14:00 | 71.1% | 1.5% |
| 夏季 JJA | 920 | 23.4℃ | 14:00 | 72.5% | 0.9% |
| 秋季 SON | 910 | 9.5℃ | 13:00 | 85.5% | 5.7% |

因此`uuww-v1`不配置单一全年峰值时刻。春夏主要研究太阳加热、云幕和对流中断；冬季
必须同时研究暖平流、锋面时序和云层保温。剩余太阳窗口只描述太阳能条件，不能代表
冬季剩余温度变化窗口，日落也不能自动判定封顶。

10至11时出现整数同温平台后，四季后续刷新日高仍然常见；13至14时平台后，夏季仍有
约69%的样本继续刷新。平台是需要解释的现象，不是“不再升温”的结论。

UUWW优先检查：

1. 当前季节下，主导窗口是太阳升温还是天气尺度暖/冷平流；
2. 本站风向、风速、温度和露点是否共同显示锋面或气团转换，而不是只看单一风向；
3. Meteosat连续云场显示的层云、锋面云带、低云雾或暖季对流是在侵入、维持还是消散；
4. 积雪、低太阳高度和融雪是否可能限制地表感热，但在没有独立积雪资料时保留缺口；
5. 当日TAF和同季节、同冻结时刻的本站相似日是否一致，以及Agent相对强TAF/确定性
   基线到底增加了哪项可复核信息。

## 证据门槛和调用

必需组为`surface_observation`、`forecast_context`、`solar_window`和
`satellite_scene`。Meteosat场景是必需事实；当TAF或本站报文出现云雨、对流、锋面或
边界风险时，视觉语义必须成功。稳定日可保留条件视觉策略，但不得把没有视觉识别的
渲染图当作已确认云型。

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station UUWW --threshold-c 20 --vision \
  --request-id nextjs-uuww-20260904-gt20
```

```http
POST /v1/weather/tasks
Content-Type: application/json

{
  "request_id": "nextjs-uuww-20260904-gt20",
  "station": "UUWW",
  "threshold_c": 20
}
```

## 已验证与尚未完成

- 已接入Station Profile、支持白名单、CLI/HTTP入口、Weather Agent审计页选项和
  Moscow市场城市映射。
- 参数化离线验收从正式CLI工厂启动UUWW，验证航空与Meteosat路由、冻结CaseFile、
  双侧研究、Manager、严格GT、SQLite保存、失败后补采及缺来源/风险日视觉时扣留。
- 真实来源只读探测覆盖AWC METAR/TAF和Meteosat多产品PNG；没有调用付费文本或视觉
  模型，不宣称模型端点已经验收。
- 现有历史资料证明UUWW存在显著季节路径，并已有较强的
  [冻结数字基线](../../../ml/UUWW_STANDARD_07_23_RESULTS.md)；尚未证明完整
  Agent能稳定优于已实现状态、确定性路径或TAF基线，也未完成WAIT覆盖率、错误YES/NO、
  阈值单调性和冬季日落后暖平流案例评价。
- 原始档案计划观测完整度未达到99.9%研究门槛，冬季又缺少NWP平流与独立积雪来源。
  在这些缺口关闭、影子任务完成同口径日终核验前，UUWW保持`SHADOW_ONLY`，不得直接
  接入自动下单。
