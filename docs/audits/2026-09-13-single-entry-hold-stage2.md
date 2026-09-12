# 第二阶段：首次claim与接受后成交归属

日期：2026-09-13。承接第一阶段报告；用户要求分阶段推进和本地保存。

## 规范要求

每个hold策略市场只能消费一次入场机会。已接受BUY后的审计异常不得引发补单，也不能阻断该订单的User WS成交归属。BTC/ETH参数、预算、实盘开关和Hourly下单行为保持既有配置。

## 当前实现：两项本地修复

1. `next/services/crypto-15m/threshold-engine.ts`：single-entry hold在首次生成entry时就停止后续信号生成。等待异步BUY期间的pulse、同方向涨价、反方向crossing和窗口结束不再覆盖首次claimed对象。原订单返回后可正常完成。持久化市场锁未改变。
2. `next/services/crypto-15m/crypto-15m-threshold-service.ts`：仅single_entry_hold模式在最终审计写入之前登记已接受BUY的orderId，从而回放提前到达的成交，并继续归集之后到达的成交。审计抛异常或返回false仍保留错误提示；不补单、不激活SELL。其他15m模式保持原登记顺序，Hourly实现未改动。

这解决第一阶段第1、2项，不解决User WS断线、FAILED状态、重启恢复或跨窗口归集。

## 验证

- 在`next/tests/crypto-15m-fak-retry.test.ts`新增BTC/ETH × 审计成功/返回false/抛异常六个故障注入子场景。
- 测试延迟BUY返回，同时输入重复pulse、同向变化、反向crossing和过期时间；断言没有新entry、只有一次BUY、没有SELL。
- 在POST响应之前注入一笔成交、响应之后再注入一笔成交；三类审计结果下已知订单份额都正确归集。
- 运行crypto-15m-threshold-engine、crypto-15m-fak-retry、crypto-15m-reversal-position-controller、crypto-hourly-threshold-engine：49项通过，0失败。
- `tsc --noEmit --incremental false`通过。
- `git diff --check`通过；只有Git行尾转换提示，无空白错误。
- 测试使用模拟提交器，进程DB_PATH=:memory:；本轮不需要真实SDK或SQLite写入。第一阶段发现的本机SDK/SQLite依赖缺失尚未修复，因此未重跑其集成测试；未运行生产凭证preflight。

## 生产影响与剩余工作

仅本地源码和测试变更，未提交、部署、下单、切换策略状态或更改任何交易参数。未核验目标机commit和有效配置，不能称线上问题已经解决。

下一阶段优先：

1. 修复无实际成交时统计页估算持仓却标记fillsReconciled=true的问题，覆盖无成交、部分成交及缺失审计场景。
2. 设计并验证User WS readiness、跨窗口迟到成交归集与FAILED处理，明确MATCHED与最终确认语义，保持hold无自动SELL。
3. 完成隔离SQLite事务锁及V2 SDK执行测试，再做生产只读核对。

首次提交deadline、预热硬条件、行情时序和暂停抑制持久化失败也仍待处理，详见第一阶段报告。第二阶段结束后从以上待办继续，不必重跑已通过的未改动部分。
