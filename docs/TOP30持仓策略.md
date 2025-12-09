# TOP 30 持仓策略

## 问题背景

原来的逻辑会将所有持仓数据（可能几百条）全部保存到 `event_positions` 表，导致：
- ❌ 数据库体积过大
- ❌ 查询效率低
- ❌ 大部分数据用不到（小额持仓意义不大）

## 解决方案

**只保留每个事件的 TOP 30 持仓**（按 `current_value` 排序）

### 为什么是 TOP 30？

1. **足够的样本量**
   - 30 个用户足以代表该事件的主要参与者
   - 覆盖了绝大部分资金量

2. **合理的数据量**
   - 100 个事件 × 30 条 = 3000 条记录
   - 相比全量（可能 10 万+条），大幅减少存储

3. **业务需求**
   - "采集 TOP 持仓者"功能只需要头部用户
   - 小额持仓用户的画像价值较低

### 为什么按 `current_value` 排序？

- ✅ **current_value**：当前持仓价值，代表用户对该事件的**当前投入**
- ❌ `invested_usd`：历史投入，可能已经卖出
- ❌ `overall_gain_usd`：盈亏，可能是负数

**示例：**
```
用户A: invested_usd = $1000, current_value = $100 (已卖出大部分)
用户B: invested_usd = $500,  current_value = $800 (持续加仓)

按 current_value 排序 → 用户B 更重要 ✅
```

## 实现逻辑

### 修改文件

`next/app/api/events/[id]/sync-positions/route.ts`

### 核心代码

```typescript
// 1. 获取所有持仓
const positions = await polymarketAnalytics.getEventPositions(eventId)

// 2. 按 current_value 排序，只保留 TOP 30
const sortedPositions = positions
  .sort((a, b) => (b.current_value || 0) - (a.current_value || 0))
  .slice(0, 30)

// 3. 删除旧数据
positionRepository.deleteEventPositions(eventId)

// 4. 保存 TOP 30
positionRepository.batchCreateOrUpdatePositions(sortedPositions)
```

### 日志输出

```
📡 同步比赛 60054 的持仓数据...
📥 外部 API 返回 340 条持仓
🔝 筛选 TOP 30 持仓（按 current_value 排序）...
  ├─ 原始数据: 340 条
  └─ 保留 TOP: 30 条
🗑️ 删除旧持仓数据...
💾 保存 TOP 30 条持仓数据...
✅ 成功同步 30 条持仓数据
```

## 数据对比

### 修改前

| 事件 | 原始数据 | 保存数据 | 数据库占用 |
|------|----------|----------|------------|
| Event A | 340 条 | 340 条 | 100% |
| Event B | 520 条 | 520 条 | 100% |
| Event C | 180 条 | 180 条 | 100% |
| **总计** | **1040 条** | **1040 条** | **100%** |

### 修改后

| 事件 | 原始数据 | 保存数据 | 数据库占用 |
|------|----------|----------|------------|
| Event A | 340 条 | 30 条 | 8.8% ✅ |
| Event B | 520 条 | 30 条 | 5.8% ✅ |
| Event C | 180 条 | 30 条 | 16.7% ✅ |
| **总计** | **1040 条** | **90 条** | **8.7%** ✅ |

**节省空间：91.3%** 🎉

## 影响分析

### ✅ 不受影响的功能

1. **采集 TOP 持仓者**
   - 本来就只需要头部用户
   - 30 个足够

2. **用户画像分析**
   - 只分析有价值的用户
   - 小额用户意义不大

3. **事件统计**
   - TOP 30 已经覆盖了主要资金
   - 统计结果依然有代表性

### ⚠️ 可能受影响的功能

1. **完整持仓列表展示**
   - 如果前端需要展示所有持仓
   - 解决方案：直接调用外部 API（不存数据库）

2. **历史数据回溯**
   - 只保留最新的 TOP 30
   - 历史的非 TOP 30 数据会丢失
   - 解决方案：如果需要历史数据，可以单独存档

## 优化建议

### 1. 可配置的 TOP N

```typescript
// 允许前端指定保留数量
const topN = parseInt(searchParams.get('top_n') || '30')
const sortedPositions = positions
  .sort((a, b) => (b.current_value || 0) - (a.current_value || 0))
  .slice(0, topN)
```

### 2. 多维度排序

```typescript
// 允许按不同字段排序
const sortBy = searchParams.get('sort_by') || 'current_value'
const sortedPositions = positions
  .sort((a, b) => (b[sortBy] || 0) - (a[sortBy] || 0))
  .slice(0, 30)
```

### 3. 阈值过滤

```typescript
// 只保留 current_value > $100 的持仓
const filteredPositions = positions
  .filter(p => (p.current_value || 0) > 100)
  .sort((a, b) => (b.current_value || 0) - (a.current_value || 0))
  .slice(0, 30)
```

## 测试

### 1. 单元测试

```bash
python test_top30_logic.py
```

### 2. 集成测试

```bash
# 1. 启动服务
cd next && npm run dev

# 2. 同步持仓
curl -X POST http://localhost:3000/api/events/60054/sync-positions

# 3. 查看日志
# 应该看到 "保留 TOP: 30 条"
```

### 3. 数据验证

```sql
-- 检查每个事件的持仓数量
SELECT event_id, COUNT(*) as count
FROM event_positions
GROUP BY event_id;

-- 应该都是 30 条（或更少，如果原始数据不足 30）
```

## 总结

- ✅ **大幅减少数据库占用**（节省 91%+）
- ✅ **提升查询效率**
- ✅ **保留最有价值的数据**
- ✅ **不影响核心功能**
- ⚠️ **需要注意历史数据丢失**

这是一个合理的优化策略，适合当前的业务需求。
