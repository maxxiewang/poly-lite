# 后端迁移说明

## 已完成的工作

### 1. 数据库层
- ✅ 创建 `database/db.ts` - SQLite 连接管理
- ✅ 创建 `database/repositories/event-repository.ts` - 事件数据访问层

### 2. API Routes
- ✅ `GET /api/events` - 获取比赛列表
- ✅ `GET /api/events/[id]` - 获取比赛详情

### 3. 前端调整
- ✅ 修改 API baseURL 从 `/api/backend` 到 `/api`

## 需要安装的依赖

```bash
cd e:\Python_app\poly-lite\next
npm install better-sqlite3 @types/better-sqlite3
```

## 数据库路径

数据库文件位于项目根目录：
```
e:\Python_app\poly-lite\poly_data.db
```

Next.js 通过相对路径访问：
```typescript
const DB_PATH = path.join(process.cwd(), '..', 'poly_data.db')
```

## API 对比

### 原 FastAPI
```
GET http://localhost:8000/api/events/
```

### 新 Next.js
```
GET http://localhost:3000/api/events
```

## 测试步骤

1. 安装依赖
```bash
npm install better-sqlite3 @types/better-sqlite3
```

2. 重启 Next.js 开发服务器
```bash
npm run dev
```

3. 访问 http://localhost:3000

4. 点击 "Sync" 按钮（仍然需要 FastAPI 后端运行）

5. 查看比赛列表是否正常显示

## 架构说明

### 当前架构（混合模式）

```
┌─────────────┐
│   Browser   │
└──────┬──────┘
       │
       ↓
┌─────────────────────┐
│   Next.js Frontend  │  (http://localhost:3000)
│   + API Routes      │
└──────┬──────────────┘
       │
       ├─→ 读取数据: Next.js API → SQLite
       │
       └─→ 同步数据: 仍需 FastAPI (http://localhost:8000)
                    (因为包含复杂的外部 API 调用逻辑)
```

### 已迁移的 API

| API | 状态 | 说明 |
|-----|------|------|
| GET /api/events | ✅ 已迁移 | 从 SQLite 读取比赛列表 |
| GET /api/events/[id] | ✅ 已迁移 | 从 SQLite 读取比赛详情 |
| POST /api/events/sync | ⏸️ 待迁移 | 需要迁移外部 API 调用逻辑 |
| GET /api/events/[id]/positions | ⏸️ 待迁移 | 需要迁移持仓查询逻辑 |
| POST /api/events/[id]/sync-positions | ⏸️ 待迁移 | 需要迁移外部 API 调用逻辑 |

## 下一步计划

### 阶段 1: 基础读取 API（当前）
- ✅ 获取比赛列表
- ✅ 获取比赛详情
- ⏸️ 获取持仓信息

### 阶段 2: 外部 API 调用
- ⏸️ 迁移 Polymarket Analytics 服务
- ⏸️ 同步比赛数据
- ⏸️ 同步持仓数据

### 阶段 3: 完全独立
- ⏸️ 移除对 FastAPI 的依赖
- ⏸️ 所有功能在 Next.js 中实现

## 注意事项

1. **better-sqlite3 需要编译**
   - 需要 Python 和 Visual Studio Build Tools
   - 如果安装失败，可以尝试 `npm install --build-from-source`

2. **数据库文件权限**
   - 确保 Next.js 进程有读写权限

3. **并发访问**
   - better-sqlite3 使用 WAL 模式支持并发读取
   - 写入操作会自动加锁

4. **性能优化**
   - 使用单例模式管理数据库连接
   - 使用 prepared statements 提高查询性能

## 故障排查

### 错误: 找不到数据库文件

检查路径是否正确：
```typescript
console.log('数据库路径:', DB_PATH)
```

### 错误: better-sqlite3 安装失败

尝试：
```bash
npm install --build-from-source better-sqlite3
```

或使用预编译版本：
```bash
npm install better-sqlite3 --force
```

### 错误: 数据库锁定

确保没有其他进程（如 FastAPI）正在写入数据库。
