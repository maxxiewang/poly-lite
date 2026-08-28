# Weather Agent

面向机场当日升温链分析的独立 Python 服务。第一阶段只覆盖：

- `ZBAA`：北京首都国际机场
- `ZHHH`：武汉天河国际机场

## V1 目标

Weather Agent 不负责重新发明天气数据和最高温模型。它在现有数据与模型之上，判断：

- 当日升温路径更接近正常、偏冷、偏热，还是暂时不可判断；
- 当前处于持续升温、停滞、恢复或接近封顶阶段；
- 哪种天气机制最能解释当前偏离；
- 哪些新证据会推翻当前判断。

V1 不做自动交易，不覆盖其他机场，也不允许 Agent 自动修改生产策略。

## 总体边界

```text
数据与现有模型
      ↓
Python 构建 Evidence
      ↓
OpenAI Agents SDK 分析
      ↓
Python 质量检查
      ↓
保存 Weather Signal 与 Airport-Day 状态
      ↓
日终回放和评估
```

基本原则：

1. Python 负责数据、时间校验和确定性计算。
2. Agents SDK 负责机制分析和必要的附加调查。
3. 一个 Weather Agent 服务两个机场，机场差异由版本化分析策略表达。
4. 业务状态保存在自己的数据库，不依赖 Agent 会话作为事实来源。
5. 准确度优先；证据不足时允许输出不可判断。
6. 新经验先进入案例与回测，验证后才能升级生产策略。

## 当前已经实现

- 安装并直接使用 `openai-agents==0.8.4`；
- 用 SDK 的 `Agent`、`Runner`、`function_tool` 和结构化 `output_type` 实现分析适配器；
- ZBAA、ZHHH 独立、版本化的 JSON 策略配置；
- `EvidencePackage` 的冻结时刻和无前视校验；
- 模型提案与正式 `WeatherSignal` 分离；
- Python 校验证据 ID、最低证据组和信号发布资格；
- SQLite 保存 append-only 信号和机场日最新状态；
- 普通 Python 应用服务串起证据、Agent、校验和持久化；
- 离线单元/集成测试，不消耗模型 API。

核心调用链：

```text
WeatherAnalysisService
  ├─ EvidenceProvider.collect()        # 下一阶段接真实数据源
  ├─ OpenAIWeatherAnalyst.analyze()    # OpenAI Agents SDK
  ├─ validate_proposal()               # 确定性 Python 规则
  └─ SQLiteWeatherRepository.save()    # 自有业务状态
```

## 本地运行

```bash
cd agents/weather-agent
python3.11 -m venv .venv
.venv/bin/python -m pip install -e '.[dev]'
.venv/bin/pytest -q
.venv/bin/weather-agent sdk-check --station ZBAA
.venv/bin/weather-agent profile --station ZHHH
```

`sdk-check` 会构造真实 SDK Agent 并打印其模型、结构化输出类型和工具，但不会
联网或消耗 API。真正调用模型时，由部署环境提供 `OPENAI_API_KEY`；密钥不写入
仓库，也不由业务代码读取或打印。

## 下一条实施链

目前“分析和状态骨架”已经能运行，尚缺的是生产证据接入。下一阶段依次接入：

1. METAR 时序采集和标准化；
2. 卫星云/短波辐射特征；
3. 同机场、同季节的升温基线；
4. 冻结时刻回放器，用历史日检验 `COLD/HOT/UNRESOLVED` 判断。
