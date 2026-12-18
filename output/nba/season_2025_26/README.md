# NBA 2025–26 赛季 B 原版回放

## 规则与来源

以 ../season/baseline_b_v1 为规则基准，独立回放这一赛季。赛程以 ESPN 比赛日为准，原始时间均按 UTC 处理。Polymarket Gamma 的 NBA 全场 totals 半分线按主客队和开球时间对齐。延期赛事按更新后的时间匹配，另有两组旧盘口使用同主客队且在开球后 12 小时内关闭的唯一比赛复核。全明星表演赛不计入。NBA 杯决赛、附加赛、季后赛单列。

只用 Polymarket Data API v2 的 Over 成交，不补无成交时间，不把 Under 反推为 Over。每场从第二节到第四节剩余 360 秒（含），以成交前最近一条 ESPN 逐回合记录确定比分和比赛时钟，该记录距成交最多 30 秒。每分钟所需得分为 (盘口线 + 0.5 − 当前合计得分) × 60 / 常规时间剩余秒数，要求不超过 4.5。排除已过线、未创建、已结束和已关闭时段。同一秒同一线的价格按美元四舍六入五成双至六位小数，全部在 [0.85,0.86) 内才合格，取最高价。所有分线中选首次合格、同秒分数线最低的一条。不合格继续等，每场至多一笔。按结算结果 y 与 1 USD 名义投入计算 y/p − 1。

历史成交价代理未计费用、延迟、价差或深度。上赛季可得的盘口数量与成交密度不同，不能把缺失数据视为未命中。完整回放只表示对已取得的数据按规则扫描，不能保证接口保存了每一笔历史成交。

## 数据与复现

在本目录执行 Python 3.11 脚本，依赖 requests 及相邻 season、over_audit 的本地脚本。下载顺序为 download.py、collect.py、prepare.py、extract.py。公开原始归档为 d 日期（ESPN 赛程）、p 比赛编号（逐回合）、g 日期和分页（Gamma 市场）、b 批首市场编号和分页（逐笔成交），均为 gzip JSON。markets.json 中每 15 个市场组成一批。over 文件只存每线每秒的成交最低、最高价及原始笔数。crosscheck.py 抽查批量和单市场数据。

离线执行 python replay_b.py、python verify_b.py、python audit_first.py。B_results.csv 为分阶段统计，B_entries.csv 为逐场触发，B_losses.csv 为输单，B_months.csv 为全阶段按月汇总。coverage.csv 列每场状态，line_audit.csv 列各分线起止时间及有效 Over 成交秒数。时间戳跳跃超过 12 小时或起止颠倒记 bad_clock。score_conflict 和 settlement_conflict 为逐回合终分与其他来源冲突。no_total、no_gamma_score、no_over 分别是缺盘口、缺平台比分、无有效时段内 Over 成交。仅 no_signal 计入可观察但未触发。
