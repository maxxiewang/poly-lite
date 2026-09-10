# 仓库协作约束

## 仓库方向

本仓库已转向 Polymarket crypto 交易。天气方向的代码（`agents/weather-agent/`、
`ml/`、`model/`）与 A 股研究（`stocks/`）已删除，不再恢复。

## 交易执行不变量

- 生产订单执行仅使用 `@polymarket/clob-client-v2`。不得重新引入
  `@polymarket/client`、统一 SDK 或 feature-flag 回退路径。
- 自动 BUY FAK 必须携带并签名策略给定的 `maxPrice`；正常信号路径不得为
  临时估价额外读取订单簿后再决定订单价格。市场元数据应在预热阶段加载。
- CLOB API 凭据在 Worker 预热时按“先 derive、不存在才 create”处理；不得在
  阈值触发的下单临界路径创建凭据，也不得在日志、测试输出或文档中泄露凭据。
- 15m 的 checkpoint/crossing 是幂等单位，而非整场市场的粗粒度锁。独立有效
  crossing 可以形成独立订单；重复提交必须由 `attempt_key` 阻止。
- 真实订单的策略参数、开关、重试范围、预算与价格上限属于交易规则。修改它们
  或执行部署、PM2 重启、撤单、API key 创建，均须获得用户明确授权。

## 审计与数据

- `max_price` 永远记录原始策略阈值；重试使用的实际执行价格只能写入
  `retry_price`，不得覆盖前者。
- 订单审计记录必须保留信号、执行尝试、交易所响应与错误证据。Dashboard 只能
  使用只读数据库连接，禁止在请求路径执行 DDL 或修改审计表。
- 数据库变更应以兼容旧表的迁移方式实现；展示层遇到历史缺列时必须安全降级，
  而不能影响下单 Worker。

## Worker 边界

- 生产中有三个独立 Worker：一个 BTC/ETH Hourly Worker，及各自独立的 BTC 15m
  与 ETH 15m Worker。不得因修改 dashboard、审计或一个策略而阻塞或改变另一条
  策略的下单链路。
- 可变化的策略阈值、时间点和回测结论应记录在 `next/README.md` 或专门策略文档，
  不要写死在本文件。

## 修改与交付

- 交付说明必须区分“规范要求”“当前实现”“尚未完成”，列出验证结果与剩余缺口。
- 业务变更运行相关离线测试及公共工作流回归；Node 版本须满足
  `next/package.json` 的 engines 要求，测试不得使用生产数据库（优先
  `DB_PATH=:memory:` 或临时数据库）。
- 不使用生产数据库做测试，不擅自执行交易。
