# 数据库初始化指南

## 快速开始

### 方式 1：使用 Shell 脚本（推荐）

```bash
# 重置数据库（清空所有数据并重建）
./reset_db.sh
```

### 方式 2：使用 Python 脚本

```bash
# 1. 首次初始化（仅创建不存在的表）
python init_sqlite_db.py

# 2. 重置数据库（开发环境快捷方式）
python init_sqlite_db.py --reset

# 3. 清空所有数据并重建（需要确认）
python init_sqlite_db.py --drop-all

# 4. 清空所有数据并重建（跳过确认）
python init_sqlite_db.py --drop-all --force
```

## 使用场景

### 场景 1：首次启动项目

```bash
python init_sqlite_db.py
```

- 创建所有必需的表
- 不会删除已有数据
- 安全操作

### 场景 2：开发环境重置

```bash
./reset_db.sh
# 或
python init_sqlite_db.py --reset
```

- 清空所有旧数据
- 重建表结构
- 快速重置环境

### 场景 3：生产环境更新

```bash
python init_sqlite_db.py
```

- 只添加新表
- 保留已有数据
- 安全升级

### 场景 4：修复表结构

```bash
python init_sqlite_db.py --drop-all
# 输入 'YES' 确认
```

- 完全重建数据库
- 修复表结构问题
- 需要手动确认

## 数据库表说明

| 表名                   | 说明                       | 数据来源                 |
| ---------------------- | -------------------------- | ------------------------ |
| `events`               | 比赛数据                   | Polymarket API           |
| `event_positions`      | 比赛持仓分布               | Polymarket API           |
| `user_profiles`        | 用户基础画像               | Polymarket Analytics API |
| `user_positions`       | 用户持仓明细               | Polymarket Analytics API |
| `user_sports_profiles` | 用户 Sports 画像（按市场） | 算法计算                 |
| `user_market_stats`    | 市场统计数据               | 算法计算                 |
| `event_info`           | 比赛详细信息               | Polymarket API           |
| `sync_logs`            | 同步日志                   | 系统记录                 |

## 注意事项

### ⚠️ 数据丢失风险

使用 `--drop-all` 或 `--reset` 会**永久删除**所有数据：

- 所有比赛数据
- 所有用户画像
- 所有持仓记录
- 所有统计数据

### ✅ 安全建议

1. **开发环境**：随意使用 `--reset`
2. **生产环境**：
   - 优先使用无参数模式
   - 使用 `--drop-all` 前务必备份
   - 确认输入 `YES`（全大写）

### 📦 数据备份

```bash
# 备份数据库
cp ../poly_data.db ../poly_data.backup.db

# 恢复数据库
cp ../poly_data.backup.db ../poly_data.db
```

## 常见问题

### Q1: 表结构变化后如何更新？

```bash
# 方式 1：保留数据（推荐）
python init_sqlite_db.py

# 方式 2：清空重建
python init_sqlite_db.py --reset
```

### Q2: 如何查看当前表结构？

```bash
sqlite3 ../poly_data.db ".schema"
```

### Q3: 如何查看表数据量？

```bash
sqlite3 ../poly_data.db "
SELECT
  name as table_name,
  (SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=m.name) as exists,
  (SELECT COUNT(*) FROM " || name || ") as row_count
FROM sqlite_master m
WHERE type='table' AND name NOT LIKE 'sqlite_%'
ORDER BY name;
"
```

### Q4: 脚本执行失败怎么办？

1. 检查数据库文件权限
2. 确认 Python 环境正确
3. 查看错误信息
4. 尝试使用 `--reset` 完全重建

## 开发工作流

### 典型开发流程

```bash
# 1. 重置数据库
./reset_db.sh

# 2. 启动开发服务器
npm run dev

# 3. 访问 http://localhost:3000

# 4. 采集数据
# - 进入比赛列表页
# - 点击「采集 Top Holders」

# 5. 查看结果
# - 进入用户画像列表
# - 查看用户详情
```

### 调试表结构

```bash
# 1. 修改 init_sqlite_db.py 中的表结构
# 2. 重置数据库
python init_sqlite_db.py --reset

# 3. 验证表结构
sqlite3 ../poly_data.db ".schema user_sports_profiles"
```

## 技术细节

### 表结构兼容性处理

脚本会自动处理表结构变化：

1. **添加新字段**：使用 `ALTER TABLE ADD COLUMN`
2. **修改主键**：删除旧表并重建
3. **保留数据**：仅在无参数模式下

示例：

```python
# 检查字段是否存在
cursor.execute("PRAGMA table_info(user_positions)")
columns = [row[1] for row in cursor.fetchall()]
if 'event_time' not in columns:
    cursor.execute("ALTER TABLE user_positions ADD COLUMN event_time TEXT")
```

### 索引优化

脚本会自动创建以下索引：

- 用户 ID 索引（加速查询）
- 比赛 ID 索引（加速关联）
- 时间索引（加速排序）
- 评分索引（加速筛选）

## 相关文档

- [用户画像算法 V12.2](./USER_PROFILE_V12.md)
- [数据库查询优化](./DATABASE_QUERY_FIX.md)
- [后端迁移指南](./BACKEND_MIGRATION.md)
