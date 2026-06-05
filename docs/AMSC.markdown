Confidential API Guide
PeakMet Open API Guide
跑道观测与整点/半点温度 API 说明 / API guide for runway observations and hourly weather temperature data.

Base URL / 基础域名
https://peakmets.com

Access Requirements / 访问条件
调用方必须持有有效 API Token，并且账号会员档位必须为 PRO_METAR 或 PRO_METAR 系列套餐。Token 有效期与会员有效期绑定，到期后接口会拒绝调用。

The caller must use an active API token and keep an active PRO_METAR membership. The token expires with the membership.

Authentication / 鉴权
所有请求必须使用 HTTPS，并在请求头中携带 Bearer Token。

Authorization: Bearer pmr_live_xxxxxxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxx
如 Token 绑定了 IP 白名单，请确保请求从该固定公网出口 IP 发起。

Client Configuration / 接入配置
服务端对接时可按下面配置初始化客户端。不要把真实 Token 放在浏览器前端、公开仓库、公开文档或日志中。

{
  "baseUrl": "https://peakmets.com",
  "tokenType": "Bearer",
  "authHeader": "Authorization: Bearer <YOUR_API_TOKEN>",
  "ipAllowlist": "Use the fixed public egress IP registered for this token",
  "membershipRequired": "PRO_METAR or PRO_METAR_*",
  "timezone": "Asia/Shanghai",
  "runwayObservation": {
    "latest": "/api/open/v1/runway-observations/{cityCode}/latest",
    "history": "/api/open/v1/runway-observations/{cityCode}/history",
    "snapshot": "/api/open/v1/runway-observations/snapshot?cityCodes=BJ,SH,WH",
    "historyMaxLimit": 200,
    "historyMaxRangeDays": 7,
    "recommendedPollingSeconds": 30
  },
  "hourlyWeather": {
    "latest": "/api/open/v1/hourly-weather/{cityCode}/latest",
    "history": "/api/open/v1/hourly-weather/{cityCode}/history",
    "snapshot": "/api/open/v1/hourly-weather/snapshot?cityCodes=BJ,SH,WH",
    "historyMaxLimit": 500,
    "historyMaxRangeDays": 31,
    "updateMinutes": [0, 30],
    "recommendedPollingSeconds": 60
  }
}
Polling Guidance / 轮询建议
API / 接口	Recommended interval / 建议间隔	Notes / 说明
Runway latest / 单城市跑道最新	30 seconds	不要低于 10 秒；数据通常不是秒级变化。
Runway snapshot / 多城市跑道快照	30 seconds	适合大屏轮询。
Hourly latest / 单城市整点半点温度最新	60-120 seconds	数据在每小时 00 分和 30 分附近更新，可在 00/30 后延迟 1-3 分钟拉取。
Hourly snapshot / 多城市整点半点温度快照	60-120 seconds	适合批量同步城市最新温度槽位。
History / 历史查询	On demand / 按需	跑道历史最多 200 条、7 天跨度；小时温度历史最多 500 条、31 天跨度。
City Codes / 城市代码
cityCode	机场代码 / Airport code	城市 / City
BJ	ZBAA	北京 / Beijing
SH	ZSPD	上海 / Shanghai
WH	ZHHH	武汉 / Wuhan
CD	ZUUU	成都 / Chengdu
GZ	ZGGG	广州 / Guangzhou
CQ	ZUCK	重庆 / Chongqing
QD	ZSQD	青岛 / Qingdao
Runway Observation API / 跑道观测接口
Latest observation / 获取单城市最新跑道观测
GET https://peakmets.com/api/open/v1/runway-observations/{cityCode}/latest
History / 查询跑道历史观测
GET https://peakmets.com/api/open/v1/runway-observations/{cityCode}/history?startTime=2026-05-02T00:00:00Z&endTime=2026-05-03T00:00:00Z&limit=100
Snapshot / 获取多城市最新跑道快照
GET https://peakmets.com/api/open/v1/runway-observations/snapshot?cityCodes=BJ,SH,WH
Hourly Weather API / 整点半点温度接口
Update cadence / 更新时间
该接口返回城市整点与半点温度槽位。数据在每小时 00 分和 30 分附近更新，接口返回的 observedAt 为中国时区槽位时间。

