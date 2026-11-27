# Poly Lite · Polymarket 天气市场

本仓库用于天气市场数据归档、城市回测和七城扫尾盘。日常看天气从「天气市场」进入，核对程序为何等待、是否提交过订单则看「天气扫尾盘」。

| 入口 | 用途 |
| --- | --- |
| `/weather` · `/m/weather` | 默认加载青岛、重庆、开普敦、休斯顿、亚特兰大、巴拿马城、旧金山。展开其他城市后可按评分和区域筛选。城市卡片提供机场实况、盘口显示价、预报曲线和已注册城市的回测入口。 |
| `/weather-entry` · `/m/weather-entry` | 查看扫尾 worker 的运行状态、入场条件、订单账本和执行日志。选择城市的「查看」可打开诊断，「曲线」可核对当天机场实况与预报。 |
| Hermes 天气 MCP | 读取天气与盘口摘要，以及和风、Tomorrow.io 小时预报的历次归档。日常比较最近两版可用 `get_nwp_city_history` 的 `view: "recent"`。 |

## 本地开发

网页和 MCP 使用 Node.js 24。从仓库根目录运行：

```sh
cd next
npm ci
npm run dev
```

默认开发地址为 `http://localhost:3000/weather`。在同一目录运行 `npm run typecheck` 和 `npm test` 做类型检查与离线测试。实盘入场和止损由独立 worker 执行。

## 数据与研究口径

- SQLite 由 `DB_PATH` 指定。METAR 按机场和当地日期持久化；曲线优先读取已有报文。云端和 NAS 分别使用各自配置的数据库。
- 城市研究数据位于 `output/weather/`。回测先归档全部可得已结算市场日，校验唯一赢家，记录缺失日期、价格粒度及陈旧阈值。
- 统一回测按城市当地 10:00–17:00 每 5 分钟设 checkpoint，阈值从 60¢ 至 85¢ 每 1¢ 枚举。监控截止于当地 17:00 和实际 `closedTime` 中较早的时刻。按固定 1 USD 的全样本累计显示价代理收益排序，同时报告每笔平均值。真实成交还取决于当时报价、流动性与执行结果。完整规范见 [AGENTS.md](AGENTS.md)。

## 按任务查文档

- 运行网页、配置 NAS Docker、接入 Hermes：[应用与部署](next/README.md)。
- 查扫尾门槛、历史底线、订单防重和诊断：[七城扫尾](next/weather-entry/README.md)。已有持仓的退出规则见[天气止损](next/weather-stop-loss/README.md)。
- 查 Hermes 工具参数和预报覆盖：[天气 MCP](docs/weather-agent/MCP_SETUP.md)、[预报观察 MCP](docs/weather-agent/NWP_WATCH_MCP.md)。
- 体育场中策略有独立的[模块说明](next/sports-middle/README.md)。
