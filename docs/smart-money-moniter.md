# 聪明钱实时监控中心

创建一个独立的"聪明钱监控中心"页面，按联赛聚合展示当天比赛的聪明钱持仓，支持 30 秒级别实时刷新和变化提醒。
TEST
---

分段统计SQL
SELECT 
  market,
  COUNT(DISTINCT CASE WHEN smart_score >= 70 THEN trader_id END) as elite_70plus,
  COUNT(DISTINCT CASE WHEN smart_score >= 65 AND smart_score < 70 THEN trader_id END) as sharp_65_69,
  COUNT(DISTINCT CASE WHEN smart_score >= 65 THEN trader_id END) as total_65plus,
  AVG(smart_score) as avg_score
FROM user_sports_profiles
GROUP BY market
ORDER BY total_65plus DESC;

## 核心需求

| 需求 | 方案 |
|------|------|
| 监控维度 | 按联赛（NBA/NFL/Soccer）|
| 展示范围 | 前后 12 小时内的比赛 |
| 刷新频率 | 前端 30 秒轮询 |
| 变化检测 | 新入场、加仓、减仓 |
| 通知方式 | 视觉高亮 |

---

## 数据流（采集与查询分离）

### 采集数据流（后台定时任务）

**触发方式**：后台定时任务（cron），每 1 分钟执行一次

**配置存储**：数据库表 `monitor_config`

```sql
CREATE TABLE monitor_config (
  market TEXT PRIMARY KEY,      -- 联赛: NBA, NFL, Soccer, MLB, NHL
  enabled INTEGER DEFAULT 0,    -- 是否启用: 0=停止, 1=启用
  min_score INTEGER DEFAULT 65, -- 最低分数阈值
  updated_at TEXT               -- 更新时间
)
```

**初始化策略**：空表即可，用户在前端首次设置时插入数据。

**示例数据**（用户设置后）：
| market | enabled | min_score |
|--------|---------|-----------|
| NBA    | 1       | 65        |
| NFL    | 1       | 70        |
| NHL    | 0       | 70        |

**分数来源**：用户在前端 UI 中手动设置，默认值 65。

```
┌─────────────────────────────────────────────────────┐
│ 定时任务 (cron: * * * * * 每分钟)                   │
│   0. 检查是否有任务正在执行（防止重叠）             │
│      - 如果上一次未完成，跳过本次执行               │
│   1. 读取 monitor_config 表，获取 enabled=1 的联赛  │
│   2. 遍历每个 market，调用 syncMarketEvents(market, minScore) │
│      - 复用现有采集逻辑                             │
│      - 添加限流重试: 429 时等待 2s 后重试           │
│   3. 采集完成后写入 smart_money_positions 表        │
└─────────────────────────────────────────────────────┘
```

**任务冲突处理**：使用 `isRunning` 标志位，如果上一次任务未完成，跳过本次执行。

**耗时估算**：监控 2 个联赛约 50 用户，每用户 300ms，总计约 15-20 秒，1 分钟间隔足够。

**前端控制采集**：
```
用户在监控页面设置联赛和分数阈值
     ↓
POST /api/smart-money/monitor/config
Body: { 
  configs: [
    { market: 'NBA', enabled: true, minScore: 65 },
    { market: 'NFL', enabled: true, minScore: 70 },
    { market: 'NHL', enabled: false, minScore: 70 }
  ]
}
     ↓
更新 monitor_config 表
     ↓
下次定时任务执行时，按配置采集
```

**采集职责单一**：只负责从 Data API 拉取数据并写入数据库，页面不开着也会持续采集。

---

### 查询数据流（GET /api/smart-money/monitor）

**触发方式**：前端每 30 秒轮询

```
GET /api/smart-money/monitor?markets=NBA,NFL
     ↓
┌─────────────────────────────────────────────────────┐
│ Step 1: 从 events 表获取时间窗口内的比赛           │
│   eventRepository.getEventsByTimeWindow(markets)    │
│   - 筛选: enddate 在 [now-12h, now+12h] 范围内      │
│   - 筛选: tags 匹配选中的联赛                       │
│   - 返回: eventIds[] + 比赛基本信息                 │
└─────────────────────────────────────────────────────┘
     ↓
┌─────────────────────────────────────────────────────┐
│ Step 2: 用 eventIds 查询 smart_money_positions     │
│   smartMoneyPositionRepository.getByEventIds(ids)   │
│   - WHERE event_id IN (eventIds) AND current_value > 0 │
│   - 返回: 持仓列表                                  │
└─────────────────────────────────────────────────────┘
     ↓
┌─────────────────────────────────────────────────────┐
│ Step 3: 计算变化标记（基于已有字段）                │
│   - 新入场: first_seen_at 在最近 10 分钟内          │
│   - 加仓: size_history 最后值 > 倒数第二值          │
│   - 减仓: size_history 最后值 < 倒数第二值          │
└─────────────────────────────────────────────────────┘
     ↓
返回: { events: [...], positions: [...] }
     ↓
前端渲染 + 变化高亮
```

