# Gamma API 字段映射

## API 接口

```
GET https://gamma-api.polymarket.com/events/{event_id}
```

## 返回字段（GammaEvent）

### 完整字段列表

| 字段 | 类型 | 说明 | 是否存储 |
|------|------|------|----------|
| `id` | string | 事件 ID | ✅ 存为 `event_id` |
| `title` | string | 事件标题 | ✅ |
| `slug` | string | URL slug | ❌ 不存储 |
| `description` | string | 事件描述 | ❌ 不存储 |
| `startDate` | string | Event 创建时间 | ✅ 存为 `start_date` |
| `creationDate` | string | 创建时间戳 | ❌ 不存储 |
| **`endDate`** | **string** | **比赛时间** ⭐ | ✅ 存为 `end_date` |
| `image` | string | 图片 URL | ❌ 不存储 |
| `icon` | string | 图标 URL | ✅ |
| `tags` | Array<Tag> | 标签数组 | ✅ 转为字符串 |
| `volume` | number | 交易量 | ✅ |
| `liquidity` | number | 流动性 | ❌ 不存储 |
| `active` | boolean | 是否活跃 | ❌ 不存储 |
| `closed` | boolean | 是否关闭 | ❌ 不存储 |

### Tag 对象结构

```typescript
{
  id: string
  label: string      // 例如: "Sports", "NBA"
  slug: string
}
```

## 存储字段（event_info 表）

### 表结构

```sql
CREATE TABLE event_info (
  event_id TEXT PRIMARY KEY,      -- 来自 API: id
  title TEXT,                     -- 来自 API: title
  end_date TEXT,                  -- 来自 API: endDate ⭐
  start_date TEXT,                -- 来自 API: startDate
  tags TEXT,                      -- 来自 API: tags (转为字符串)
  volume REAL DEFAULT 0,          -- 来自 API: volume
  icon TEXT,                      -- 来自 API: icon
  created_at TEXT,                -- 本地: 缓存时间
  updated_at TEXT                 -- 本地: 更新时间
);
```

### 字段映射

| 数据库字段 | API 字段 | 转换逻辑 |
|-----------|----------|----------|
| `event_id` | `id` | 直接映射 |
| `title` | `title` | 直接映射 |
| **`end_date`** | **`endDate`** | **直接映射** ⭐ |
| `start_date` | `startDate` | 直接映射 |
| `tags` | `tags` | `tags.map(t => t.label).join('; ')` |
| `volume` | `volume` | 直接映射 |
| `icon` | `icon` | 直接映射（可为 null） |
| `created_at` | - | `new Date().toISOString()` |
| `updated_at` | - | `new Date().toISOString()` |

## 代码实现

### 1. API 调用（polymarket-gamma.ts）

```typescript
export interface GammaEvent {
  id: string
  title: string
  slug: string
  description?: string
  startDate: string      // Event 创建时间
  creationDate: string
  endDate: string        // 比赛时间 ✅
  image?: string
  icon?: string
  tags?: Array<{ id: string; label: string; slug: string }>
  volume: number
  liquidity?: number
  active: boolean
  closed: boolean
}

async getEventById(eventId: string): Promise<GammaEvent | null> {
  const url = `${this.baseURL}/events/${eventId}`
  const response = await fetch(url)
  const data = await response.json()
  return data as GammaEvent  // 返回完整对象
}
```

### 2. 保存到数据库（event-info-repository.ts）

