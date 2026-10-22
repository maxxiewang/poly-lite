# 95¢ 热门档翻车审计

这是独立的全样本描述性研究，不替换前端标准的 60–85¢ 回测。

## 本轮规范

- 用户指定城市当地 10:00–19:00；每 5 分钟一个独立 checkpoint，共 109 条规则，阈值固定 95¢。
- 默认范围为 `cities.ts` 中亚洲分组、用户评分 >=3 的七城：东京、北京、深圳、台北、青岛、马尼拉、卡拉奇。评分仅用于确定研究范围。
- 从公开 Gamma 发现已结算事件；复用已有 CLOB `batch-prices-history` 下载函数，`fidelity=1`，分窗口下载每档完整可得历史直到实际 `closedTime`。
- 唯一赢家和有效实际停盘时间是必要条件。原始事件与返回价格按城市日压缩保存；缺失、无效或下载失败单独记录。
- checkpoint 面板必须完整，报价最多陈旧 5 分钟。当下热门 >=95¢ 立即记录，否则使用分钟价格更新寻找之后首次达到阈值的完整面板。
- 每条规则每日最多一次，后续监控严格早于 `min(当地19:00, closedTime)`；19:00 本身可以立即触发，不能再后续监控；停盘时及之后不可入场。
- checkpoint 到拟触发时刻（或无信号时到截止）之间存在无法观测的面板缺口时，标为 `monitoring_panel_gap`，不计为胜、负或未触发。
- “翻车”指信号时选中的 YES 最终结算为输；后来更换热门档不改变结果。不同 checkpoint 的触发不是可叠加交易。
- 每信号固定 1 USD 的显示价代理收益为 `y/p-1`。全样本最优配置按累计美元代理收益选取，并单独输出该单一配置逐日明细。价格不是历史可成交 ask 或 VWAP。
- 同时给出失败率单侧95% Wilson 上界，作为二项近似描述；未校正跨日相关性或全样本参数选择，不能用于未来保证。

## 运行

```sh
python3 scripts/audit_polymarket_weather_95.py --end-date 2026-10-20
```

默认从 2025-01-01 开始发现全部可得的已结算事件；结束日明确指定，不依赖机器时区。可用重复的 `--city Tokyo` 限定城市；`--region all` 可扩展至全部19城，默认仅跑亚洲分组。`--sample-days 3` 仅用于明确标记为 partial 的最近三日下载试验，不是全量验证。

```sh
python3 scripts/audit_polymarket_weather_95.py --end-date 2026-10-20 --offline
```

离线模式要求发现清单日期范围一致；重用已下载的 gzip 文件。在线重跑会重新发现事件，仅当原事件内容相同且缓存版本匹配时复用每日归档。API 错误不会伪装成未交易日。

## 输出

`output/weather/consensus_95_10_19/<city>/`：

- `events.json`：发现范围、城市 ID、时区、评分及原始事件。
- `days/YYYY-MM-DD.json.gz`：原始事件、全部返回分钟价格、归档时间及剔除原因；可断点续传。
- `summary.json`：全网格、缺口统计、翻车明细、单一最优配置逐日回放及实际磁盘占用。
- `grid.csv`：109 个候选配置统计。
- `selected_daily.csv`：仅全样本累计代理收益最优单一配置的逐日回放。
- `failure_cases.csv`：所有候选规则的翻车记录（规则间重复，不可叠加为一套策略）。

目录级 `overview.json` 汇总本次调用的城市。每城 `gzip_total_bytes` 是实际归档文件大小；旧 CSV 大小依据前3个有数据归档日的实际 CSV 序列化字节/价格点比例外推，应明确标为估算。历史跨度、市场存续时间、档位数量会影响大小，不能拿三日样本当作全量实测。

## 当前实现与尚未完成

实现了公开历史下载、分钟回放、监控缺口剔除、95¢ 结算翻车统计和压缩归档。没有交易下单行为。

本轮 10:00–19:00、95¢ 摘要不符合标准前端注册所要求的 10:00–17:00、60–85¢ 文件协议，因此保存在独立目录，不能冒充标准 `closed_time_full_archive.summary.json`。95¢ 研究的前端入口尚未实现，标准城市回测注册保持原样。当前也不自动判断翻车的气象原因，不把结算输赢替换为盘中跌幅。

离线验证：`python3 -m unittest discover -s scripts -p 'test_audit_polymarket_weather_95.py'`；共享回放回归：`python3 -m unittest discover -s scripts -p 'test_polymarket_weather_hybrid_threshold_grid.py'`。

## 当前交付视图：每日首次触发，分小时去重

主MD报告现采用固定当地10:00开始监控的单一规则，按实际首次触发时间归入10–11点至18–19点九个区间。每城每天只出现一次；19:00不属于这条规则的后续监控区间。原109个checkpoint网格仅保留为底层候选研究，不相加形成小时统计。

欧洲区沿用天气面板的地区分类及评分≥3范围：伊斯坦布尔、特拉维夫、马德里。请求截止日期与亚洲一致，以便比较；欧洲报告保存在独立子目录。

```sh
python3 scripts/audit_polymarket_weather_95.py --region europe --end-date 2026-10-20 --output-dir output/weather/consensus_95_10_19/europe
python3 scripts/build_weather_95_hourly_report.py --region europe --input-dir output/weather/consensus_95_10_19/europe
```

报告生成器只读取压缩本地数据，逐日回放单一10:00规则，校验价格点数、日唯一性、原网格对应规则的信号与失败合计，然后生成REPORT.md和hourly_first_signal.json。不生成大型分钟CSV。

美洲区按同一地区分类及评分≥3范围处理九城：布宜诺斯艾利斯、圣保罗、多伦多、亚特兰大、芝加哥、休斯顿、洛杉矶、旧金山、巴拿马城。沿用相同请求截止日及数据质量规则。

```sh
python3 scripts/audit_polymarket_weather_95.py --region america --end-date 2026-10-20 --output-dir output/weather/consensus_95_10_19/america
python3 scripts/build_weather_95_hourly_report.py --region america --input-dir output/weather/consensus_95_10_19/america
```
