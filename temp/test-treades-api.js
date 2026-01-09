// 通杀所有类型的机器人（高频交易 HFT、做市商 MM、算法单、甚至自动跟单机器人）
// 获取用户或市场的交易记录
// GET /trades

// 查询参数
// limit: 返回记录数限制，默认100，范围0-10000
// offset: 偏移量，默认0，范围0-10000
// takerOnly: 是否只返回taker交易，默认true
// filterType: 过滤类型，需与filterAmount一起使用，可选值：CASH, TOKENS
// filterAmount: 过滤金额，需与filterType一起使用，范围x >= 0
// market: 条件ID列表（逗号分隔），与eventId互斥，格式：0x前缀64位十六进制字符串
// eventId: 事件ID列表（逗号分隔），与market互斥，范围x >= 1
// user: 用户钱包地址，格式：0x前缀40位十六进制字符，示例："0x56687bf447db6ffa42ffe2204a05edaa20f55839"
// side: 交易方向，可选值：BUY, SELL

// 响应
// 状态码：200
// 内容类型：application/json
// 成功响应字段：
// proxyWallet: 用户钱包地址，格式：0x前缀40位十六进制字符
// side: 交易方向，可选值：BUY, SELL
// asset: 资产标识
// conditionId: 条件ID，格式：0x前缀64位十六进制字符串
// size: 交易数量
// price: 交易价格
// timestamp: 时间戳（int64）
// title: 标题
// slug: URL标识
// icon: 图标URL
// eventSlug: 事件URL标识
// outcome: 结果
// outcomeIndex: 结果索引
// name: 用户名
// pseudonym: 昵称
// bio: 简介
// profileImage: 头像URL
// profileImageOptimized: 优化后的头像URL
// transactionHash: 交易哈希

// 获取用户链上活动记录
// GET /activity

// 查询参数
// limit: 返回记录数限制，默认100，范围0-500
// offset: 偏移量，默认0，范围0-10000
// user: 用户钱包地址（必需），格式：0x前缀40位十六进制字符，示例："0x56687bf447db6ffa42ffe2204a05edaa20f55839"
// market: 条件ID列表（逗号分隔），与eventId互斥，格式：0x前缀64位十六进制字符串
// eventId: 事件ID列表（逗号分隔），与market互斥，范围x >= 1
// type: 活动类型数组，可选值：TRADE, SPLIT, MERGE, REDEEM, REWARD, CONVERSION, MAKER_REBATE
// start: 开始时间戳，范围x >= 0
// end: 结束时间戳，范围x >= 0
// sortBy: 排序字段，默认TIMESTAMP，可选值：TIMESTAMP, TOKENS, CASH
// sortDirection: 排序方向，默认DESC，可选值：ASC, DESC
// side: 交易方向，可选值：BUY, SELL

// 响应
// 状态码：200
// 内容类型：application/json
// 成功响应字段：
// proxyWallet: 用户钱包地址，格式：0x前缀40位十六进制字符
// timestamp: 时间戳（int64）
// conditionId: 条件ID，格式：0x前缀64位十六进制字符串
// type: 活动类型，可选值：TRADE, SPLIT, MERGE, REDEEM, REWARD, CONVERSION, MAKER_REBATE
// size: 代币数量
// usdcSize: USDC金额
// transactionHash: 交易哈希
// price: 交易价格
// asset: 资产标识
// side: 交易方向，可选值：BUY, SELL
// outcomeIndex: 结果索引
// title: 标题
// slug: URL标识
// icon: 图标URL
// eventSlug: 事件URL标识
// outcome: 结果
// name: 用户名
// pseudonym: 昵称
// bio: 简介
// profileImage: 头像URL
// profileImageOptimized: 优化后的头像URL

const options = { method: 'GET' }

fetch(
  'https://data-api.polymarket.com/trades?limit=10000&takerOnly=true&eventId=138797&user=0xc257ea7e3a81ca8e16df8935d44d513959fa358e',
  options
)
  .then((res) => res.json())
  .then((res) => console.log(res))
  .catch((err) => console.error(err))