```typescript
save(event: GammaEvent): EventInfo {
  const db = getDatabase()
  const now = new Date().toISOString()
  
  // 提取 tags（转为字符串）
  const tags = event.tags?.map(t => t.label).join('; ') || ''
  
  const stmt = db.prepare(`
    INSERT INTO event_info 
    (event_id, title, end_date, start_date, tags, volume, icon, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(event_id) DO UPDATE SET
      title = excluded.title,
      end_date = excluded.end_date,
      start_date = excluded.start_date,
      tags = excluded.tags,
      volume = excluded.volume,
      icon = excluded.icon,
      updated_at = excluded.updated_at
  `)
  
  stmt.run(
    event.id,           // → event_id
    event.title,        // → title
    event.endDate,      // → end_date ⭐
    event.startDate,    // → start_date
    tags,               // → tags (已转换)
    event.volume,       // → volume
    event.icon || null, // → icon
    now,                // → created_at
    now                 // → updated_at
  )
}
```

### 3. 使用 end_date（event-time-enricher.ts）

```typescript
// 从缓存读取 end_date
const cached = eventInfoRepository.batchGetByIds(eventIds)

needCache.forEach(pos => {
  const info = cached.get(pos.event_id!)
  if (info) {
    pos.event_time = info.end_date  // 使用 end_date ⭐
    stats.fromCache++
  }
})
```

## 实际数据示例

### API 返回（JSON）

```json
{
  "id": "60054",
  "title": "Clippers vs. 76ers (2025-11-18)",
  "slug": "clippers-vs-76ers-2025-11-18",
  "description": "Will the Clippers win?",
  "startDate": "2025-11-01T00:00:00Z",
  "creationDate": "2025-11-01T00:00:00Z",
  "endDate": "2025-11-18T23:59:59Z",
  "image": "https://...",
  "icon": "https://...",
  "tags": [
    { "id": "1", "label": "Sports", "slug": "sports" },
    { "id": "2", "label": "NBA", "slug": "nba" }
  ],
  "volume": 1234567.89,
  "liquidity": 500000,
  "active": true,
  "closed": false
}
```

### 存储到数据库

```sql
INSERT INTO event_info VALUES (
  '60054',                              -- event_id
  'Clippers vs. 76ers (2025-11-18)',   -- title
  '2025-11-18T23:59:59Z',              -- end_date ⭐
  '2025-11-01T00:00:00Z',              -- start_date
  'Sports; NBA',                        -- tags
  1234567.89,                           -- volume
  'https://...',                        -- icon
  '2025-11-26T13:50:00Z',              -- created_at
  '2025-11-26T13:50:00Z'               -- updated_at
);
```

### 查询结果

```typescript
const eventInfo = eventInfoRepository.getById('60054')

console.log(eventInfo)
// {
//   event_id: '60054',
//   title: 'Clippers vs. 76ers (2025-11-18)',
//   end_date: '2025-11-18T23:59:59Z',  ⭐ 用于 event_time
//   start_date: '2025-11-01T00:00:00Z',
//   tags: 'Sports; NBA',
//   volume: 1234567.89,
//   icon: 'https://...',
//   created_at: '2025-11-26T13:50:00Z',
//   updated_at: '2025-11-26T13:50:00Z'
// }
```

## 为什么只存储这些字段？

### ✅ 存储的字段

| 字段 | 原因 |
|------|------|
| `event_id` | 主键，必需 |
| `title` | 显示用，可能包含日期 |
| **`end_date`** | **核心字段，用于 event_time** ⭐ |
| `start_date` | 辅助字段，可能有用 |
| `tags` | 用于过滤 Sports/Games |
| `volume` | 可能用于排序或统计 |
| `icon` | 显示用 |

### ❌ 不存储的字段

| 字段 | 原因 |
|------|------|
| `slug` | 不需要，可以从 title 生成 |
| `description` | 太长，不常用 |
| `creationDate` | 与 startDate 重复 |
| `image` | 太大，不常用 |
| `liquidity` | 不需要 |
| `active` | 会变化，不适合缓存 |
| `closed` | 会变化，不适合缓存 |

## 核心用途

**最重要的字段：`end_date`**

```typescript
// 用途：作为持仓的 event_time
pos.event_time = eventInfo.end_date

// 排序：按比赛时间倒序
ORDER BY event_time DESC

// 筛选：最近 30 条
LIMIT 30
```

## 总结

| 层级 | 字段数 | 说明 |
|------|--------|------|
| **API 返回** | 14 个字段 | 完整的事件信息 |
| **存储到数据库** | 9 个字段 | 只存储必要字段 |
| **核心使用** | 1 个字段 | `end_date` → `event_time` ⭐ |

**存储策略：**
- ✅ 只存储必要字段（节省空间）
- ✅ 包含核心字段 `end_date`（满足需求）
- ✅ 包含辅助字段（title, tags, volume）
- ✅ 不存储易变字段（active, closed）
- ✅ 不存储大字段（description, image）
