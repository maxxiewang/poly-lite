# RKSI v1 科学阈值工作流接入记录

状态：**Station Profile、公共链、HTTP入口及真实航空/JAXA来源已验证；付费视觉、完整模型链和预测效果尚未验收。**

## 任务与公共架构

- 机场：RKSI首尔仁川国际机场；时区`Asia/Seoul`；使用机场当地日期。
- 事件：本站当日有效METAR最高温是否严格超过显式摄氏度阈值；例如`>30℃`
  要求至少报告31℃。
- 站点策略：`rksi-v1`，直接使用`scientific_threshold_debate`。
- 复用公共Scientific Investigator、CaseFile V3、两个阈值研究员、Threshold Manager、
  Python发布校验和SQLite审计；没有创建首尔专属编排或Agent角色。

## 身份、覆盖与来源核验

2026-09-03通过以下来源完成只读核验：

- [Aviation Weather Center RKSI METAR](https://aviationweather.gov/data/metar/?hours=24&ids=RKSI&tabular=1)
  与[RKSI TAF](https://aviationweather.gov/data/taf/?ids=RKSI&metar=0&taf=1)：当前站名为
  Seoul/Incheon International Airport，结构化接口给出位置37.469、126.451及海拔7米，
  METAR和TAF均可取得；
- AWC结构化站点及METAR接口：RKSS首尔/金浦、RKSM首尔及RKJK群山均有近期报文；
- [JAXA Himawari Monitor用户指南](https://www.eorc.jaxa.jp/ptree/userguide.html)：
  RKSI位于Himawari全圆盘及相关地球物理产品覆盖范围内；
- [仁川机场雾特征研究](https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART001113997)
  与[仁川机场沿海雾研究](https://yonsei.elsevierpure.com/en/publications/local-meteorological-and-synoptic-characteristics-of-fogs-formed-/)：
  仁川沿海机场需要区分沿海雾、冷海雾、暖海雾及温度—露点—风场关系；
- [仁川机场近地风研究](https://doi.org/10.1002/joc.6257)：东亚季风、海陆风及天气尺度
  斜压系统共同影响机场近地风，不能把所有风向变化都解释为海风。

邻站策略：

| 机场 | 用途 | 限制 |
| --- | --- | --- |
| RKSS首尔/金浦 | 最近的内陆机场对照，识别仁川沿海冷却和首尔城市热岛差异 | 不能替代RKSI最高温 |
| RKSM首尔 | 更内陆的温湿与风场对照，确认海风锋是否仅影响沿海 | 城市、地形和站场不同，只作区域佐证 |
| RKJK群山 | 西南侧沿海气团、锋面、云雨和季风传播背景 | 距离较远，温度不可直接外推 |

## 仁川证据与机制策略

RKSI优先检查：

1. 黄海海洋边界层、海风或海风锋是否真正到达本站；
2. RKSI与RKSS/RKSM的沿海—内陆温差是否随风温湿变化一致发展；
3. 沿海雾、冷/暖海雾和低云何时侵入或消散，实际短波是否持续恢复；
4. 夏季季风、锋面云雨、对流冷池或台风外围云系是否中断升温；
5. 秋冬大陆冷暖平流和强风混合是否覆盖局地海风信号；
6. 连续SWR、CLOT与Himawari区域序列能否区分持续放晴和短时云隙。

正式证据门槛包括`surface_observation`、`forecast_context`、`radiation_cloud`、
`surface_radiation`、`satellite_region`、`satellite_scene`、`solar_window`和
`upstream_surface_network`。标量SWR、CLOT和成功视觉语义均进入门槛；仅在点位SWR
合格、VIS/TIR新鲜且视觉高置信确认机场焦点晴空时，公共规则才允许以明确晴空替代
缺失CLOT。CAVOK/NSC、一次海向风、首尔市区温度或TAF风险均不能独自证明海风、晴空
或本站最终最高温。

## 调用方式

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station RKSI --threshold-c 30 --vision \
  --request-id nextjs-rksi-20260903-gt30
```

```http
POST /v1/weather/tasks
Content-Type: application/json

{
  "request_id": "nextjs-rksi-20260903-gt30",
  "station": "RKSI",
  "threshold_c": 30
}
```

## 验收结果与缺口

- 离线验收覆盖：正式公共链四次模型角色调用、冻结CaseFile、严格GT、缺阈值前置拒绝，
  以及缺TAF、邻站、标量SWR、区域图或视觉语义时扣留YES/NO。
- 真实来源验证取得RKSI METAR/TAF、三个邻站报文、点位SWR、区域Himawari和太阳窗口；
  本轮点位未返回有效CLOT，因此没有把缺测解释成零云量。
- 未调用付费视觉模型或文本模型，不能宣称完整生产模型链已经验收。
- 尚无RKSI阈值任务的结算样本，不能宣称预测准确率已验证。
- 尚未配置韩国天气雷达。卫星或TAF的对流迹象不能写成雷达已经确认降水、冷池或
  出流边界。
