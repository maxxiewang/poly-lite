# SBGR v2 科学阈值工作流迁入记录

状态：**代码接入与离线主链验证完成；尚未进行本次迁入的真实来源、付费模型或预测效果验证。**

## 任务与实现范围

- 机场：SBGR；时区：`America/Sao_Paulo`，使用机场当地日期。
- 事件：本站当日有效 METAR 最高温严格超过显式摄氏度阈值；例如 `>29℃` 要求报告30℃。
- 站点策略：`sbgr-v1` → `sbgr-v2`，显式设置 `scientific_threshold_debate`。
- 公共决策版本：沿用 `scientific-threshold-debate-v1`；案卷沿用 `scientific-case-file-v1`。
- 复用 `ScientificThresholdWorkflowService` 和全部公共模型角色，没有新增 SBGR 专属
  编排、Investigator、研究员或 Manager。共享修复未改变公共角色和事件口径。
- 机场坐标、历史站号、邻站和气候参数均沿用既有 v1 配置，本次未重新对外核验。
  路由核对以 [SBGR.json](../src/weather_agent/stations/SBGR.json) 和离线测试为依据，
  不将模拟供应商返回值描述为真实观测。

## 保留的城市差异

| 类别 | SBGR 工作方案 |
| --- | --- |
| 基础资料 | 本站 METAR/TAF；SBSP、SBKP、SBSJ、SBMT 邻站，邻站不能替代本站结算 |
| 卫星 | GOES-East 区域图与公共 satellite_scene；不调用 Himawari 或 Meteosat |
| NWP | 启用时使用 Open-Meteo 显式运行；不调用美国 NWS 小时点预报 |
| 雷达 | 未配置；不调用美国 KFWS 或把 TAF 风险描述为雷达实测 |
| 确定性分析 | 07时历史锚点、历史剩余升温分布、太阳窗口、METAR 特征与动态上游网络 |
| 气候机制 | 北/西北暖干内陆气流、东/东南海洋回流、午后对流与冷池、云场演变 |

必需证据仍为原策略中的本站观测、预报背景、历史基线、温度展望、太阳窗口、
实测升温状态、追回能力、上游网络和卫星场景。没有新增北京专属的 CLOT/定量 SWR
硬门槛，也没有为迁入降低 SBGR 原有证据要求。

视觉保留条件门槛：TAF、地面观测或上游网络出现对流、降水、限温云或边界风险时，
`satellite_scene` 必须语义成功且被结论引用。稳定日可以没有视觉语义，但仍需
卫星场景证据。推荐真实分析启用 `--vision`，不能用该选项代替质量验收。

## 同时修复的公共问题

1. `ThresholdQuestion` 新增可选 `current_temperature_c`，将当日最高与最新温度分开。
   从当前温度计算剩余升温；已跨越时需求为零，未知当前温度时不猜测。旧案卷缺少
   新字段仍可读取，不重写历史记录。
2. 工具返回空包、仅错误记录或缺少声明来源组时记为 `FAILED`，允许在剩余预算内
   重试。重复返回的完全相同证据不重复追加，同 ID 不同内容仍拒绝覆盖；失败记录
   与部分有效事实保留在账本中。该修复不等于已经支持所有语义失败或陈旧数据的重采。
3. `opportunity` 增加 `--threshold-c` 并显式传给公共天气入口。SBGR/ZBAA 不能省略，
   旧单分析员站仍可省略。投资分布、概率校准与执行门槛未改变，未启用交易。

## 运行方式

在 `agents/weather-agent/` 内使用已安装依赖的虚拟环境。例如 Windows：

```powershell
.\.venv\Scripts\weather-agent.exe --config config/weather-agent.local.toml analyze --station SBGR --threshold-c 29 --vision
```

Linux/macOS 使用 `.venv/bin/weather-agent`，其余参数相同。29仅为任务示例，应换成
实际要分析的阈值。命令使用实际调用时间，自动推导 SBGR 当地今天；未提供任意日期
分析或自然语言城市解析入口。

升级后，原来的 `analyze --station SBGR` 必须补 `--threshold-c`。`fetch`、`status`、
`satellite-fetch` 保持数据检查用途，无需阈值。旧 `investigate` 仍是另一条调试路径，
不应用来替代正式科学阈值任务。定时 `shadow-tick --station SBGR --threshold-c ...`
同样复用正式入口；本次没有安装定时任务。

真实验证应使用单独的本地配置，把 `weather.database` 和 `weather.artifact_directory`
指向隔离目录，并准备满足样本要求的历史数据。只有基线、必需来源和必要视觉证据
齐备时才可能得到合格信号；没有 API 凭证或历史数据时，代码迁入不会自动补齐它们。

## 离线验收结果

在现有137项测试基础上新增20项，执行 `.venv\Scripts\python.exe -m pytest -q`，
结果：**157 passed**。测试均使用临时数据库；新增完整链测试禁止真实 HTTP 请求。

- [SBGR 正式入口验收](../tests/test_sbgr_threshold_workflow.py)：实际 CLI 工厂、配置路由、
  公共 Investigator/双侧/Manager 适配器和存储保持真实，仅替换外部采集及模型响应；
  历史/太阳背景为固定夹具，METAR 升温和上游网络派生使用真实代码。
- 验证四个模型角色共用冻结事实、双方没有取数工具，案卷、假设、信号和证据均落库；
  覆盖 UTC 与 SBGR 当地日不同的情况，以及换阈值后的新一轮冻结任务。
- 验证 GOES、邻站、基线缺失及风险日视觉失败不具备阈值发布资格；稳定日保留
  原有条件视觉策略。验证虚构引用拒绝发布、缺阈值在采集和模型调用前拒绝。
- 验证 GOES 预取失败后 Investigator 可补采；[共享调查测试](../tests/test_investigation.py)
  覆盖连续失败、空结果、部分结果、预算耗尽和禁止覆盖已有事实。
- [阈值测试](../tests/test_service.py) 验证降温后需从当前追回、已跨越不可撤销及缺当前
  温度保持未知。`opportunity` 的阈值传递覆盖 SBGR、ZBAA 和旧 KDAL 入口。
- 全套回归包括北京公共链、其他机场配置与数据适配器；没有修改其他机场的架构选择。

## 未完成与后续边界

- 当前多轮测试证明每轮冻结任务、阈值和调查 ID 正确；跨轮业务状态仍是机场日冷暖
  路径，尚未实现独立的阈值任务状态机或完整的任务历史比较。
- 阈值命中、弃权和翻转评价尚待专用回放；现有档位回放不能代替这一验证。
- 旧调试入口仍可写正式状态、失败调查未完整持久化、信号与调查轨迹不是同一事务；
  区域图陈旧/降级状态尚未完整进入质量门槛。这些仍是公共缺口，未用 SBGR 特例绕过。
- 本次未验证真实 GOES/NWP/航空接口可用性、视觉质量、模型天气判断准确率或收益。
  不据此宣称“生产验收全部完成”或“预测已可靠”。
