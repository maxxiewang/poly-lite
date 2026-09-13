# BTC / ETH 15m 反向买入替换交接

日期：2026-09-13。状态：本地代码完成，未部署、未操作生产策略开关、未下实盘订单。

## 已授权规则与当前实现

- 保留原 BTC 13m / 67¢、ETH 14m / 68¢ 首次触发逻辑；触发后 BUY 另一 outcome。UP 触发买 DOWN，DOWN 触发买 UP。
- 用户明确选择保留 5¢ 容差：BTC 签名最高价 38¢，ETH 37¢。33¢ / 32¢ 不是新的触发阈值，也不是保证成交价。
- 复用原预算环境变量，不增加预算；实际生产预算未在本次读取。配置缺省仍为 1.10 美元。
- 每个策略、每个市场只消费一次首次入场机会；成交后持有到结束，不启用连续反转或自动反向 SELL。FAK 可以部分成交或零成交，因此“一单”不等于保证完整成交。
- 新策略不继承旧 50–72/73¢ 零匹配重试区间；当前关闭额外重试，零匹配后也不等待后续信号补单。
- 新 key：`crypto_15m_btc_13m_67c_opposite_hold_v1`、`crypto_15m_eth_14m_68c_opposite_hold_v1`。复用已有安全执行机制，策略身份与历史统计分开。
- 新策略在 catalog 中初始为 paused。旧同向 key 退出可启用 catalog，仅允许写入暂停；新 live launcher 启动时会通过已有审计控制接口暂停同资产旧 key，失败则终止启动。此启动逻辑尚未在生产执行。
- 审计同时保留原信号方向、信号报价及实际 BUY 方向；成交与结算按实际 BUY outcome 归属。另一边报价缺失时不伪造为 1 减信号报价。
- Hourly 六条策略和旧通用 threshold engine 默认行为保持不变。

## 验证

- 93 项相关离线测试通过，包含 BTC/ETH 双方向触发、实际购买 token、签名价格上限、暂停信号消费、重复入场防护、零匹配、成交证据与结算方向、旧 key 退役权限，以及既有 15m / Hourly 回归测试。
- `tsc --noEmit --incremental false` 通过。
- `git diff --check` 通过。
- 测试使用内存配置与 mock，没有读取后写回生产数据库。
- 本轮未运行依赖真实 SQLite 原生模块的集成测试：本地已安装 better-sqlite3 与声明版本不一致，现有原生模块不适配 Node 24；此前重建受缺少 C++ 构建工具阻塞。

## 尚未完成与生产影响

- 尚未部署或重启线上 Worker，不能据本地修改认定旧策略已经停单。上线前必须确认旧实例退出、新 key 仍暂停，避免新旧进程并存。
- 按仓库规范，上线前还需在目标机完成 Node、V2 SDK、SQLite 原生模块与 credentials-only preflight 验证，并确认唯一 Worker heartbeat 和控制版本。新策略必须由获授权操作人显式启用。
- 原有缺口仍在：进程重启后不自动恢复策略仓位；没有自动补回断线期间遗漏成交的完整机制。此次方向替换未解决这些问题。
- 离线测试验证交易规则实现，不代表反向策略的盈利能力已获验证。

主要入口：`next/services/crypto-15m/opposite-hold-strategy.ts`；退役保护：`next/services/crypto-15m/retire-previous-hold.ts`；专用测试：`next/tests/crypto-15m-opposite-hold.test.ts`。
