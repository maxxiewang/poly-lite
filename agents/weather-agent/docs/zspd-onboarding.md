# ZSPD v2 科学阈值工作流接入记录

状态：**Station Profile、公共链、HTTP入口及真实航空/JAXA来源已验证；付费视觉、完整模型链和预测效果尚未验收。**

## 任务与公共架构

- 机场：ZSPD上海浦东国际机场；时区`Asia/Shanghai`；使用机场当地日期。
- 事件：本站当日有效METAR最高温是否严格超过显式摄氏度阈值；例如`>32℃`
  要求至少报告33℃。
- 站点策略：`zspd-v2`，直接使用`scientific_threshold_debate`。
- 复用公共Scientific Investigator、CaseFile V3、两个阈值研究员、Threshold Manager、
  Python发布校验和SQLite审计；没有创建上海专属编排或Agent角色。

## 身份、覆盖与来源核验

2026-09-02通过以下来源完成只读核验：

- [Aviation Weather Center ZSPD METAR/TAF](https://aviationweather.gov/data/metar/?decoded=1&ids=ZSPD&taf=1)：
  ZSPD有半小时METAR和有效TAF；结构化接口给出位置31.146、121.800及海拔4米；
- [JAXA Himawari Monitor用户指南](https://www.eorc.jaxa.jp/ptree/userguide.html)：
  ZSPD位于Himawari全圆盘及相关地球物理产品覆盖范围内；
- [浦东机场雾气候研究](https://doi.org/10.1002/met.2191)：机场紧邻东海，平流雾、
  海温—气温差、近地稳定层和湍流是沿海机场需要单独检验的机制。

ZSPD是唯一温度判断站。v2移除了其他机场METAR；海风锋和区域传播使用本站风温湿
变化及卫星/雷达空间序列判断。

## 上海证据与机制策略

ZSPD优先检查：

1. 东到东南海风及海风锋是否到达本站，并检查本站风温湿协同变化；
2. 低云、平流雾和高湿层何时消散，实际短波是否持续恢复；
3. 梅雨锋面、暖季对流、降水冷池或出流边界是否中断升温；
4. 连续SWR和Himawari区域序列能否区分持续放晴与短时云隙。

正式证据门槛包括`surface_observation`、`forecast_context`、`surface_radiation`、
`satellite_region`、`satellite_scene`和`solar_window`。标量SWR和成功视觉语义是硬门槛。CLOT继续采集并用于云
光学诊断，但不设无条件发布门槛，因为无云像元可能没有有效CLOT值。CAVOK/NSC、
单次东风或TAF风险都不能独自证明海风、晴空或本站最终最高温。

## 调用方式

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station ZSPD --threshold-c 32 --vision \
  --request-id nextjs-zspd-20260902-gt32
```

```http
POST /v1/weather/tasks
Content-Type: application/json

{
  "request_id": "nextjs-zspd-20260902-gt32",
  "station": "ZSPD",
  "threshold_c": 32
}
```

## 验收结果与缺口

- 离线验收覆盖：正式公共链四次模型角色调用、冻结CaseFile、严格GT、缺阈值前置拒绝，
  以及缺TAF、标量SWR、区域图或视觉语义时扣留YES/NO。
- 真实来源验证取得ZSPD METAR/TAF、点位SWR/CLOT和区域
  VIS/TIR/SWR；区域质量为`USABLE_WITH_FALLBACK`。
- 未调用付费视觉模型或文本模型，不能宣称完整生产模型链已经验收。
- 尚无ZSPD阈值任务的结算样本，不能宣称预测准确率已验证。
- 尚未配置上海天气雷达。卫星或TAF的对流迹象不能写成雷达已经确认降水、冷池或
  出流边界。
