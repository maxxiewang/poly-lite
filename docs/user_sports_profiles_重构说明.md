# user_sports_profiles 表重构说明

## 重构目标

将 `user_sports_profiles` 表从**单用户单记录**改为**按市场细分存储**，类似 `user_market_stats` 表的设计。

## 新表结构

### 主键变更
- **旧设计**: `trader_id` (单主键)
- **新设计**: `(trader_id, market)` (联合主键)

### 字段说明

```sql
CREATE TABLE user_sports_profiles (
    trader_id TEXT NOT NULL,           -- 交易员 ID
    market TEXT NOT NULL,               -- 市场名称（NFL, NBA, MLB, Soccer, etc.）
    trader_name TEXT,
    
    -- V12.2 评分（按市场单独计算）
    smart_score REAL DEFAULT 0,
    smart_level TEXT DEFAULT 'NOISE',
    smart_label TEXT DEFAULT '',
    pf_raw REAL DEFAULT 0,
    pf_score REAL DEFAULT 0,
    wilson_score REAL DEFAULT 0,
    scale_factor REAL DEFAULT 0,
    heavy_trades_count INTEGER DEFAULT 0,
    
    -- 套利检测（全局检测，每个市场相同）
    arbitrage_level TEXT DEFAULT 'NORMAL',
    arbitrage_score REAL DEFAULT 0,
    arbitrage_reason TEXT,
    
    -- 该市场的统计数据
    market_positions_count INTEGER DEFAULT 0,
    market_invested REAL DEFAULT 0,
    market_gain REAL DEFAULT 0,
    market_median REAL DEFAULT 0,
    market_win_rate REAL DEFAULT 0,
    
    -- 基础信息
    active_positions INTEGER DEFAULT 0,
    
    created_at TEXT,
    last_updated_at TEXT,
    
    PRIMARY KEY (trader_id, market)
)
```

## 数据示例

### 旧设计（一个用户一条记录）
```json
{
  "trader_id": "0x123...",
  "smart_score": 68.5,
  "smart_level": "VETERAN",
  "market_distribution": "{\"NFL\": 15, \"NBA\": 10, \"MLB\": 5}"
}
```

### 新设计（一个用户多条记录，按市场分）
```json
[
  {
    "trader_id": "0x123...",
    "market": "NFL",
    "smart_score": 75.2,
    "smart_level": "ALPHA",
    "market_positions_count": 15,
    "market_invested": 5000,
    "market_gain": 1250
  },
  {
    "trader_id": "0x123...",
    "market": "NBA",
    "smart_score": 52.8,
    "smart_level": "WHALE",
    "market_positions_count": 10,
    "market_invested": 3000,
    "market_gain": -150
  },
  {
    "trader_id": "0x123...",
    "market": "MLB",
    "smart_score": 68.3,
    "smart_level": "VETERAN",
    "market_positions_count": 5,
    "market_invested": 1000,
    "market_gain": 200
  }
]
```

## 代码变更

### 1. Repository 方法变更

#### 旧方法（已废弃）
```typescript
// 返回单个画像
analyzeAndSaveSportsProfile(
  traderId: string,
  traderName: string,
  dashboard: {...},
  allSportsPositions: SportsPosition[]
): UserSportsProfile
```

#### 新方法
```typescript
// 返回多个市场的画像数组
analyzeAndSaveSportsProfiles(
  traderId: string,
  traderName: string,
  dashboard: {...},
  allSportsPositions: SportsPosition[]
): UserSportsProfile[]
```

#### 新增查询方法
```typescript
// 获取用户在某个市场的画像
getSportsProfile(traderId: string, market: string): UserSportsProfile | null

// 获取用户在所有市场的画像
getAllMarketsForTrader(traderId: string): UserSportsProfile[]

// 获取用户在某个市场的持仓
getMarketPositions(traderId: string, market: string): SportsPosition[]
```

### 2. API 接口变更

#### POST /api/events/{id}/collect-top-holders
**变更**: 返回结果中增加市场信息

```typescript
// 旧返回
{
  trader_id: string,
  smart_score: number,
  smart_level: string
}

// 新返回
{
  trader_id: string,
  markets_count: number,      // 新增：市场数量
  top_market: string,          // 新增：最高分市场
  smart_score: number,         // 最高分市场的评分
  smart_level: string
}
```

#### GET /api/profiles/{traderId}
**变更**: 返回所有市场的画像

```typescript
// 旧返回
{
  profile: UserSportsProfile,
  positions: SportsPosition[]
}

// 新返回
{
  profiles: UserSportsProfile[],    // 所有市场的画像
  top_profile: UserSportsProfile,   // 最高分市场
  positions: SportsPosition[]
}
```

#### GET /api/profiles
**新增参数**: `market` - 按市场筛选

```
GET /api/profiles?market=NFL&minScore=60&limit=20
```

## 业务价值

### 1. **更精准的专家识别**
- 可以识别某个用户在哪个市场是专家
- 例如：用户在 NFL 是 ALPHA，但在 NBA 是 NOISE

### 2. **市场专注度分析**
- 查看用户在哪些市场有持仓
- 分析用户的市场偏好和专长

### 3. **跟单策略优化**
- 只跟单用户在其擅长市场的交易
- 避免盲目跟单所有市场

### 4. **数据对比**
- 与 `user_market_stats` 表对比
- `user_market_stats`: 基础统计数据（ROI, 胜率等）
- `user_sports_profiles`: Smart Score 评分（更复杂的算法）

## 迁移步骤

### 1. 执行数据库迁移
```bash
python backend/tmp/migrate_refactor_sports_profiles.py
```

### 2. 重启 Next.js 服务器
```bash
cd next
npm run dev
```

### 3. 重新采集数据
旧数据已备份到 `user_sports_profiles_backup` 表，新表为空，需要重新采集。

## 注意事项

1. ✅ 旧数据已自动备份到 `user_sports_profiles_backup`
2. ✅ 初始化脚本已更新，未来不会出现结构不一致
3. ⚠️ 需要重新采集数据以填充新表
4. ⚠️ 前端如果有直接调用旧 API 的地方需要适配

## 相关文件

- **数据库迁移**: `backend/tmp/migrate_refactor_sports_profiles.py`
- **初始化脚本**: `backend/tmp/init_sqlite_db.py`
- **Repository**: `next/database/repositories/user-sports-profile-repository.ts`
- **采集 API**: `next/app/api/events/[id]/collect-top-holders/route.ts`
- **查询 API**: 
  - `next/app/api/profiles/route.ts`
  - `next/app/api/profiles/[id]/route.ts`

## 查询示例

### 查询用户在所有市场的表现
```
GET /api/profiles/0x123...
```

### 查询 NFL 市场的顶级专家
```
GET /api/profiles?market=NFL&level=ALPHA&limit=10
```

### 查询某市场高分用户
```
GET /api/profiles?market=NBA&minScore=70&orderBy=smart_score&limit=20
```
