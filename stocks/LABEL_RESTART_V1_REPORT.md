# A股截面选股 Label 重启报告 V1

生成日期：2026-08-13

> 审计更新：本报告记录的是最初 Label 消融结果，不再作为实盘晋级结论。随后审计修正了 ST 计值和候选池问题；未来 H5 内转 ST 的缺失样本占严格非 ST 合格股票日约 0.027%，因此 Label 重建不再阻塞当前选股方法扩展。审计后的完整结论见 `ALPHA158_RANK_LABEL_AUDIT_REPORT.md`。

## 1. 新起点

本轮不继承过去实验的研究方向，只复用三类工程资产：

1. StockDB 全市场历史日线、复权因子和本地 SDK 调用链；
2. 分股票、分年份、分 NPY shard 的低内存特征与训练方式；
3. 按真实停牌、涨跌停、费用、最低佣金和次日成交约束执行的 Qlib 回测器。

过去做过 Alpha158 H5/H10/H20、全市场与指数股票池、Top-K、调仓频率、参数敏感性、市场状态仓位和因子审计。这些结果只用来了解已有代码和产物，不作为本轮 Label 选择依据。

## 2. 数据与接口

### 本地 StockDB 调用

全历史日线导出使用 `stock_sdk.rd`：

```python
from stock_sdk import rd

groups = rd.get("股票代码")
delisted = rd.vals("退市*")
rows = rd.get_data(
    code_chunk,
    start="YYYY0101",
    end="YYYY1231",
    frequency="1d",
    fields=[...],
    fq=None,
)
```

查询按“最多 400 只股票 × 一个自然年”切片，完成一片即写 Parquet 和 checkpoint。当前本地导出覆盖 2000-01-04 至 2026-08-10，5,832 只有日线的证券、17,188,515 条原始记录；其中 647,234 个 ST 日期行只保留在审计层，不进入模型。

StockDB 后复权事件先一次性导出；转 Qlib BIN 时按代码逐只处理：

```text
价格 = 原始价格 × 后复权累计因子 ÷ 首日后复权收盘价
成交量 = 原始成交量 ÷ 后复权累计因子 × 首日后复权收盘价
```

ST、零成交量和无效 OHLC 日期写为 `paused=1`，下游特征仓库再次硬过滤 `$paused == 0`。

### 行业数据判断

本地 `bk.get(code, 1)` 能返回当前申万一级行业，但没有历史日期参数。在线 SDK 暴露 `get_industry(..., date=...)`，本轮最小历史查询全部返回 502，且响应很慢。因此目前没有经过验证的 point-in-time 历史行业数据。

结论：当前行业映射禁止回填历史。行业超额/行业内排名 Label 必须等待历史行业快照或变更记录补齐后再做。

## 3. 低内存方法

- Alpha158 特征按约 100 只股票一个 shard 保存为 `float32 NPY`；
- 训练通过 `numpy.memmap + LightGBM Sequence` 读取，不把全市场宽表常驻内存；
- 每折独立进程，结束后释放模型、Dataset 和映射；
- 每次只跑一个 LightGBM 训练，4 个线程；
- 新 Label store 只写 `label_raw.npy`，约 6GB Alpha158 特征全部使用 NTFS hard link，不重复占盘；
- 本轮观察到训练工作集约 1.3–2.0GB，回测约 0.3–0.4GB。

## 4. Label 定义

信号日为 T，次日收盘成交，H5 原始收益定义为：

```text
Return(T) = Close(T+6) / Close(T+1) - 1
```

本轮只改变 Label，固定 Alpha158、LightGBM MSE Regression、随机种子 42、五折 Walk Forward、动态非 ST 全市场、Top10、周调仓、最多替换 2 只、交易成本与成交约束。

### A. 绝对收益 raw

```text
Y_abs = Return(T)
```

### B. 动态全市场等权超额收益 raw

```text
Y_mkt = Return(T) - mean_cross_section(Return(T))
```

生成后逐日均值最大绝对误差为 2.62e-9。

### C. 截面百分位排名 raw

```text
Y_rank = percentile_rank_cross_section(Return(T))
```

