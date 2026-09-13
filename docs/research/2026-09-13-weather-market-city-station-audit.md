# Polymarket 天气回测项目：城市上线时间与结算站点审计

统计日期：2026-09-13。主表覆盖可检索的每日最高温、最低温盘口；不涉及生产部署或策略启用。

## 结论

1. 本次按 Weather（84）标签完整扫描133页、13,257个事件；Daily Temperature（103040）独立扫描115页、11,419个事件，全部包含在Weather结果中，且均被温度解析器识别。按事件ID去重。
2. 温度市场覆盖 **56个城市、12,753个事件、134,148个二元温度档市场**；其中56个城市有最高温、51个有最低温。首尔和“Seoul (Incheon)”归并为同一城市，历史规则仍为RKSI。
3. 明确发现 **3个城市、4次结算站点/站点体系变化**：巴黎1次、台北2次、香港1次。其中香港新来源不使用ICAO，不能记作“缺失坏数据”。
4. 发现 **193次仅数据源类别变化**（按城市×最高/最低温分别计数），主要集中在2026年8月的 Wunderground → NOAA → NOAA加WU兜底。ICAO相同也不能不加区分地合并回测。
5. 丹佛2026-03-24至03-28共5个事件、55个温度档存在字段冲突：规则正文KBKF，resolutionSource字段KDEN。这不是已证实的机场切换；应隔离核对。
6. 青岛最高温最早可查事件创建于 **北京时间2026-04-28 06:01**，开放字段06:14；其事件目标日期却写2026-04-27，存在时间口径异常，不能当作4月27日已可交易的证据。青岛最高温共142个事件（含未来目标日期），不是半年完整历史。ICAO始终为ZSQD；最低温最早创建于2026-08-21 01:31北京时间。

## 统计口径与可证明边界

- “进入盘口”主表采用**最早可查事件的createdAt**，并在完整CSV保留startDate与对应事件URL。创建时间、开放字段、首次成交不是同一件事；未下载首次成交，因此不能声称精确首次可交易时刻。
- 所有创建时间在主表统一转为北京时间；目标日期按事件slug或规则正文提取，少数使用endDate代理，出处在event_inventory.csv的target_date_source中。目标日期是该事件声明的观测日，不统一转换成北京时间。
- 统计包括API返回的已关闭、未关闭和归档事件，不施加closed筛选。未来日期也计入目录数量，不计作已完成回测样本。
- “完整”指本次两个标签目录均遍历至next_cursor为空，逐事件、逐温度档检查；不能证明已删除、未挂两个标签或API不可检索的事件不存在。
- 当前API返回的是**当前保存的规则版本**，没有历史编辑日志。本报告能证明相邻观测日合约的规则差异，不能证明规则第一次被编辑的时间，也不能排除历史正文曾被追溯修改。
- 只从规则正文的站点URL/明确标识抽取ICAO；resolutionSource另列，不用城市名猜机场。不把非机场观测站强行转换成ICAO。
- 本次不下载全城市分钟价格，不证明任何城市的08:00—18:00历史价格完整。目录完整性与价格完整性是两个检查。

## 全城市最早可查时间

最高温创建时间为北京时间，精确秒数见CSV；“首目标日”为市场声明日期，不能替代上线时间。最低温栏也是首次创建北京时间。每个最高温创建时间链接到对应原市场证据。

