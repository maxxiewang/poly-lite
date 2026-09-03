# ZSQD v1 科学阈值工作流接入记录

状态：**Station Profile、公共链、HTTP入口及真实航空/JAXA来源已验证；付费视觉、完整模型链和预测效果尚未验收。**

## 任务与公共架构

- 机场：ZSQD青岛胶东国际机场；时区`Asia/Shanghai`；使用机场当地日期。
- 事件：本站当日有效METAR最高温是否严格超过显式摄氏度阈值；例如`>30℃`
  要求至少报告31℃。
- 站点策略：`zsqd-v1`，直接使用`scientific_threshold_debate`。
- 复用公共Scientific Investigator、CaseFile V3、两个阈值研究员、Threshold Manager、
  Python发布校验和SQLite审计；没有创建青岛专属编排或Agent角色。

## 身份、站址断点与来源核验

2026-09-02至2026-09-03通过以下来源完成只读核验：

- [Aviation Weather Center ZSQD METAR/TAF](https://aviationweather.gov/data/metar/?decoded=1&ids=ZSQD&taf=1)：
  当前站名为Qingdao/Jiaodong Airport，结构化接口给出位置36.362、120.087及海拔2米；
  METAR和TAF均可取得；
- [中国民航局2021年机场生产统计公报](https://www.caac.gov.cn/PHONE/XXGK_17/XXGK/TJSJ/202203/t20220322_212478.html)
  与[胶东机场启用公告](https://hd.caac.gov.cn/HD_DQYW/202108/t20210812_208847.html)：
  青岛机场于2021-08-12由流亭转场至胶东；
- [JAXA Himawari Monitor用户指南](https://www.eorc.jaxa.jp/ptree/userguide.html)：
  ZSQD位于Himawari全圆盘及相关地球物理产品覆盖范围内；
- [青岛流亭机场平流雾研究](https://doi.org/10.3390/atmos14081310)：青岛沿海雾受
  盛行风、边界层结构和海陆气相互作用影响。该研究来自旧流亭站，只作为区域机制
  先验，不作为胶东机场本站历史基线。

`ZSQD`站号跨越两个不同观测场。所有历史训练、相似日选择和效果评价必须以
2021-08-12为站址断点；该日期前的数据不能与胶东机场序列直接拼接或计算统一基线。

邻站策略：

| 机场 | 用途 | 限制 |
| --- | --- | --- |
| ZSYT烟台蓬莱 | 半岛东北侧沿海气团、低云雾及边界传播背景 | 与青岛海岸方向和下垫面不同，不能替代ZSQD最高温 |
| ZSJN济南遥墙 | 山东内陆暖干气团、锋面和内陆升温路径对照 | 距离较远，不能直接外推本站温度 |
| ZYTL大连周水子 | 北到东北方向海上气团与区域系统佐证 | 跨海且纬度更高，只作方向性背景 |

邻站是否在单轮中返回近期METAR取决于上游报文可用性；缺失必须留作证据缺口，不能
静默改用城市地面站或把气候先验当作实况。

## 青岛证据与机制策略

ZSQD优先检查：

1. 黄海方向冷湿平流、海风或海风锋是否真正到达本站；
2. 海雾、低层层云和高湿层何时侵入或消散，实际短波是否持续恢复；
3. 西到西北大陆气流和边界层混合是否提供增强升温条件；
4. 锋面云雨、暖季对流、降水冷池或出流边界是否中断升温；
5. 连续SWR、CLOT与Himawari区域序列能否区分持续放晴和短时云隙；
6. 当前资料是否错误混入旧流亭站历史。

正式证据门槛包括`surface_observation`、`forecast_context`、`radiation_cloud`、
`surface_radiation`、`satellite_region`、`satellite_scene`、`solar_window`和
`upstream_surface_network`。标量SWR、CLOT和成功视觉语义均进入门槛；仅在点位SWR
合格、VIS/TIR新鲜且视觉高置信确认机场焦点晴空时，公共规则才允许以明确晴空替代
缺失CLOT。CAVOK/NSC、一次东风、邻站温度或TAF风险均不能单独证明海风、晴空或最终
最高温。

## 调用方式

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station ZSQD --threshold-c 30 --vision \
  --request-id nextjs-zsqd-20260903-gt30
```

```http
POST /v1/weather/tasks
Content-Type: application/json

{
  "request_id": "nextjs-zsqd-20260903-gt30",
  "station": "ZSQD",
  "threshold_c": 30
}
```

## 验收结果与缺口

- 离线验收覆盖：正式公共链四次模型角色调用、冻结CaseFile、严格GT、缺阈值前置拒绝，
  以及缺TAF、邻站、标量SWR、区域图或视觉语义时扣留YES/NO。
- 真实来源验证取得ZSQD METAR/TAF、邻站网络、点位SWR、区域Himawari和太阳窗口；
  本轮晴空像元未返回有效CLOT，因此没有把缺测解释成零云量。
- 未调用付费视觉模型或文本模型，不能宣称完整生产模型链已经验收。
- 尚无ZSQD阈值任务的结算样本，不能宣称预测准确率已验证。
- 尚未配置青岛天气雷达。卫星或TAF的对流迹象不能写成雷达已经确认降水、冷池或
  出流边界。