每日在动态非 ST 可训练股票池中计算，值域 `(0, 1]`，并列收益使用平均名次。生成后每日均值约 0.5001。

特别说明：过去训练器会把每天 Label 做 z-score。若先减去同日共同的市场收益再做 z-score，目标会退化为原目标。因此本轮三组都显式使用 `label_transform=raw`。

## 5. 五折 Walk Forward 结果

### 信号与组合汇总

| Label | 中位 RankIC | 中位 RankICIR | 正超额折 | 胜绝对收益折 | 五年拼接累计 | 拼接年化 | 相对基准累计 | 评分 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 绝对收益 raw | 0.0416 | 0.281 | 2/5 | 基线 | 18.29% | 3.66% | -15.99% | 44.65 |
| 市场超额 raw | 0.0702 | 0.646 | 1/5 | 2/5 | -28.85% | -7.02% | -49.48% | 47.82 |
| 截面百分位排名 | **0.1025** | **0.657** | **4/5** | **4/5** | **139.44%** | **20.53%** | **70.03%** | **73.99** |

同期动态全市场基准五年拼接累计 40.82%，年化 7.59%。

### 截面百分位排名逐年

| 年份 | RankIC | RankICIR | 组合年化 | 超额年化 | Sharpe | 最大回撤 |
|---:|---:|---:|---:|---:|---:|---:|
| 2022 | 0.1036 | 1.130 | -3.43% | 9.25% | 0.01 | -23.66% |
| 2023 | 0.0671 | 0.625 | 6.89% | -3.00% | 0.48 | -12.90% |
| 2024 | 0.1025 | 0.657 | 23.62% | 14.63% | 0.83 | -28.07% |
| 2025 | 0.1071 | 0.808 | 42.54% | 2.67% | 1.87 | -12.11% |
| 2026截至08月 | 0.0768 | 0.539 | 54.54% | 48.61% | 1.71 | -13.45% |

统一评分卡中，排名 Label 得 73.99 分，硬门槛全部通过：4/5 折正超额、4/5 折战胜本轮绝对收益基线、中位 Sharpe 0.83、最差回撤 28.07%。

## 6. 结论

### 市场超额不是本轮赢家

减同日市场均值不会改变真实股票横截面名次，但 raw MSE 会改变不同日期的损失权重。它提高了 RankIC，却没有改善极端 Top10，五年组合反而亏损。因此它保留为研究证据，不晋级。

### 排名 Label 晋级为研究守擂基线

截面百分位排名把不同市场波动期压到统一、有界的监督尺度，更直接对齐“从数千只股票中选 Top-K”的任务。它同时改善五个年度的 RankIC 和真实组合，大幅优于另两组。

这里的 `promote` 只表示通过冻结研究协议、成为下一轮守擂基线，不表示可以实盘。2022–2026 已被反复查看，不是新的盲测期；2022 组合仍为负收益，2023 仍跑输基准，也尚未做成本 2 倍、Top10/15/20、调仓相位、seed 和训练窗口攻击测试。

## 7. 下一步

在继续添加因子或更换模型之前，保持 Alpha158 + LightGBM 不变，先完成排名 Label 的稳健性攻击：

1. Top10 / Top15 / Top20；
2. 周一/周二等预注册调仓相位；
3. 成本 1× / 1.5× / 2× 与额外滑点；
4. seed 扰动；
5. 3年 / 5年 / 扩展训练窗口；
6. 取得 point-in-time 申万行业历史后，再测试行业内百分位排名 Label。

如果排名 Label 在这些扰动下形成 Alpha Plateau，再进入 Universe 优化；Regression 与 LambdaRank 的比较放在之后，避免同时改变 Label 与模型。

## 8. 产物

- 实验汇总：`D:\CODE\stockdb\artifacts\alpha158_label_ablation\h5_v1`
- 排名 Label store：`D:\CODE\stockdb\feature_store\alpha158_h5_cross_sectional_percentile_rank_no_st`
- 市场超额 Label store：`D:\CODE\stockdb\feature_store\alpha158_h5_market_excess_equal_weight_no_st`
- Label 生成器：`derive_alpha158_market_excess_labels.py`
- 消融执行器：`run_alpha158_label_ablation.py`
