# A股策略研究与晋级协议 v1.0

本文件与 `research_protocol.json` 共同定义项目的固定研究规则。JSON 是代码读取的唯一配置源；本文解释规则的原因和使用方式。规则一经开始某轮实验，不得根据回测结果在中途修改。需要修改时必须升级协议版本，并重新评估所有对照组。

## 1. 研究目标

目标是为约100万元个人资金构建可执行的A股多因子选股策略。最终组合固定为Top10，不以容纳机构级资金为目标。Top20仅用于检查模型排序宽度和收益集中度，不是实盘组合，也不能凭Top20结果替换当前基线。

## 2. 不可违反的数据规则

- 使用时间点正确的动态股票池，禁止幸存者偏差。
- 永久排除ST股票；不能只在训练结束后从买入结果里删除ST。
- 停牌和涨跌停按照当日实际可交易状态处理。
- 价格、成交量和复权因子必须采用一致口径。
- 财务、行业、指数成分等数据必须按照当时可知日期进入模型。
- 禁止未来数据；相邻训练、验证和测试区间必须按标签周期净化边界。
- 禁止随机打乱时间序列做训练/测试划分。

## 3. 正式实盘协议

| 项目 | 固定值 |
|---|---:|
| 初始资金 | 1,000,000元 |
| 回测基准 | 同期动态非ST可训练股票池 |
| 预测周期 | H5 |
| 持股数量 | Top10 |
| 调仓频率 | 每周 |
| 每次最多替换 | 2只 |
| 风险资金比例 | 95% |
| 买入成本 | 0.05% |
| 卖出成本 | 0.15% |
| 最低佣金 | 5元 |
| 成交价格 | 信号后下一交易日收盘价 |
| 涨跌停 | 按板块真实限制 |
| 当前守擂基线 | Alpha158 + LightGBM |

命令行默认值已经与本表对齐。偏离规则的实验必须显式增加 `--allow-protocol-deviation`；输出会被标记为 `diagnostic_only`，禁止参与正式晋级。

## 4. 一次只改变一个研究层

- 研究因子时：固定LightGBM参数、标签、时间窗口和组合规则。
- 研究模型时：固定因子集合、标签、时间窗口和组合规则。
- 研究组合时：固定模型预测结果，不重新筛选因子。

每批候选因子必须包含三组消融实验：现有基线、候选因子单独使用、基线加候选因子。这样才能区分“候选因子有信息”和“候选因子给现有模型带来增量信息”。

## 5. 时间验证

正式晋级至少需要3个按时间顺序、经过边界净化的滚动样本外窗口。2024—2026年结果已经被反复查看并参与过H5、Top10和周调仓选择，因此只能作为验证证据，不能再称为最终盲测。

最终封存区间只能在因子、模型、参数、交易规则全部确定后运行一次。看过封存结果后再调整策略，该区间立即降级为普通验证集。

## 6. 100分评分卡

| 维度 | 分值 | 核心证据 |
|---|---:|---|
| 预测能力 | 20 | RankIC、RankICIR、各窗口方向一致性 |
| 收益能力 | 20 | 扣费后超额年化、正超额窗口、战胜基线窗口 |
| 风险控制 | 20 | 夏普、最大回撤、Calmar |
| 稳定与泛化 | 25 | 滚动窗口胜率、最差窗口、窗口间离散度 |
| 可交易性 | 15 | 换手、成本、正式协议合规性 |

评分代码位于 `evaluate_strategy.py`。分数只用于通过硬门槛后的比较，不能抵消数据错误。

## 7. 硬门槛和决策

以下条件全部满足才允许晋级：

- 无已知未来数据或数据泄漏；
- 所有正式回测符合协议；
- 至少3个滚动样本外窗口；
- 至少60%的窗口取得正超额；
- 最差绝对最大回撤不超过35%；
- 样本外绝对夏普中位数不低于0.5；
- 提供同期基线，并在至少一半窗口战胜基线；
- 综合评分不低于65分。

