# 第三阶段：统计页成交证据

日期：2026-09-13。承接第二阶段；本阶段仅修改统计计算和展示，不修改信号/执行/控制参数。

## 规范要求

POST接受、请求份额、签名上限均不能当作实际成交。缺少证据应显示未知，不能虚构结算盈亏或宣称交易所对账已经完成。

## 当前实现（本地，未部署）

- 新增纯函数`next/services/crypto-strategies/hold-entry-evidence.ts`，仅适用BTC 13m/67c和ETH 14m/68c两个稳定key。Hourly和历史策略保留原统计计算路径。
- 两条hold策略找不到所属strategy + condition + order的BUY成交时，shares=null、lots=[]，结算盈亏为null，不计胜/负。未知不代表已经确认零成交。
- 有部分成交时只使用已记录份额和价格，不使用requestedShares/requestedNotionalUsd补足，也不使用信号价或执行上限代替缺失价格。
- 按tradeId去重；重复记录内容冲突、缺少tradeId、份额非法或方向不匹配时，标为incomplete_fills并禁止计算盈亏。价格缺失时可以显示已记录份额，但盈亏仍未知。
- API新增逐单fillBasis，区分missing_fills、incomplete_fills、recorded_fills以及legacy_estimate。shares可为null。
- API methodology不再固定fillsReconciled=true，而为false，同时明确feesIncluded=false。即使有已记录成交，也没有完整性或最终状态证据。
- 页面为缺失/不完整证据显示“成交待核对”；两条hold展示请求金额和已记录份额，份额缺失则显示未知；说明盈亏未扣手续费、成交未完整核对。

## 验证结果

- 18项离线测试通过：hold-entry-evidence、position-performance、crypto-stats。
- 新增7项测试，覆盖两个策略各自的无成交/外部成交隔离、部分成交与重复事件、缺失价格/异常份额/冲突证据，以及Hourly和历史策略路径不变。
- 通过真实共用的settlePositionLots和summarizePerformance检查无证据不产生持仓盈亏、不增加已结算胜负；两个不同价格的部分成交按实际数量计算。
- `tsc --noEmit --incremental false`通过；首次检查发现项目旧编译目标不接受Map迭代展开，已改为Array.from后通过。
- `git diff --check`通过。
- 本机SQLite原生绑定仍缺失，因此未执行依赖SQLite的stats API数据库集成测试；尚未进行浏览器视觉验证。当前验证为纯函数/类型/静态接线检查，不等同生产或端到端验收。

## 尚未完成与生产影响

第一阶段第4项的“缺失成交仍虚构份额与盈亏、标记已核对”已在两个hold策略本地修复。旧策略仍保留历史估算算法；全局说明不再声称完整对账。

现有buy_fill审计缺少trade最终状态，因此recorded_fills仍可能包含第一阶段指出的FAILED或非最终成交；本阶段不把它们称为最终确认。遗漏部分成交亦无法仅靠现有记录识别，盈亏仍只是已记录部分的估算。

未修改生产数据库、未运行实盘入口、未下单、未改参数、未部署。第二阶段的本地修复保留。

下一阶段：优先处理User WS的FAILED/最终状态语义、跨窗口成交归集和断线恢复。先明确证据模型，再设计兼容旧审计的变更；不可把新增的展示字段当成已经具备完整成交恢复。
