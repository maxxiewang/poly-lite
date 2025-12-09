# 🔧 数据库查询问题修复

## 问题描述

**现象：**
- 数据库里有 11-23 和 11-24 的数据
- API 返回的数据只到 11-22，没有 11-23 和 11-24 的

**用户反馈：**
> "返回的接口里面的数据，好像只到 2025-11-22号，没有23号的，但是库里明明有"

## 根本原因分析

### 数据库实际数据分布

```sql
SELECT DATE(enddate) as date, COUNT(*) as count 
FROM events 
WHERE is_sports_game = 1 AND volume > 10000 
GROUP BY DATE(enddate) 
ORDER BY date DESC
```

**结果：**
```
2025-11-24: 5 条
2025-11-23: 96 条
2025-11-22: 118 条
2025-11-21: 26 条
2025-11-20: 19 条
2025-11-19: 24 条
2025-11-18: 48 条
...更早的数据
```

### 原始查询逻辑的问题

**文件：** `database/repositories/event-repository.ts`

**原始代码：**
```typescript
const query = `
  SELECT * FROM events
  WHERE is_sports_game = 1 AND volume >= ?
  ORDER BY enddate ASC, volume DESC
  LIMIT ?
`
```

**问题分析：**

1. **没有过滤历史数据**
   - 查询包含了所有历史比赛（11-17, 11-18, 11-19...）
   - 这些比赛已经结束，但仍在数据库中

2. **ORDER BY enddate ASC**
   - 按时间升序排序，最早的比赛排在前面

3. **LIMIT 200**
   - 只返回前 200 条记录

**结果：**
```
查询返回：
- 11-17 的比赛（已结束）
- 11-18 的比赛（已结束）
- 11-19 的比赛（已结束）
- 11-20 的比赛（已结束）
- 11-21 的比赛（已结束）
- 11-22 的 118 条（已结束）
- 11-23 的前 82 条（部分已结束）
  ↑ 到这里已经 200 条了！

被截断：
- 11-23 的后 14 条 ❌
- 11-24 的 5 条 ❌
```

### 为什么前端看不到数据？

即使 API 返回了 200 条，前端还有筛选：

```typescript
// 过滤已开始的比赛
if (hideStartedEvents) {
  filtered = filtered.filter(e => {
    const eventTime = new Date(e.enddate + 'Z').getTime()
    return eventTime > Date.now()  // 只保留未来的比赛
  })
}
```

**结果：**
- API 返回的 200 条大部分是历史数据
- 前端过滤后只剩下很少的未来比赛
- 11-23 和 11-24 的数据根本没有被查询出来

## 修复方案

### 在数据库层面过滤历史数据

**修改：** `database/repositories/event-repository.ts`

```typescript
getActiveSportsEvents(filters: EventFilters = {}): Event[] {
  const db = getDatabase()
  
  const whereClauses: string[] = ['is_sports_game = 1', 'volume >= ?']
  const params: any[] = [minVolume]
  
  // ✅ 添加：只查询未来的比赛
  const now = new Date().toISOString().replace('T', ' ').substring(0, 19)
  whereClauses.push('enddate > ?')
  params.push(now)
  
  const query = `
    SELECT * FROM events
    WHERE ${whereClauses.join(' AND ')}
    ORDER BY enddate ASC, volume DESC
    LIMIT ?
  `
  
  return db.prepare(query).all(...params)
}
```

### 修复效果

**修复前：**
```sql
WHERE is_sports_game = 1 AND volume >= 10000
ORDER BY enddate ASC
LIMIT 200

-- 返回：11-17 到 11-23 的前 82 条
```

**修复后：**
```sql
WHERE is_sports_game = 1 
  AND volume >= 10000 
  AND enddate > '2025-11-23 06:10:00'  -- 当前时间（UTC）
ORDER BY enddate ASC
LIMIT 200

-- 返回：11-23 的后面比赛 + 11-24 的所有比赛
```

## 验证结果

### API 测试

**请求：**
```bash
GET /api/events?min_volume=10000&limit=10
```

**返回（前5条）：**
```
event_id  title                                          enddate
66188     SC Heerenveen vs. AZ                           2025-11-23 11:15:00
77395     Hellas Verona FC vs. Parma Calcio 1913         2025-11-23 11:30:00
65923     Sheffield Wednesday FC vs. Sheffield United FC 2025-11-23 12:00:00
66325     FK Pari Nizhnii Novgorod vs. FK Zenit          2025-11-23 12:15:00
66207     Hurricanes vs. Sabres                          2025-11-23 13:00:00
```

**返回（最后5条）：**
```
event_id  title                     enddate
83563     Trail Blazers vs. Thunder 2025-11-24 00:00:00
83566     Spurs vs. Suns            2025-11-24 01:00:00
83569     Lakers vs. Jazz           2025-11-24 01:00:00
87840     FC Juárez vs. CF Pachuca  2025-11-24 01:00:00
82603     Buccaneers vs. Rams       2025-11-24 01:20:00
```

✅ **成功返回 11-23 和 11-24 的数据！**

### 终端日志

```
🔍 SQL 查询条件: is_sports_game = 1 AND volume >= ? AND enddate > ?
📊 参数: [ 10000, '2025-11-23 06:10:23' ]
✅ 查询结果: 101 条记录
📝 第一条: SC Heerenveen vs. AZ (2025-11-23 11:15:00)
📝 最后一条: Buccaneers vs. Rams (2025-11-24 01:20:00)
```

## 性能优化建议

### 1. 添加索引

```sql
CREATE INDEX idx_events_query 
ON events(is_sports_game, volume, enddate);
```

这样可以加速查询：
```sql
WHERE is_sports_game = 1 AND volume >= 10000 AND enddate > '...'
```

### 2. 定期清理历史数据

可以添加一个定时任务，删除 30 天前的历史数据：

```typescript
// 清理 30 天前的数据
const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  .toISOString()
  .replace('T', ' ')
  .substring(0, 19)

db.prepare(`
  DELETE FROM events 
  WHERE enddate < ?
`).run(thirtyDaysAgo)
```

### 3. 分页优化

如果未来数据量很大，可以添加游标分页：

```typescript
interface PaginationFilters extends EventFilters {
  cursor?: string  // 上一页最后一条的 enddate
}

// 查询时
if (cursor) {
  whereClauses.push('enddate > ?')
  params.push(cursor)
}
```

## 总结

### 问题根源
- ❌ 数据库查询包含大量历史数据
- ❌ LIMIT 200 截断了未来的数据
- ❌ 前端过滤历史数据后，剩余数据很少

### 解决方案
- ✅ 数据库层面过滤：`enddate > 当前时间`
- ✅ 只返回未来的比赛
- ✅ 前端无需再过滤历史数据

### 效果
- ✅ API 返回正确的未来比赛数据
- ✅ 包含 11-23 和 11-24 的所有比赛
- ✅ 查询性能更好（数据量更少）
