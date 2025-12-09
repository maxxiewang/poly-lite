# 网络问题排查指南

## 🔴 错误信息

```
❌ 获取事件失败: TypeError: terminated
[cause]: SocketError: other side closed
```

## 🔍 问题分析

### 1. Socket 信息
```
localAddress: '198.18.0.1'
localPort: 61200
remoteAddress: '198.18.0.99'
remotePort: 443
```

**问题**: 这些是私有 IP 地址，说明你的网络环境可能使用了：
- ✅ VPN
- ✅ 代理服务器
- ✅ 网络防火墙

### 2. 错误原因
- 外部 API 服务器主动关闭连接
- 代理/VPN 中断连接
- 请求超时
- 网络不稳定

## 🔧 解决方案

### 方案 1: 已实现 - 重试机制 ✅

代码已更新，增加了：
- ✅ 自动重试 3 次
- ✅ 30 秒超时控制
- ✅ 递增等待时间 (2s, 4s)
- ✅ 详细错误日志

### 方案 2: 检查网络环境

#### 2.1 测试外部 API 连接

在命令行测试：

```bash
# 测试 1: 直接访问
curl https://polymarketanalytics.com/api/home-events?type=endingSoon

# 测试 2: 查看响应头
curl -I https://polymarketanalytics.com/api/home-events?type=endingSoon

# 测试 3: 使用 PowerShell
Invoke-WebRequest -Uri "https://polymarketanalytics.com/api/home-events?type=endingSoon" -UseBasicParsing
```

#### 2.2 检查代理设置

```bash
# 查看环境变量
echo $env:HTTP_PROXY
echo $env:HTTPS_PROXY

# 如果有代理，可能需要配置 Node.js
# 在 .env.local 文件中添加：
HTTP_PROXY=http://your-proxy:port
HTTPS_PROXY=http://your-proxy:port
```

#### 2.3 关闭 VPN 测试

如果你使用了 VPN，尝试：
1. 暂时关闭 VPN
2. 重新运行 `npm run dev`
3. 测试 SYNC 功能

### 方案 3: 使用备用 API 或缓存

如果外部 API 不稳定，可以考虑：

#### 3.1 添加本地缓存

```typescript
// 缓存外部 API 响应 5 分钟
let cachedEvents: PolymarketEvent[] | null = null
let cacheTime: number = 0
const CACHE_DURATION = 5 * 60 * 1000 // 5 分钟

async getHomeEvents(eventType: string = 'endingSoon') {
  // 检查缓存
  if (cachedEvents && Date.now() - cacheTime < CACHE_DURATION) {
    console.log('✅ 使用缓存数据')
    return cachedEvents
  }
  
  // 请求新数据
  const events = await this.fetchFromAPI(eventType)
  
  // 更新缓存
  if (events.length > 0) {
    cachedEvents = events
    cacheTime = Date.now()
  }
  
  return events
}
```

#### 3.2 降级策略

```typescript
// 如果外部 API 失败，从数据库读取最近的数据
if (events.length === 0) {
  console.log('⚠️ 外部 API 失败，使用数据库现有数据')
  // 不同步新数据，直接返回成功
  return NextResponse.json({
    message: '外部 API 暂时不可用，显示现有数据',
    fetched: 0,
    filtered: 0,
    saved: 0
  })
}
```

## 📊 监控和日志

### 查看详细日志

现在 SYNC 时会输出：

```
🌐 请求外部 API (尝试 1/3): https://polymarketanalytics.com/api/home-events?type=endingSoon
✅ 获取到 752 个事件
```

或者失败时：

```
🌐 请求外部 API (尝试 1/3): https://...
❌ 获取事件失败 (尝试 1/3): terminated
⏳ 等待 2000ms 后重试...
🌐 请求外部 API (尝试 2/3): https://...
✅ 获取到 752 个事件
```

### 查看日志位置

在运行 `npm run dev` 的终端窗口中查看。

## 🎯 建议

### 短期解决方案
1. ✅ 使用已实现的重试机制
2. ✅ 增加超时时间（已设置 30 秒）
3. ✅ 查看终端日志，确认重试是否成功

### 长期解决方案
1. 添加本地缓存机制
2. 实现降级策略
3. 考虑使用备用数据源
4. 添加健康检查和监控

## 🔄 测试步骤

1. **重启 Next.js 服务器**
   ```bash
   # 停止当前服务
   Ctrl + C
   
   # 重新启动
   npm run dev
   ```

2. **测试 SYNC 功能**
   - 打开浏览器: http://localhost:3000
   - 点击 SYNC 按钮
   - 查看终端日志

3. **观察日志输出**
   - 如果看到 "尝试 1/3"、"尝试 2/3" 等信息，说明重试机制在工作
   - 如果最终成功，会显示 "✅ 获取到 XXX 个事件"
   - 如果全部失败，会显示 "❌ 所有重试都失败"

## ⚠️ 注意事项

1. **不要频繁点击 SYNC**
   - 已有 200ms 请求间隔限制
   - 频繁请求可能被外部 API 限流

2. **网络环境**
   - 确保网络连接稳定
   - 如果使用 VPN/代理，确保配置正确

3. **防火墙**
   - 确保 Node.js 可以访问外部 HTTPS 网站
   - 检查防火墙规则