This API returns city temperature slots around each hour and half-hour. The observedAt field uses Asia/Shanghai time.

Latest hourly weather / 获取单城市最新整点半点温度
GET https://peakmets.com/api/open/v1/hourly-weather/{cityCode}/latest
Hourly history / 查询整点半点温度历史
GET https://peakmets.com/api/open/v1/hourly-weather/{cityCode}/history?startTime=2026-05-02T00:00:00+08:00&endTime=2026-05-03T00:00:00+08:00&limit=100
Hourly snapshot / 获取多城市最新温度快照
GET https://peakmets.com/api/open/v1/hourly-weather/snapshot?cityCodes=BJ,SH,WH
Common Response Fields / 通用返回字段
Field / 字段	Type / 类型	中文说明	English description
requestId	string	请求 ID	Unique request identifier
serverTime	datetime	服务器时间	Server time
entitlementCode	string	会员权益代码	Membership entitlement code
tokenExpiresAt	datetime	Token 有效期	Token expiration time
cityCode	string	城市代码	City code
cityName	string	城市或机场展示名	Display city or airport name
airportCode	string	机场四字代码	Four-letter airport code
Runway Fields / 跑道字段
Field / 字段	中文说明	English description
observationId	观测记录 ID	Observation record id
observedAtUtc	观测时间，UTC	Observation time in UTC
collectedAt	平台入库时间，中国时区	Collection time in China Standard Time
metarReport	机场报文	Airport report text
runwayCount	跑道数量	Number of runway groups
runways	跑道数组	Runway group array
position	点位，TDZ/MID/END	Runway point: TDZ, MID, or END
wind2Minute	2 分钟风向/风速	2-minute wind direction/speed
wind10Minute	10 分钟风向/风速	10-minute wind direction/speed
temperatureC	温度，摄氏度	Temperature in Celsius
qnhHpa	修正海压	QNH in hPa
Hourly Weather Fields / 温度字段
Field / 字段	中文说明	English description
observationId	观测记录 ID	Observation record id
cityCode	城市代码	City code
observedAt	观测槽位时间，中国时区	Observation slot time in Asia/Shanghai
timezone	时区	Timezone
slotDate	槽位日期	Slot date
slotHour	槽位小时，0-23	Slot hour, 0-23
slotMinute	槽位分钟，0 或 30	Slot minute, 0 or 30
isHalfHour	是否半点数据	Whether this is a half-hour slot
temperatureC	摄氏温度	Temperature in Celsius
temperatureF	华氏温度	Temperature in Fahrenheit
collectedAt	平台入库时间	Collection time
Examples / 示例
Runway latest / 跑道最新
curl "https://peakmets.com/api/open/v1/runway-observations/BJ/latest" \
  -H "Authorization: Bearer pmr_live_xxxxxxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxx"
Hourly latest / 温度最新
curl "https://peakmets.com/api/open/v1/hourly-weather/BJ/latest" \
  -H "Authorization: Bearer pmr_live_xxxxxxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxx"
Error Codes / 错误码
HTTP	code	中文说明	English description
403	RUNWAY_TOKEN_INVALID	Token 缺失、格式错误、过期或无效	Token missing, malformed, expired, or invalid
403	PLAN_NOT_ALLOWED	账号不是有效 PRO_METAR 会员	Account does not have active PRO_METAR access
403	IP_NOT_ALLOWED	请求 IP 不在白名单内	Caller IP is not allowed
404	CITY_NOT_FOUND	城市不存在或未开放	City does not exist or is not enabled
400	VALIDATION_ERROR	参数格式错误	Invalid request parameter
429	RATE_LIMITED	请求过于频繁	Too many requests