| 城市 | 最高温首次创建（北京） | 首目标日 | 最高温事件数 | 最低温首次创建（北京） | 最低温事件数 | 规则ICAO历史 |
|---|---|---|---:|---|---:|---|
| 华盛顿DC / DC | [2025-01-18 07:53](https://polymarket.com/event/highest-temperature-in-dc-on-inauguration-day) | 2025-01-20 | 1 | 未检索到 | 0 | KDCA |
| 纽约 / NYC | [2025-01-22 00:21](https://polymarket.com/event/highest-temperature-in-nyc-on-jan-22) | 2025-01-22 | 597 | 2026-04-14 08:16 | 147 | KLGA |
| 伦敦 / London | [2025-01-22 00:39](https://polymarket.com/event/highest-temperature-in-london-on-jan-22) | 2025-01-22 | 599 | 2026-04-14 07:03 | 146 | EGLC |
| 迪拜 / Dubai | [2025-05-29 23:28](https://polymarket.com/event/highest-temperature-in-dubai-on-may-31) | 2025-05-31 | 1 | 未检索到 | 0 | OMDB |
| 洛杉矶 / Los Angeles | [2025-12-04 03:31](https://polymarket.com/event/highest-temperature-in-los-angeles-on-december-4) | 2025-12-04 | 176 | 2026-08-21 01:30 | 25 | KLAX |
| 芝加哥 / Chicago | [2025-12-04 03:51](https://polymarket.com/event/highest-temperature-in-chicago-on-december-4) | 2025-12-04 | 237 | 2026-08-21 01:28 | 25 | KORD |
| 达拉斯 / Dallas | [2025-12-04 04:24](https://polymarket.com/event/highest-temperature-in-dallas-on-december-5) | 2025-12-04 | 284 | 2026-08-21 01:28 | 25 | KDAL |
| 迈阿密 / Miami | [2025-12-04 04:35](https://polymarket.com/event/highest-temperature-in-miami-on-december-4) | 2025-12-04 | 237 | 2026-04-22 06:00 | 145 | KMIA |
| 菲尼克斯 / Phoenix | [2025-12-04 05:00](https://polymarket.com/event/highest-temperature-in-phoenix-on-december-4) | 2025-12-04 | 2 | 未检索到 | 0 | KPHX |
| 丹佛 / Denver | [2025-12-04 05:29](https://polymarket.com/event/highest-temperature-in-denver-on-december-4) | 2025-12-04 | 176 | 2026-08-21 01:29 | 25 | KBKF |
| 亚特兰大 / Atlanta | [2025-12-04 07:05](https://polymarket.com/event/highest-temperature-in-atlanta-on-december-5) | 2025-12-05 | 282 | 2026-08-21 01:28 | 25 | KATL |
| 西雅图 / Seattle | [2025-12-04 09:21](https://polymarket.com/event/highest-temperature-in-seattle-on-december-5) | 2025-12-05 | 281 | 2026-08-21 01:28 | 25 | KSEA |
| 首尔（仁川） / Seoul | [2025-12-06 00:02](https://polymarket.com/event/highest-temperature-in-seoul-on-december-6) | 2025-12-06 | 283 | 2026-04-14 08:16 | 147 | RKSI |
| 多伦多 / Toronto | [2025-12-06 00:07](https://polymarket.com/event/highest-temperature-in-toronto-on-december-6) | 2025-12-06 | 283 | 2026-08-21 01:28 | 25 | CYYZ |
| 布宜诺斯艾利斯 / Buenos Aires | [2025-12-06 00:17](https://polymarket.com/event/highest-temperature-in-buenos-aires-on-december-6) | 2025-12-06 | 280 | 2026-08-21 01:28 | 25 | SAEZ |
| 安卡拉 / Ankara | [2026-01-20 19:00](https://polymarket.com/event/highest-temperature-in-ankara-on-january-22) | 2026-01-22 | 236 | 2026-08-21 01:28 | 25 | LTAC |
| 惠灵顿 / Wellington | [2026-01-20 19:00](https://polymarket.com/event/highest-temperature-in-wellington-on-january-22) | 2026-01-22 | 236 | 2026-08-21 01:28 | 25 | NZWN |
| 圣保罗 / Sao Paulo | [2026-02-12 02:17](https://polymarket.com/event/highest-temperature-in-sao-paulo-on-february-11-2026) | 2026-02-11 | 211 | 2026-08-21 01:28 | 25 | SBGR |
| 巴黎 / Paris | [2026-02-12 02:17](https://polymarket.com/event/highest-temperature-in-paris-on-february-11-2026) | 2026-02-11 | 213 | 2026-04-22 06:00 | 145 | LFPG → LFPB |
| 勒克瑙 / Lucknow | [2026-03-03 19:01](https://polymarket.com/event/highest-temperature-in-lucknow-on-march-5-2026) | 2026-03-05 | 194 | 2026-08-21 01:28 | 25 | VILK |
| 慕尼黑 / Munich | [2026-03-03 19:01](https://polymarket.com/event/highest-temperature-in-munich-on-march-5-2026) | 2026-03-05 | 194 | 2026-08-21 01:28 | 25 | EDDM |
| 特拉维夫 / Tel Aviv | [2026-03-09 18:01](https://polymarket.com/event/highest-temperature-in-tel-aviv-on-march-11-2026) | 2026-03-10 | 189 | 2026-08-21 01:28 | 25 | LLBG |
| 东京 / Tokyo | [2026-03-09 18:01](https://polymarket.com/event/highest-temperature-in-tokyo-on-march-11-2026) | 2026-03-10 | 189 | 2026-04-14 08:16 | 146 | RJTT |
| 香港 / Hong Kong | [2026-03-11 18:01](https://polymarket.com/event/highest-temperature-in-hong-kong-on-march-13-2026) | 2026-03-13 | 184 | 2026-04-22 06:00 | 143 | VHHH → 香港天文台（非ICAO） |
| 上海 / Shanghai | [2026-03-11 18:01](https://polymarket.com/event/highest-temperature-in-shanghai-on-march-13-2026) | 2026-03-13 | 186 | 2026-04-14 08:16 | 147 | ZSPD |
| 新加坡 / Singapore | [2026-03-11 18:01](https://polymarket.com/event/highest-temperature-in-singapore-on-march-13-2026) | 2026-03-13 | 186 | 2026-08-21 01:28 | 25 | WSSS |
| 米兰 / Milan | [2026-03-17 01:18](https://polymarket.com/event/highest-temperature-in-milan-on-march-16-2026) | 2026-03-16 | 183 | 2026-08-21 01:29 | 25 | LIMC |
| 马德里 / Madrid | [2026-03-17 01:19](https://polymarket.com/event/highest-temperature-in-madrid-on-march-16-2026) | 2026-03-16 | 183 | 2026-08-21 01:29 | 25 | LEMD |
| 华沙 / Warsaw | [2026-03-17 01:19](https://polymarket.com/event/highest-temperature-in-warsaw-on-march-16-2026) | 2026-03-16 | 183 | 2026-08-21 01:29 | 25 | EPWA |
| 台北 / Taipei | [2026-03-17 02:11](https://polymarket.com/event/highest-temperature-in-taipei-on-march-16-2026) | 2026-03-16 | 183 | 2026-08-21 01:29 | 25 | CWA 46692 → RCTP → RCSS |
| 重庆 / Chongqing | [2026-03-20 06:49](https://polymarket.com/event/highest-temperature-in-chongqing-on-march-20-2026) | 2026-03-20 | 179 | 2026-08-21 01:29 | 25 | ZUCK |
| 北京 / Beijing | [2026-03-20 06:50](https://polymarket.com/event/highest-temperature-in-beijing-on-march-20-2026) | 2026-03-20 | 179 | 2026-08-21 01:29 | 25 | ZBAA |
| 武汉 / Wuhan | [2026-03-20 06:50](https://polymarket.com/event/highest-temperature-in-wuhan-on-march-20-2026) | 2026-03-20 | 179 | 2026-08-21 01:29 | 25 | ZHHH |
| 成都 / Chengdu | [2026-03-20 06:51](https://polymarket.com/event/highest-temperature-in-chengdu-on-march-20-2026) | 2026-03-20 | 178 | 2026-08-21 01:29 | 25 | ZUUU |
| 深圳 / Shenzhen | [2026-03-20 06:51](https://polymarket.com/event/highest-temperature-in-shenzhen-on-march-20-2026) | 2026-03-20 | 179 | 2026-08-21 01:29 | 25 | ZGSZ |
| 奥斯汀 / Austin | [2026-03-20 18:01](https://polymarket.com/event/highest-temperature-in-austin-on-march-24-2026) | 2026-03-24 | 173 | 2026-08-21 01:29 | 25 | KAUS |
| 休斯敦 / Houston | [2026-03-20 18:02](https://polymarket.com/event/highest-temperature-in-houston-on-march-24-2026) | 2026-03-24 | 174 | 2026-08-21 01:30 | 25 | KHOU |
| 旧金山 / San Francisco | [2026-03-20 18:02](https://polymarket.com/event/highest-temperature-in-san-francisco-on-march-24-2026) | 2026-03-24 | 174 | 2026-08-21 01:30 | 25 | KSFO |
| 伊斯坦布尔 / Istanbul | [2026-03-27 18:01](https://polymarket.com/event/highest-temperature-in-istanbul-on-march-31-2026) | 2026-03-30 | 170 | 2026-08-21 01:30 | 25 | LTFM |
| 墨西哥城 / Mexico City | [2026-03-28 18:01](https://polymarket.com/event/highest-temperature-in-mexico-city-on-april-1-2026) | 2026-03-30 | 168 | 2026-08-21 01:30 | 25 | MMMX |
| 莫斯科 / Moscow | [2026-03-30 02:12](https://polymarket.com/event/highest-temperature-in-moscow-on-march-30-2026) | 2026-03-30 | 169 | 2026-08-21 01:30 | 25 | UUWW |
| 釜山 / Busan | [2026-04-03 08:52](https://polymarket.com/event/highest-temperature-in-busan-on-april-3-2026) | 2026-04-03 | 166 | 2026-08-21 01:30 | 25 | RKPK |
| 阿姆斯特丹 / Amsterdam | [2026-04-03 08:52](https://polymarket.com/event/highest-temperature-in-amsterdam-on-april-3-2026) | 2026-04-03 | 166 | 2026-08-21 01:30 | 25 | EHAM |
| 赫尔辛基 / Helsinki | [2026-04-03 08:52](https://polymarket.com/event/highest-temperature-in-helsinki-on-april-3-2026) | 2026-04-03 | 166 | 2026-08-21 01:30 | 25 | EFHK |
| 巴拿马城 / Panama City | [2026-04-03 08:52](https://polymarket.com/event/highest-temperature-in-panama-city-on-april-3-2026) | 2026-04-03 | 164 | 2026-08-21 01:30 | 25 | MPMG |
| 吉隆坡 / Kuala Lumpur | [2026-04-03 08:52](https://polymarket.com/event/highest-temperature-in-kuala-lumpur-on-april-3-2026) | 2026-04-03 | 166 | 2026-08-21 01:30 | 25 | WMKK |
| 雅加达 / Jakarta | [2026-04-03 08:52](https://polymarket.com/event/highest-temperature-in-jakarta-on-april-3-2026) | 2026-04-03 | 49 | 未检索到 | 0 | WIHH |
| 吉达 / Jeddah | [2026-04-10 06:01](https://polymarket.com/event/highest-temperature-in-jeddah-on-april-9-2026) | 2026-04-09 | 160 | 2026-08-21 01:30 | 25 | OEJN |
| 拉各斯 / Lagos | [2026-04-10 06:01](https://polymarket.com/event/highest-temperature-in-lagos-on-april-9-2026) | 2026-04-09 | 37 | 未检索到 | 0 | DNMM |
| 开普敦 / Cape Town | [2026-04-10 06:01](https://polymarket.com/event/highest-temperature-in-cape-town-on-april-9-2026) | 2026-04-09 | 158 | 2026-08-21 01:30 | 25 | FACT |
| 广州 / Guangzhou | [2026-04-15 06:03](https://polymarket.com/event/highest-temperature-in-guangzhou-on-april-15-2026) | 2026-04-15 | 154 | 2026-08-21 01:30 | 25 | ZGGG |
| 卡拉奇 / Karachi | [2026-04-15 06:03](https://polymarket.com/event/highest-temperature-in-karachi-on-april-15-2026) | 2026-04-15 | 154 | 2026-06-09 02:21 | 26 | OPKC |
| 马尼拉 / Manila | [2026-04-15 06:03](https://polymarket.com/event/highest-temperature-in-manila-on-april-15-2026) | 2026-04-15 | 154 | 2026-08-21 01:31 | 25 | RPLL |
| 青岛 / Qingdao | [2026-04-28 06:01](https://polymarket.com/event/highest-temperature-in-qingdao-on-april-27-2026) | 2026-04-27 | 142 | 2026-08-21 01:31 | 25 | ZSQD |
| 济南 / Jinan | [2026-05-18 12:06](https://polymarket.com/event/highest-temperature-in-jinan-on-may-20-2026) | 2026-05-20 | 42 | 2026-08-21 01:31 | 25 | ZSJN |
| 郑州 / Zhengzhou | [2026-05-18 12:06](https://polymarket.com/event/highest-temperature-in-zhengzhou-on-may-20-2026) | 2026-05-20 | 42 | 2026-08-21 01:31 | 25 | ZHCC |

## 站点变化：全部4条

下面日期是前后合约的目标观测日期，不是站点搬迁日期或规则编辑日期。香港3月15日没有对应事件证据，因此保留3月14日至16日边界，不补造准确切换日。

| 城市 | 旧规则最后观测日 | 新规则首观测日 | 旧站点 | 新站点 | 证据 |
|---|---|---|---|---|---|
| 香港（最高温） | 2026-03-14 | 2026-03-16 | VHHH | HKO:Daily Extract | [旧盘口](https://polymarket.com/event/highest-temperature-in-hong-kong-on-march-14-2026) / [新盘口](https://polymarket.com/event/highest-temperature-in-hong-kong-on-march-16-2026) |
| 巴黎（最高温） | 2026-04-18 | 2026-04-19 | LFPG | LFPB | [旧盘口](https://polymarket.com/event/highest-temperature-in-paris-on-april-18-2026) / [新盘口](https://polymarket.com/event/highest-temperature-in-paris-on-april-19-2026) |
| 台北（最高温） | 2026-03-22 | 2026-03-23 | CWA:46692 | RCTP | [旧盘口](https://polymarket.com/event/highest-temperature-in-taipei-on-march-22-2026) / [新盘口](https://polymarket.com/event/highest-temperature-in-taipei-on-march-23-2026) |
| 台北（最高温） | 2026-04-04 | 2026-04-05 | RCTP | RCSS | [旧盘口](https://polymarket.com/event/highest-temperature-in-taipei-on-april-4-2026) / [新盘口](https://polymarket.com/event/highest-temperature-in-taipei-on-april-5-2026) |

巴黎为Charles de Gaulle → Paris-Le Bourget；台北为中央气象署46692 → 桃园国际机场 → 松山机场；香港为香港国际机场 → 香港天文台Daily Extract。香港/早期台北共332个事件无ICAO，但全部有可识别的非ICAO结算来源，不能简单删除。

## 数据源变化：完整分组统计

计数单位是城市×最高/最低温的一次前后变化；不是193个城市。每条证据见station_changes.csv，连续规则区间见station_segments.csv。

| 新规则首目标日 | 旧来源 | 新来源 | 变化条数 |
|---|---|---|---:|
| 2026-03-23 | WU | NOAA | 1 |
| 2026-03-29 | WU | NOAA | 1 |
| 2026-03-30 | NOAA | WU | 1 |
| 2026-08-23 | WU | NOAA | 34 |
| 2026-08-24 | WU | NOAA | 58 |
| 2026-08-25 | NOAA | WU | 2 |
| 2026-08-26 | NOAA | NOAA+WU fallback | 34 |
| 2026-08-27 | NOAA | NOAA+WU fallback | 62 |

其中深圳最高温在3月29日临时从WU改NOAA，3月30日回到WU；特拉维夫最高温3月23日改NOAA；台北最高/最低温8月25日从NOAA回到WU。其余迁移详见逐条表，不强行归为全球同一天切换。

## 丹佛冲突与青岛细节

- 丹佛：[3月24日盘口](https://polymarket.com/event/highest-temperature-in-denver-on-march-24-2026)至[3月28日盘口](https://polymarket.com/event/highest-temperature-in-denver-on-march-28-2026)，正文写Buckley（部分拼作Buckly）Space Force Base / KBKF，但元数据链接是Denver / KDEN。5天共55档，逐档保存在market_rules.csv。正文规则没有证据表明改为KDEN，因此不列为真实换站。
- 青岛：最高温最早创建UTC 2026-04-27T22:01:41.039194Z，startDate为22:14:23.412634Z，目标日期却为4月27日。该事件应先隔离，不用于当天14:00入场回测。
- 青岛ZSQD保持一致，但8月24日由WU改NOAA，8月27日加入Weather Underground兜底（以station_changes.csv为准）。应分别报告各规则段收益。

## 项目执行方案

1. 先做每日最高温，使用本次city_inventory与station_segments作为下载清单；每次回测绑定城市、观测日期、站点、来源和规则hash。
2. 对青岛先下载实际存在且已结算的日期，逐档检查北京时间08:00—18:00每分钟覆盖。不用“最近半年”补造上市前日期。
3. 站点切换前后分别统计；丹佛冲突事件先隔离。即便只用盘口价格、不预测气象，站点/来源变化仍可能改变盘口参与者与结算概率。
4. 比较14:00前未触80¢、14:00后首次观测触80¢的规则与简单基准。保留价格代理、80¢限价未成交和延迟敏感性，分清信号收益与成交收益。
5. 未进行策略选参、实盘开启或部署；本报告只完成目录与规则审计。

## 文件与复现

本地目录：`output/research/weather_catalog_audit_20260913/`。

- city_inventory.csv：107行城市×最高/最低温汇总，含首次创建、开放字段、目标日和证据URL。
- event_inventory.csv：12,753个温度事件；market_rules.csv：134,148档完整规则文本和规则hash。
- station_changes.csv：197条变化（4条站点引用变化、193条来源变化）；station_segments.csv：连续规则区间。
- other_weather_events.csv：其余504个天气标签事件（雨、雪、风暴、地震、全球气温等）完整目录；**不将它们混入每日温度的上线日期与ICAO统计**。本项目主表的“城市上线”指城市温度盘口首次出现，不是该城市任何题材的首次出现。
- keyset_weather/、keyset_103040/：原始API分页响应；progress.json、progress_103040.json：末页完成凭证。
- coverage.json：覆盖统计；rules_by_hash.json：规则正文缓存；series.json：系列元数据。
- download_catalog.ps1支持分页缓存续跑；先运行`-TagId 84`，再运行`-TagId 103040`；analyze_catalog.py生成统计，build_report.py生成本文。缓存模式复用快照，不视为刷新实时目录；新审计应另建日期目录。

数据来源：[Gamma事件游标分页官方文档](https://docs.polymarket.com/api-reference/events/list-events-keyset-pagination)、[公开市场数据说明](https://docs.polymarket.com/market-data/overview)。具体盘口链接见各行；不使用页面AI摘要作结算规则证据。

## 已完成与剩余缺口

已完成两个标签全量分页、ID去重、107组城市类型汇总、全部温度档站点提取、跨日变化和正文/元数据冲突检查。温度事件目标日期无空值；每事件各档站点引用一致（但丹佛存在正文/元数据冲突）。

剩余缺口：首次成交时间、被删除或未打标签的事件、历史规则修改日志、全城市分钟价格完整性，均不在本次已证实范围内。没有这些证据的字段不声称绝对完整。
