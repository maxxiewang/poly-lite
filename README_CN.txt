
1.从polymarket官方 API 获得比赛信息，比赛是不会变的，所以抓取一次就够了。
2.通过比赛列表进行每场比赛的GameView视图，通过polmarket analytics 抓取持仓信息，筛选全市场TOP20，落表。
这个加一个是否强制抓取和最后更新时间选项，总是重复抓也没意义。进入GameView视图默认从库里读取，如果没有手工执行抓取，
执行成功后再次返回界面，读的是库里面的数
3.设计原则是在前端路由时都别调用网络API，每个页面设计一个按钮，调用网络API都要人工去确认调用。并保留上次抓取时间
4.用户画像部分，首先就是分析是否是套利交易员，如果是，不要进行任何部分，

test

拉取即将举行的赛事，
https://polymarketanalytics.com/api/home-events?type=endingSoon
GET请求
{
  "enddate": "2025-11-15 19:00:00",
  "event_id": "76926",
  "icon": "https://polymarket-upload.s3.us-east-2.amazonaws.com/ncaa-c14995df96.png",
  "tags": "Sports; Basketball; NCAA; Games; NCAA Basketball",
  "title": "Wofford Terriers vs. Bellarmine Knights",
  "volume": 0
}
只筛选tags里面有Sports 或是Games 的比赛，有一个即可
这里面volume是交易量，只筛选大于10K的比赛。
筛选后的比赛都要全量落表。


一步：快速筛选（用traders-dashboard API）
active_positions > 200 → 标记为疑似套利
total_positions / event_ct > 2.5 → 标记为疑似套利
第二步：精确验证（调用详细持仓API）
计算同一事件多持仓比例 > 70%
计算双边投入占比 > 80%
分析高频交易特征

用户基础全量画像，
https://polymarketanalytics.com/api/traders-dashboard
入参 {trader: "0x3657862e57070b82a289b5887ec943a7c2166b14"}
{
  "active_positions": 1410,
  "event_ct": 4623,
  "insert_time": "2025-11-15 04:35:45",
  "loss_amount": -2313001.8261674335,
  "overall_gain": 2401360.4695819244,
  "rank": 21,
  "tag": "Overall",
  "tags": "Overall PnL > $1m; > 1 year old; 1k+ Positions; Politics PnL > $100k",
  "total_current_value": 927636.2298453604,
  "total_positions": 17013,
  "trader": "0x9d84ce0306f8551e02efef1680475fc0f1dc1344",
  "trader_name": "ImJustKen",
  "win_amount": 4714362.295749358,
  "win_count": 2924,
  "win_rate": 0.6324897252866104
}


1、根据event_id获取比赛持仓信息，全量，有
https://polymarketanalytics.com/api/markets-positions
入参 {event_id: "76084", trader: null}，
creator_name: ""
current_shares: 172509.09
current_value: 86.254545
e.tags: "Sports; NBA; Games; Basketball"
event_title: "Trail Blazers vs. Rockets (2025-11-15)"
invested_usd: 81079.2723
overall_gain_usd: -80993.017755
question: "O/U 234.5 - Under"
realized_gain_usd: 0
t.event_id: "76084"
trader_id: "0x2635b7fb040d817f4c7e7f45fdd116bf476d5408"
trader_name: "LuckyCharmLuckyCharm"
trader_tags: "Overall PnL > -$1m"
unrealized_gain_usd: -80993.017755


2、这是根据trader_id获取持仓信息，全量。有具体tags做全面的用户画像
API_URL = "https://polymarketanalytics.com/api/traders-positions"
TRADER_ID = "0x3657862e57070b82a289b5887ec943a7c2166b14"
"trader": "0x3657862e57070b82a289b5887ec943a7c2166b14",
"trader_name": "swisstony",
"event_id": "54279",
"event_title": "AS Roma vs. Inter",
"question": "AS Roma - Yes",
"tags": "Sports; Games; sea; Soccer",
"current_shares": 0,
"current_value": 0,
"invested_usd": 207.619901,
"unrealized_gain_usd": 0,
"realized_gain_usd": -207.619901,
"overall_gain_usd": -207.619901,




✅ 支持套利交易员的证据
1. 双边下注占绝对主导
python
同一事件多持仓: 3,966个（85.4%）
双边投入: $37,101,324（99%资金）
判断逻辑： 套利者通过覆盖多个结果锁定利润，而非单边押注

1. 高频交易特征明显
python
高频持仓: 10,530个（75.7%）
最高换手率: 263.2%
已实现盈亏 > 投入50%: 大量案例
判断逻辑： 频繁进出场，赚取价差波动，而非长期持有

1. 复杂套利策略
python
最复杂单场: 112个持仓
4+持仓事件: 1,441个（31%）
典型案例： NBA比赛同时买入

胜负盘（Thunder/Clippers）
让分盘（-3.5/-4.5/-5.5等12个）
大小分（Over/Under）
判断逻辑： 通过多维度覆盖，利用相关性和定价差套利

4. 不对称对冲
python
发现536个案例，比例>10:1
最极端: 11,682:1（$17,524主仓 vs $1.5保险）
判断逻辑： 用极小成本对冲极端风险，典型的风险管理手