**查询职责单一**：只负责从数据库读取数据并返回，不触发采集。

---

## 前端 UI

**页面路由**: `/monitor` (仅 PC)

```
┌─────────────────────────────────────────────────────────┐
│ 🎯 聪明钱监控中心                         [⏱️ 25s]     │
├─────────────────────────────────────────────────────────┤
│ 联赛配置:                                              │
│   [✓] NBA  分数≥ [65▼]                                 │
│   [✓] NFL  分数≥ [70▼]                                 │
│   [ ] Soccer  分数≥ [65▼]                              │
│   [ ] MLB  分数≥ [65▼]                                 │
│                                        [保存配置]      │
├─────────────────────────────────────────────────────────┤
│ 📅 比赛 (5场)                    最后采集: 15:30:25    │
├─────────────────────────────────────────────────────────┤
│ 🏀 Lakers vs Celtics (进行中)              3人 $2,500  │
│   ├─ [85] 0x1234 跟单王  Lakers +12.5  $800  🔵+$200   │
│   ├─ [78] 0x5678        Lakers ML     $500            │
│   └─ [72] 0xabcd        Celtics ML    $300  🔴-$100   │
└─────────────────────────────────────────────────────────┘
```

**核心功能**：
1. **联赛配置**: 勾选启用 + 下拉选择分数阈值（默认 65）
2. **保存配置**: 点击后 POST 到 `/api/smart-money/monitor/config`，更新 `monitor_config` 表
3. **比赛列表**: 按比赛分组，显示聪明钱汇总
4. **持仓详情**: 展开显示每个聪明钱的具体持仓
5. **变化高亮**: 🟢新入场 🔵加仓 🔴减仓
6. **自动刷新**: 30 秒轮询查询数据

---

## 实现步骤

### Phase 1: 后端 - 定时任务
1. 创建 `monitor_config` 表（空表，用户首次设置时插入）
2. `smart-money-service.ts`: 添加限流重试机制 + `syncMonitorMarkets()` 方法
3. `scheduler.ts`: 添加 `monitor` 定时任务（cron 每分钟，日志类型 `TYPE_MONITOR = 'monitor'`）
4. 创建 `/api/smart-money/monitor/config/route.ts`（GET 获取配置 + POST 更新配置）

### Phase 2: 后端 - 查询 API
5. `event-repository.ts`: 添加 `getEventsByTimeWindow(markets, hoursRange)` 方法
6. `smart-money-position-repository.ts`: 添加 `getByEventIds(eventIds)` 方法
7. 创建 `/api/smart-money/monitor/route.ts`（查询数据）

### Phase 3: PC 端页面
8. 创建 `/app/monitor/page.tsx` 监控中心页面
9. 实现联赛选择器（勾选后更新配置）+ 比赛列表 + 持仓详情 + 变化高亮

### Phase 4: 导航菜单
10. 在 `Navigation.tsx` 添加 "监控" 入口，位于 "比赛列表" 后面
    ```typescript
    { href: '/', label: '比赛列表' },
    { href: '/monitor', label: '监控' },  // 新增
    { href: '/profiles', label: '用户画像' },
    ```

---

## 关键设计决策

| 决策点 | 选择 | 原因 |
|--------|------|------|
| 采集方式 | 后台定时任务 | 页面不开着也能持续采集 |
| 采集频率 | 每 1 分钟 (cron) | 与现有框架一致，耗时约 15-20 秒 |
| 配置存储 | 数据库表 | 持久化，重启不丢失 |
| 查询方式 | 先查 events 再查 positions | 避免 JOIN，性能更好 |
| 时间窗口 | 前后 12 小时 | 覆盖进行中 + 即将开始的比赛 |
| 限流处理 | 429 重试 | 应对 150 req/10s 限制 |

---

## 预估工作量

- Phase 1: 1 小时
- Phase 2: 2-3 小时  
- Phase 3: 0.5 小时

**总计: 约 3-4 小时**
