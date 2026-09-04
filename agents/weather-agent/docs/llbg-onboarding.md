# LLBG v1 科学阈值工作流接入记录

准入状态：**`SHADOW_ONLY`。Station Profile、公共科学阈值链、HTTP入口、审计页和
离线失败门槛已接入；真实航空与Meteosat来源已完成只读探测。付费模型链、无前视
增量效果和生产范围尚未验收。**

## 任务与结算口径

- 机场：LLBG，特拉维夫本-古里安国际机场；时区`Asia/Jerusalem`，任务必须按该
  IANA时区处理夏令时和机场当地日期。
- 事件：LLBG本站当日有效METAR/SPECI最高整数摄氏度是否严格超过显式阈值；例如
  `>31℃`要求至少一次有效报文达到32℃。
- 已核验的[特拉维夫市场样例](https://polymarket.com/event/highest-temperature-in-tel-aviv-on-july-30-2026)
  明确使用NOAA的Ben Gurion International Airport `LLBG`整摄氏度记录，并接受次日
  首条记录发布前的修订。其他特拉维夫或以色列站点温度不得进入正式阈值证据。
- 站点策略为`llbg-v1`，复用公共Investigator、冻结CaseFile、双侧研究、Threshold
  Manager、Python发布门槛和SQLite审计；没有LLBG专属Agent或工作流。

## 身份、资料与来源

2026-09-04完成以下研究和只读核验：

- [以色列AIP](https://e-aip.azurefd.net/2025-10-02-AIRAC/html/LL_Amdt_A_2025_002_en.pdf)
  确认LLBG气象服务H24，由以色列气象局提供24小时长TAF及2小时趋势预报。
- 仓库现有2016至2025年LLBG METAR/SPECI共175,090条、3,653个完整当地日。温度
  可用率99.996%，原始报文与IEM温度一致率99.997%；计划时次完整度99.580%，低于
  99.9%严格研究门槛，详见[原始资料审计](../../../ml/artifacts/stations/llbg/reports/llbg_raw_audit.md)。
- 历史OGIMET TAF覆盖119个月，缺2025年8月；实时AWC METAR/TAF与TX可用。历史TAF
  缺失必须标为不可比较，不能解释成稳定天气。
- Himawari不覆盖LLBG；公共EUMETView适配器实时取得Meteosat/MTG FCI的
  `GEO_COLOR`、`IR105`、`CLOUD_TYPE`和`DUST`。图像亮度不是定量短波或云温。
- 当前没有已注册的以色列雷达与NWP低层场。冬季锋面、降水恢复或海风边界无法区分
  时必须降低置信度并输出WAIT，不得把TAF风险描述成雷达已经确认。

## 全周期画像与机制

[以色列气象局机场气候报告](https://ims.gov.il/themes/imst/ims/static-files/climate_airport_ben_gurion.pdf)
说明机场距地中海约16公里，夏季具有规则海陆风日变化；春季和过渡季也会受天气尺度
系统影响，5至7月清晨低云更常见，冬季降水主要与东地中海低压和锋面有关。

十年同站资料给出以下路径画像；它是气候参考，不是阈值准确率：

| 季节 | 样本日 | 平均日高 | 日高首次出现中位时刻 | 15时前已达日高 |
| --- | ---: | ---: | ---: | ---: |
| 冬季 DJF | 903 | 19.5℃ | 12:20 | 96.9% |
| 春季 MAM | 920 | 25.6℃ | 12:20 | 93.6% |
| 夏季 JJA | 920 | 31.9℃ | 12:20 | 97.1% |
| 秋季 SON | 910 | 28.8℃ | 11:50 | 99.0% |

当地12时可作为气候峰值参考，但不能作为封顶规则。10至11时出现整数平台后，各季节
仍有约91%至99%的样本继续刷新日高。必须区分海风真正到站、清晨低云消散后的追回、
干热离岸气流持续和普通取整平台。

LLBG优先检查：

1. 夏季清晨东南至南风向西南、西和西北风转换时，本站温度、露点与风速是否同步
   显示海风到站及其限温作用；
2. 春季干热离岸气流、海风延迟、沙尘与天气尺度热浪是否构成偏热突破链；
3. 清晨低云是在消散并允许追回，还是持续遮阳；
4. 冬季锋面云雨造成的是限温、短暂中断还是降水后恢复；
5. Agent相对TAF TX、确定性路径和同站相似日增加了哪项可复核信息。

## 数据质量与基线风险

现有[冻结数字基线](../../../ml/LLBG_STANDARD_07_18_RESULTS.md)在2025年测试中宏平均
MAE约0.50℃，整数完全命中率67.61%，误差不超过1℃为91.83%；14时以后单靠本站
METAR已非常强。完整Agent必须证明方向或WAIT相对该基线有增量。

十年档案中发现10次“单报跳变至少5℃且下一报立即反向恢复”的记录。最显著样本是
2025-12-19从19℃单报29℃、下一报回到20℃。这类结算观测异常无法由物理天气分析
事前预测；必须进入`OBSERVATION_OR_DATA_QUALITY`假设并等待后续报文或修订，但不能
擅自删除已发布记录。

## 证据门槛和调用

必需组为`surface_observation`、`forecast_context`、`solar_window`和
`satellite_scene`。当TAF或本站报文提示低云、沙尘、降水、对流或显著风场转换时，
Meteosat视觉语义必须成功；稳定日仍保留场景证据，但采用条件视觉门槛。不设置
JAXA CLOT/SWR或邻近机场温度要求。

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station LLBG --threshold-c 31 --vision \
  --request-id nextjs-llbg-20260904-gt31
```

## 已验证与尚未完成

- 已接入Station Profile、支持白名单、CLI/HTTP入口、审计页和Tel Aviv市场映射。
- 参数化离线验收验证本站航空与Meteosat路由、冻结CaseFile、双侧研究、Manager、
  严格GT、SQLite保存、失败补采及缺来源/风险日视觉时扣留。
- 真实来源只读探测覆盖AWC METAR/TAF/TX和Meteosat多产品图像；未调用付费模型。
- 尚未完成完整文本/视觉模型任务、阈值单调性、错误YES/NO、WAIT覆盖率，以及按季节
  和冻结时刻与强基线的无前视对照。在完成影子任务日终核验前，LLBG不得接入自动下单。
