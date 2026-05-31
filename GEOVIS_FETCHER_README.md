# GeoVisEarth 实况数据定时抓取系统

## 📋 功能说明

- 每6分钟自动抓取国内机场的实况天气数据
- 数据存储到 `weather_observations` 表
- 支持手动开关控制
- 完整的日志记录

## 🚀 快速开始

### 1. 测试脚本

```bash
# 查看当前开关状态
python3 geovis_fetcher.py status

# 开启抓取
python3 geovis_fetcher.py on

# 执行一次抓取（测试）
python3 geovis_fetcher.py

# 关闭抓取
python3 geovis_fetcher.py off
```

### 2. 配置Cron定时任务

#### 方式1: 直接编辑crontab

```bash
# 编辑crontab
crontab -e

# 添加以下行（每6分钟执行一次）
*/6 * * * * cd /Users/maxxie/Documents/Projects/Python/poly-lite/poly_data && /usr/bin/python3 geovis_fetcher.py >> logs/cron.log 2>&1
```

#### 方式2: 使用配置文件

```bash
# 复制配置文件到cron目录
sudo cp geovis_fetcher.cron /etc/cron.d/geovis_fetcher

# 查看当前cron任务
crontab -l
```

### 3. 查看日志

```bash
# 查看今天的日志
tail -f logs/geovis_fetcher_$(date +%Y%m%d).log

# 查看cron执行日志
tail -f logs/cron.log
```

## 📊 数据查询

### 查看最新数据

```bash
# 使用SQL查询最新数据
./runsql.sh
```

SQL示例:
```sql
-- 查看最近1小时的观测数据
SELECT 
    city_key,
    temp_c,
    rh_pct,
    weather_text,
    observed_at_local
FROM weather_observations
WHERE source = 'geovis'
    AND observed_at_utc >= datetime('now', '-1 hour')
ORDER BY observed_at_utc DESC
LIMIT 50;
```

### 统计数据

```sql
-- 统计每个机场的数据量
SELECT 
    city_key,
    COUNT(*) as record_count,
    MIN(observed_at_utc) as first_record,
    MAX(observed_at_utc) as last_record
FROM weather_observations
WHERE source = 'geovis'
GROUP BY city_key
ORDER BY record_count DESC;
```

## 🔧 配置说明

### 开关文件

- 文件位置: `geovis_fetcher.switch`
- 内容: `ON` 或 `OFF`
- 手动控制:
  ```bash
  echo "ON" > geovis_fetcher.switch   # 开启
  echo "OFF" > geovis_fetcher.switch  # 关闭
  ```

### 日志文件

- 日志目录: `logs/`
- 日志格式: `geovis_fetcher_YYYYMMDD.log`
- Cron日志: `logs/cron.log`

## 📝 数据字段说明

| 字段 | 说明 | 示例 |
|------|------|------|
| city_key | 机场代码 | ZGSZ |
| temp_c | 温度(°C) | 30.3 |
| rh_pct | 相对湿度(%) | 74 |
| pressure_hpa | 气压 | 1003.0 |
| weather_code | 天气现象编码 | 01 |
| weather_text | 天气现象描述 | 多云 北风 |
| payload_json | 原始JSON数据 | {...} |

## ⚠️ 注意事项

1. **Token有效期**: 确保GeoVisEarth Token有效
2. **数据量**: 每天约12,000条记录，注意定期清理
3. **开关控制**: 即使cron在运行，开关关闭时不会抓取
4. **错误处理**: 失败的请求会记录到日志，不影响其他机场

## 🛠️ 维护命令

```bash
# 查看进程
ps aux | grep geovis_fetcher

# 查看cron服务状态
sudo systemctl status cron  # Linux
# 或
sudo launchctl list | grep cron  # macOS

# 清理30天前的日志
find logs/ -name "geovis_fetcher_*.log" -mtime +30 -delete

# 清理旧数据（保留最近7天）
sqlite3 poly_data.db "DELETE FROM weather_observations WHERE source='geovis' AND observed_at_utc < datetime('now', '-7 days');"
```
