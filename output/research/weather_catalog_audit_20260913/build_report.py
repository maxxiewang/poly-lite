import collections,csv,datetime as dt,json,pathlib
ROOT=pathlib.Path(__file__).resolve().parent
DOC=ROOT.parents[2]/'docs'/'research'/'2026-09-13-weather-market-city-station-audit.md'
DOC.parent.mkdir(parents=True,exist_ok=True)
def read(name): return list(csv.DictReader((ROOT/name).open(encoding='utf-8-sig')))
inv=read('city_inventory.csv');events=read('event_inventory.csv');changes=read('station_changes.csv');cov=json.loads((ROOT/'coverage.json').read_text())
cn=dict(zip('Amsterdam|Ankara|Atlanta|Austin|Beijing|Buenos Aires|Busan|Cape Town|Chengdu|Chicago|Chongqing|DC|Dallas|Denver|Dubai|Guangzhou|Helsinki|Hong Kong|Houston|Istanbul|Jakarta|Jeddah|Jinan|Karachi|Kuala Lumpur|Lagos|London|Los Angeles|Lucknow|Madrid|Manila|Mexico City|Miami|Milan|Moscow|Munich|NYC|Panama City|Paris|Phoenix|Qingdao|San Francisco|Sao Paulo|Seattle|Seoul|Shanghai|Shenzhen|Singapore|Taipei|Tel Aviv|Tokyo|Toronto|Warsaw|Wellington|Wuhan|Zhengzhou'.split('|'),'阿姆斯特丹|安卡拉|亚特兰大|奥斯汀|北京|布宜诺斯艾利斯|釜山|开普敦|成都|芝加哥|重庆|华盛顿DC|达拉斯|丹佛|迪拜|广州|赫尔辛基|香港|休斯敦|伊斯坦布尔|雅加达|吉达|济南|卡拉奇|吉隆坡|拉各斯|伦敦|洛杉矶|勒克瑙|马德里|马尼拉|墨西哥城|迈阿密|米兰|莫斯科|慕尼黑|纽约|巴拿马城|巴黎|菲尼克斯|青岛|旧金山|圣保罗|西雅图|首尔（仁川）|上海|深圳|新加坡|台北|特拉维夫|东京|多伦多|华沙|惠灵顿|武汉|郑州'.split('|')))
def bj(s):return dt.datetime.fromisoformat(s.replace('Z','+00:00')).astimezone(dt.timezone(dt.timedelta(hours=8))).strftime('%Y-%m-%d %H:%M') if s else '未提供'
low={r['city']:r for r in inv if r['kind']=='lowest'}
text='''# Polymarket 天气回测项目：城市上线时间与结算站点审计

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
'''
for r in sorted((x for x in inv if x['kind']=='highest'),key=lambda x:x['first_created_utc']):
    l=low.get(r['city']);icao=r['icao_sets'].replace(' ; ',' → ').strip(' →')
    if r['city']=='Hong Kong':icao='VHHH → 香港天文台（非ICAO）'
    if r['city']=='Taipei':icao='CWA 46692 → RCTP → RCSS'
    if r['city']=='Paris':icao='LFPG → LFPB'
    text+=f"| {cn.get(r['city'],r['city'])} / {r['city']} | [{bj(r['first_created_utc'])}]({r['first_created_url']}) | {r['first_target_date']} | {r['event_count']} | {bj(l['first_created_utc']) if l else '未检索到'} | {l['event_count'] if l else 0} | {icao} |\n"
text+='''
## 站点变化：全部4条

下面日期是前后合约的目标观测日期，不是站点搬迁日期或规则编辑日期。香港3月15日没有对应事件证据，因此保留3月14日至16日边界，不补造准确切换日。

| 城市 | 旧规则最后观测日 | 新规则首观测日 | 旧站点 | 新站点 | 证据 |
|---|---|---|---|---|---|
'''
for r in changes:
    if r['type']!='provider only':text+=f"| {cn[r['city']]}（最高温） | {r['last_old_target']} | {r['first_new_target']} | {r['old_reference']} | {r['new_reference']} | [旧盘口]({r['old_url']}) / [新盘口]({r['new_url']}) |\n"
text+='''
巴黎为Charles de Gaulle → Paris-Le Bourget；台北为中央气象署46692 → 桃园国际机场 → 松山机场；香港为香港国际机场 → 香港天文台Daily Extract。香港/早期台北共332个事件无ICAO，但全部有可识别的非ICAO结算来源，不能简单删除。

## 数据源变化：完整分组统计

计数单位是城市×最高/最低温的一次前后变化；不是193个城市。每条证据见station_changes.csv，连续规则区间见station_segments.csv。

| 新规则首目标日 | 旧来源 | 新来源 | 变化条数 |
|---|---|---|---:|
'''
for (date,old,new),n in sorted(collections.Counter((r['first_new_target'],r['old_provider'],r['new_provider']) for r in changes if r['type']=='provider only').items()):text+=f'| {date} | {old} | {new} | {n} |\n'
text+='''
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
'''
DOC.write_text(text,encoding='utf-8')
assert len(inv)==107 and len(events)==12753
assert sum(r['type']!='provider only' for r in changes)==4
assert not cov['daily_tag_not_in_weather']
print(DOC)
