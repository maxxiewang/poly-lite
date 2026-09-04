# FACT v1 科学阈值工作流接入记录

准入状态：**`SHADOW_ONLY`。Station Profile、公共科学阈值链、HTTP入口、审计页和
离线失败门槛已接入；真实航空、Meteosat和市场来源已完成只读探测。付费模型链、
无前视增量效果和生产范围尚未验收。**

## 任务与结算口径

- 机场：FACT，开普敦国际机场；时区`Africa/Johannesburg`，全年UTC+2。
- 事件：FACT本站当地日有效METAR/SPECI最高整数摄氏度是否严格超过阈值；例如
  `>20℃`要求至少一次有效报文达到21℃。
- 2026-09-04实时核验的开普敦市场明确采用NOAA Cape Town International Airport
  `FACT`时间序列；2026年7至8月的较早市场使用Weather Underground的FACT
  `Daily Observations`。两者都明确指向FACT，但市场来源变更必须逐轮归档，不能只按
  城市名称推断结算站。
- 站点策略为`fact-v1`，复用公共Investigator、冻结CaseFile、双侧研究、Threshold
  Manager、Python发布门槛和SQLite审计；没有FACT专属Agent或工作流。

市场样例：

- [2026-09-04事件](https://polymarket.com/event/highest-temperature-in-cape-town-on-september-4-2026)
- [较早Weather Underground结算样例](https://polymarket.com/event/highest-temperature-in-cape-town-on-july-22-2026)

## 身份、资料与来源

2026-09-04完成以下研究和只读核验：

- [南非民航局AIP](https://www.caa.co.za/industry-information/aip-amendments/)把Cape Town
  International列为`FACT`；仓库和市场坐标均对应同一机场，而非开普敦市中心站。
- 仓库现有2016至2025年FACT METAR/SPECI共115,406条、3,630个当地日，原始报文与
  IEM温度一致率99.999%。计划整点完整度97.642%，温度可用率99.983%；两项低于
  仓库严格研究门槛，且2025年1月26日至2月19日存在约24天归档缺口，详见
  [原始资料审计](../../../ml/artifacts/stations/fact/reports/fact_raw_audit.md)。相似日
  不得从缺口中强行召回，完整度不足必须进入适用性评价。
- 历史OGIMET TAF共17,765条；2025年8月为空，当前截点可用TX覆盖并不完整。实时
  AWC探测成功取得FACT METAR/SPECI及含TX的TAF；历史TAF缺失必须标为不可比较。
- Himawari不覆盖FACT；EUMETView实时取得Meteosat/MTG FCI的`GEO_COLOR`、`IR105`、
  `CLOUD_TYPE`和`DUST`。官方[MTG Africa服务说明](https://user.eumetsat.int/news-events/news/mtg-africa-data-service-becomes-operational)
  确认其面向非洲提供FCI资料。图像亮度不是定量短波或云温。
- 当前没有已注册的南非雷达或低层NWP场。锋面位置、离岸暖平流或海洋边界到达无法
  由本站与卫星区分时必须输出WAIT，不得把TAF预报描述成实况确认。

## 全周期画像与机制

对至少18条报告的3,611个当地日统计如下。南半球季节采用DJF夏、MAM秋、JJA冬、
SON春；统计是路径参考，不是阈值准确率：

| 季节 | 样本日 | 平均日高 | 日高首次出现中位时刻 | 15时前已达日高 |
| --- | ---: | ---: | ---: | ---: |
| 夏季 DJF | 873 | 26.1℃ | 13:00 | 95.1% |
| 秋季 MAM | 909 | 23.0℃ | 13:00 | 95.6% |
| 冬季 JJA | 919 | 17.9℃ | 13:00 | 95.1% |
| 春季 SON | 910 | 21.9℃ | 13:00 | 95.6% |

当地13时可作为全年气候峰值参考，但不能作为封顶规则。10至11时整点同温后，各季
仍有约89%至94%的样本继续刷新日高。

[南非气象局的Cape Peninsula夏季风报告](https://www.weathersa.co.za/Documents/Corporate/WeatherSmart_News_202403_03042025083916.pdf)
指出Cape Flats包含开普敦国际机场；干燥夏季在南大西洋高压与西部内陆低压槽配置下
可出现强南至东南风，且地形摩擦会改变机场附近风速。2026年
[西开普热浪说明](https://www.weathersa.co.za/Documents/Corporate/Medrel8Mar2026_Heat_Wave_09_13_March_2026_08032026125714.pdf)
则把极端增温与高层高压下沉和西海岸离岸气流联系起来。冬季需要检验冷锋、切断低压、
锋前西北风、云雨和锋后冷平流；SAWS记录显示冷锋过境可在FACT产生很强阵风。

FACT优先检查：

1. 强南至东南风、海洋边界层及低云是否真实限制升温，还是只有风大但本站仍升温；
2. 高层下沉和离岸气流是否造成暖季偏热突破及异常提前日高；
3. 冬季冷锋云雨是在限温、短暂中断，还是锋后放晴后恢复；
4. Cape Flats局地风场和山地云是否与Meteosat连续空间演变及本站风温湿响应一致；
5. Agent相对TAF TX、确定性路径和同站相似日增加了哪项可复核信息。

## 数据质量与基线风险

现有[冻结数字基线](../../../ml/FACT_STANDARD_07_17_RESULTS.md)在2025年可推理样本中宏
平均MAE约0.592℃，取整完全命中率60.49%，误差不超过1℃为89.86%；14时后只用本站
METAR已经很强。最大绝对误差14.649℃表明缺测和极端样本不能由平均值掩盖。完整
Agent必须证明方向或WAIT相对这一基线及TAF有增量。

十年档案检出4次“单报跳变至少5℃且下一报迅速反向恢复”的记录，其中包括明显可疑的
`9CAVOK`报文。它们必须进入`OBSERVATION_OR_DATA_QUALITY`假设；系统可等待修订，
但不能擅自更改已经发布的结算观测。

## 证据门槛和调用

必需组为`surface_observation`、`forecast_context`、`solar_window`和
`satellite_scene`。当TAF或本站报文提示低云、降水、强风转换、锋面或异常离岸热事件
时，Meteosat视觉语义必须成功；稳定日采用条件视觉门槛。不设置JAXA CLOT/SWR或
邻近机场温度要求。

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station FACT --threshold-c 20 --vision \
  --request-id manual-fact-20260904-gt20
```

## 准入结论与剩余验收

FACT通过`RESEARCH_CANDIDATE`并完成`SHADOW_ONLY`代码接入：身份和结算站明确，十年
资料覆盖四季，关键冷热机制有本站TAF/METAR与Meteosat可追踪信号，实时来源可用。
它尚不是`PRODUCTION_APPROVED`，原因是：

1. 未运行付费Investigator、双侧研究和Manager的真实完整任务；
2. 未按季节和多个冻结时刻完成无前视阈值评估，也未证明优于确定性与TAF基线；
3. 历史METAR/TAF有明确缺口，召回与评价必须按可用样本解释；
4. 冷锋、离岸暖平流和海洋边界时序缺少已注册低层NWP/雷达交叉验证。

下一步是在审计台按夏季强东南风、离岸热日、冬季冷锋和普通晴天分别积累shadow案例，
核对阈值单调性、WAIT质量和日终结算后，再划定可生产的季节与当地时段。
