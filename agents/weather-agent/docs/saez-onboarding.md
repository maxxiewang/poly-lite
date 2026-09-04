# SAEZ v1 科学阈值工作流接入记录

准入状态：**`SHADOW_ONLY`。SAEZ 已通过 `RESEARCH_CANDIDATE` 审查，Station Profile、
公共科学阈值链、HTTP 入口、审计页和市场解析已接入；真实航空、GOES-East 和市场来源
已完成只读探测，文本与视觉模型能力探针均成功。一次真实完整任务已跑通到审计落库，
但因该轮GOES场景连续两次获取失败而按协议输出`WAIT`；恢复探测成功后重跑，
Investigator又因两次无效结构化JSON而失败。来源与模型稳定性、端到端时延、无前视
增量效果和生产范围尚未验收。**

## 任务与结算口径

- 机场：SAEZ，Ministro Pistarini International Airport（Ezeiza）；时区
  `America/Argentina/Buenos_Aires`。研究区间采用UTC-3。
- 事件：SAEZ本站当地日有效METAR/SPECI最高整数摄氏度是否严格超过阈值；例如
  `>17℃`要求至少一次有效报文达到18℃。
- [2026-09-04布宜诺斯艾利斯市场](https://polymarket.com/event/highest-temperature-in-buenos-aires-on-september-4-2026)
  明确采用NOAA `site=saez`时间序列、整摄氏度档位，并在次日首条记录前接受修订；
  Weather Underground仅为规则指定的缺测回退。市场来源及修订窗口必须逐轮归档。
- 站点策略为`saez-v1`，复用公共Investigator、冻结CaseFile、双侧研究、Threshold
  Manager、Python发布门槛和SQLite审计；没有SAEZ专属Agent或工作流。

## 身份、资料与来源

2026-09-04完成以下研究和只读核验：

- [阿根廷ANAC AIP](https://ais.anac.gov.ar/descarga/aip-5f5ab8fcd7204)将`SAEZ`列为
  Ezeiza / Ministro Pistarini；[JMA ClimatView](https://www.data.jma.go.jp/tcc/tcc/products/climate/climatview/graph_mkhtml_nrm.php?e=6&k=0&m=1&n=87576&r=0&s=1&y=2026)
  记录Ezeiza Aero站号87576、约20米海拔及对应坐标。市中心和Aeroparque温度不得
  进入SAEZ阈值证据。
- 通过仓库IEM采集器只读查询2016至2025年，共取得87,194条例行报告、9,393条SPECI；
  3,653个当地日均有温度，3,610天至少有22条例行温度报告。当前提交包含冻结模型
  评估，但配置引用的原始CSV、原始审计和处理manifest未在工作区中，不能把本次侦察
  当作可复现的生产资料审计。
- 历史OGIMET TAF在2025年8月为空；缺失月被保留并使用因果回退，详见
  [SAEZ冻结数字基线](../../../ml/SAEZ_STANDARD_07_18_RESULTS.md)。实时AWC探测成功
  取得SAEZ METAR及含TX的TAF；COR、AMD和SPECI状态必须保留。
- [NOAA GOES-19](https://goes-r.noaa.gov/)覆盖南美。正式`fetch`和
  `satellite-fetch`已取得SAEZ周边GeoColor、ABI Band 13和水汽序列，归档不可变
  raster ID、源URL、原图、标注图和SHA-256。随后真实完整任务中的GOES预取及有界
  重试均失败；约11分钟后的同一正式`GOES+vision`入口恢复成功，取得5帧且语义状态为
  `SUCCEEDED`。这表明来源存在间歇性故障，尚不能据单次成功判定生产稳定。图像亮度
  不是定量地面短波。
- [阿根廷SMN技术报告](https://repositorio.smn.gob.ar/handle/20.500.12160/1853)确认
  RMA2双偏振C波段雷达位于Ezeiza；当前代码没有SMN/SINARAME雷达适配器，因此不配置
  `radar_site`，也不会借用美国NWS雷达。对流、降水或边界无法由本站与卫星区分时
  必须输出WAIT。

## 全周期画像与机制

2016至2025年当地日观测侦察如下。南半球季节采用DJF夏、MAM秋、JJA冬、SON春；
统计仅描述路径，不是阈值准确率：

| 季节 | 样本日 | 平均观测日高 | 日高首次出现中位时刻 | 15时前已达日高 |
| --- | ---: | ---: | ---: | ---: |
| 夏季 DJF | 903 | 29.58℃ | 15:00 | 69.1% |
| 秋季 MAM | 920 | 22.53℃ | 14:00 | 84.2% |
| 冬季 JJA | 920 | 16.14℃ | 14:00 | 84.3% |
| 春季 SON | 910 | 22.73℃ | 14:00 | 81.8% |

9月300个样本日的平均观测日高为19.56℃，日高首次出现中位时刻为14:00，83.3%的
样本在15:00前达到日高。夏季峰值时刻明显不同，因此`saez-v1`不配置一个全年固定的
`expected_peak_local_hour_median`；正式分析使用当季路径和实时太阳窗口。

[Río de la Plata海风研究](https://doi.org/10.1007/s10546-020-00548-3)使用Ezeiza
地面观测、探空和卫星图像研究区域海风锋，说明“SAEZ无海陆风干扰”不能作为永久事实。
SAEZ优先检验：

1. 正常太阳加热、边界层混合及按季节变化的剩余升温窗口；
2. Río de la Plata海风锋是否真实到站，及本站风温湿和GOES空间演变是否一致；
3. Pampero冷锋、锋后西南风与冷平流造成的偏冷封顶或暂时中断；
4. Sudestada型冷湿气流、低云和降水造成的持续限温；
5. 低云雾消散、降水或冷池后恢复是否仍能刷新日高；
6. Agent相对TAF TX、确定性路径和同站相似日增加了哪项可复核信息。

## 数据质量与基线风险

现有2025冻结数字基线覆盖当地07至18时、364个可测试日期。生产路线宏平均MAE约
0.715℃，4,368条时次×日期预测的整摄氏度完全命中率55.63%，误差不超过1℃为
84.84%，最大绝对误差9.751℃。15时已有83.0%的样本日高出现，18时达到99.5%，
因此15时后的低MAE不能当成有业务价值的事前增量。

2025年8月TAF整月缺失使早时次融合明显恶化，是必须单独审查的供应商缺测案例。
完整Weather Agent仍须在严格阈值任务上比较已实现状态、确定性路径、TAF和数字模型，
分别报告错误YES、错误NO、WAIT、方向准确率—覆盖率及阈值单调性。

## 证据门槛和调用

必需组为`surface_observation`、`forecast_context`、`solar_window`和
`satellite_scene`。当TAF或本站报文提示低云、降水、对流、强风或变化窗口时，
GOES视觉语义必须成功；稳定日采用条件视觉门槛。不设置JAXA CLOT/SWR、美国NWS雷达
或邻近机场温度要求。

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station SAEZ --threshold-c 17 --vision \
  --request-id manual-saez-20260904-gt17
```

## 准入结论与剩余验收

SAEZ已完成`SHADOW_ONLY`代码接入，但尚不是`PRODUCTION_APPROVED`：

2026-09-04以`SAEZ`、当地日2026-09-04、严格`>17℃`、`--vision`和独立审计库执行
真实完整任务`saez-production-admission-20260904-gt17`。文本与视觉能力探针先行成功；
任务运行约485秒，其中Scientific Investigator约313秒、阈值辩论约152秒。公共链、
双侧研究、Manager、Python校验和审计事务均完成。内部天气方向为
`DOES_NOT_EXCEED_THRESHOLD`，但GOES场景初次请求及有界重试均失败，发布门槛记录
`MISSING_REQUIREMENT:satellite_scene`，对外结果正确降为`WAIT`、置信度`LOW`，建议
600秒后重试。本例证明了缺证据禁发机制，没有证明来源可用性或预测效果已经合格。

GOES恢复后，以新request ID重跑同一任务。初始证据约13秒完成，GOES与视觉预取约
32秒完成；Scientific Investigator运行约341秒后因`ModelBehaviorError: Invalid JSON`
失败。配置已经对该错误执行最多两次有界重试，因此不能靠再包一层无限重试掩盖模型
端点的结构化输出不稳定。本例按`scientific_investigation`失败阶段进入失败审计，不产生
可发布天气方向。

仍缺少以下生产验收证据：

1. 尚未按季节、天气型和07至14时多个冻结时刻完成无前视严格阈值评估；当前当地日
   尚未结算，不能提前填入最终日高或把同日任务当作已结算样本；
2. 尚未在评估前约定错误YES、错误NO、WAIT和覆盖率的业务成本与准入线，也未证明
   完整Agent相对已实现状态、确定性路径、TAF和现有数字模型有稳定增量；
3. GOES正式任务出现间歇性失败；模型重跑又在约341秒后因两次无效JSON失败。已完成
   任务总时延约8.1分钟，尚未形成分位数与超时预算证据；必须用多轮shadow任务量化
   来源成功率、重试恢复率、结构化输出成功率和各阶段任务时延；
4. 历史TAF存在明确缺口，冻结模型配置引用的原始观测CSV、原始审计和处理manifest
   未随当前工作区提供，现有数字基线不能完成独立复现审计；
5. RMA2雷达和定量地面短波尚无已注册实时适配器。若生产范围包含卫星无法区分的
   对流、降水或边界案例，这两项是证据缺口；若排除这些天气型，必须写入批准范围。

下一步是在审计台按普通晴天、海风候选、Pampero、Sudestada、低云雾和对流/降水日
积累shadow案例并录入同口径日终结算，先冻结准入成本和阈值，再按同一批案例比较
四类基线、准确率—覆盖率、错误YES/NO和阈值单调性，最后人工划定可生产的季节、
时点、阈值与排除天气型范围。在这些证据完成前不得把状态改为
`PRODUCTION_APPROVED`。