决策只有三种：`promote`（晋级）、`observe`（证据不足，继续观察）、`reject`（淘汰）。任何单一历史区间的高收益都不能直接晋级。

## 8. 标准流程

```text
候选因子
→ 公式和数据正确性测试
→ 覆盖率、异常值、重复度检查
→ 单因子样本外IC与分组收益
→ 三组消融训练
→ 至少三个滚动样本外回测
→ 成本、回撤和参数扰动压力测试
→ 统一评分与硬门槛
→ 晋级 / 观察 / 淘汰
```

正式评分示例：

```powershell
python evaluate_strategy.py `
  --signal-metrics artifacts/candidate/fold1/metrics.json `
  --signal-metrics artifacts/candidate/fold2/metrics.json `
  --signal-metrics artifacts/candidate/fold3/metrics.json `
  --candidate-backtest artifacts/candidate/fold1/backtest/metrics.json `
  --candidate-backtest artifacts/candidate/fold2/backtest/metrics.json `
  --candidate-backtest artifacts/candidate/fold3/backtest/metrics.json `
  --baseline-backtest artifacts/baseline/fold1/backtest/metrics.json `
  --baseline-backtest artifacts/baseline/fold2/backtest/metrics.json `
  --baseline-backtest artifacts/baseline/fold3/backtest/metrics.json `
  --output artifacts/candidate/scorecard.json
```

旧实验没有协议合规标记，只能作为历史参考，不能自动晋级。

## 9. Alpha158正式基线运行

基线由 `run_alpha158_walkforward_baseline.py` 串行执行。每个训练折和每个回测都使用独立进程，完成后释放内存；默认最多使用4个LightGBM线程，并支持复用已经完成的折。

```powershell
D:\CODE\stockdb\.venv\Scripts\python.exe run_alpha158_walkforward_baseline.py
```

正式产物写入 `D:\CODE\stockdb\artifacts\alpha158_walkforward\h5_protocol_v1`，包括每折模型、逐折预测、逐折回测、`fold_summary.csv` 和 `scorecard.json`。

## 10. 因子审计

`audit_alpha158_factors.py`按年度逐块读取磁盘特征，每次只保留一个年份，生成覆盖率、RankIC、RankICIR、方向一致性、分组收益、相关性和LightGBM重要性。为测试某一年生成名单时，只允许使用该年以前的数据。

```powershell
D:\CODE\stockdb\.venv\Scripts\python.exe audit_alpha158_factors.py
```

审计结果分为 `core`、`conditional`、`redundant` 和 `reject`。这些分类是候选筛选证据，不能直接证明精简模型优于完整Alpha158；最终仍必须重新运行三组消融训练和滚动样本外回测。

## 11. Alpha158 H20股票池对照实验

保持现有全市场训练的Alpha158 + LightGBM模型、H20标签、预测结果和Top10交易规则不变，只在组合构建时更换候选股票池。具体机器可读定义位于 `universe_comparison.json`：

1. 历史时点的沪深300成分股；
2. 历史时点的中证500成分股；
3. 历史时点的中证1000成分股；
4. 排除上述三套指数历史成分后，对其余沪深A股剔除过去244个交易日日均成交额最低20%，再按当时流通市值从大到小取前1000只；
5. 压力组：历史时点已上市的创业板股票中，排除上述三套指数成分。

前三套指数必须使用调仓日当时真实成分，禁止用当前成分回填历史。第四套股票池必须逐个历史时点动态生成，流通市值、成交额、上市状态和ST状态都只能使用当时已知数据。第五套允许与第四套重叠，但只用于检验创业板风格和极端波动风险，不能单独推动策略晋级。

五套股票池必须复用同一套全市场训练模型及其H20预测，不允许针对每个股票池重新训练，否则就无法把收益差异归因于股票池。所有组采用相同的Top10、每周调仓、最多替换2只、成本和成交约束。结果必须完整并列报告，禁止只展示收益最高的股票池。
