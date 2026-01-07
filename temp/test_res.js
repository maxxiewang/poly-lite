// 如下是一个大额用户的策略，很疑惑，但是两队YES的比例都很高，我觉得是没有必要跟踪的。
// 下一步暂时想的是根据 sea-nap-ver-2026-01-07-nap 和sea-nap-ver-2026-01-07-nap 都是YES来判断。
// 未来用户smartScore采集时，然后如果一个用户的活跃持仓超过一定数量，不要采集了，判断为机器人行为。这个依然要保留
// 明天上班，先让AI总结一下当前 新版detectArbitrage函数的逻辑。
// 要不断的结合生产情况去慢慢调。

// SQL语句
// -- 为 event_positions 表新增套利信号和套利说明字段
// ALTER TABLE event_positions 
// ADD COLUMN arbitrage_intensity INTEGER DEFAULT 0,
// ADD COLUMN arbitrage_description TEXT; 

[
  {
    "proxyWallet": "0xe60a9b0be459d9849bc2339dac20517639ae6a47",
    "asset": "97732583575446193598809137083275146213263582454471720602519501391749442866647",
    "conditionId": "0x76d793c2ad8d0b1f0691f3977d1f8fb6d368f1a0168d1f91d2e5bd953a359ca2",
    "size": 34803,
    "avgPrice": 0.7304,
    "initialValue": 25421.2596,
    "currentValue": 25580.2049,
    "cashPnl": 158.9452,
    "percentPnl": 0.6252,
    "totalBought": 34803,
    "realizedPnl": 0,
    "percentRealizedPnl": 0.6252,
    "curPrice": 0.735,
    "redeemable": false,
    "mergeable": false,
    "title": "Will SSC Napoli win on 2026-01-07?",
    "slug": "sea-nap-ver-2026-01-07-nap",
    "icon": "https://polymarket-upload.s3.us-east-2.amazonaws.com/Serie-A-Logo.png",
    "eventId": "122426",
    "eventSlug": "sea-nap-ver-2026-01-07",
    "outcome": "Yes",
    "outcomeIndex": 0,
    "oppositeOutcome": "No",
    "oppositeAsset": "106774731100883163487411130489711901532930933777691393635815201917458466797728",
    "endDate": "2026-01-07",
    "negativeRisk": true
  },
  {
    "proxyWallet": "0xe60a9b0be459d9849bc2339dac20517639ae6a47",
    "asset": "56069772912520465145144195599713548977946774974468480693616762439736477069710",
    "conditionId": "0x8eadc4b71a23fad46d269ff860fd02d0e4fa0a351bdec05176a5b3a3dc23b2fe",
    "size": 14665,
    "avgPrice": 0.0802,
    "initialValue": 1177.1448,
    "currentValue": 1099.875,
    "cashPnl": -77.2698,
    "percentPnl": -6.5641,
    "totalBought": 14665,
    "realizedPnl": 0,
    "percentRealizedPnl": -6.5641,
    "curPrice": 0.075,
    "redeemable": false,
    "mergeable": false,
    "title": "Will Hellas Verona FC win on 2026-01-07?",
    "slug": "sea-nap-ver-2026-01-07-ver",
    "icon": "https://polymarket-upload.s3.us-east-2.amazonaws.com/Serie-A-Logo.png",
    "eventId": "122426",
    "eventSlug": "sea-nap-ver-2026-01-07",
    "outcome": "Yes",
    "outcomeIndex": 0,
    "oppositeOutcome": "No",
    "oppositeAsset": "6302424976257713133235885772802750223651713164462894097220334177185802042534",
    "endDate": "2026-01-07",
    "negativeRisk": true
  },
  {
    "proxyWallet": "0xe60a9b0be459d9849bc2339dac20517639ae6a47",
    "asset": "29038044678071528535844055565829780516083127970034019127925868019453242609149",
    "conditionId": "0x8d65d13b6af5cda46f9ef1f0edd6e4a3e84247572298c821ad3e08201ba9219e",
    "size": 110,
    "avgPrice": 0.1986,
    "initialValue": 21.8499,
    "currentValue": 20.35,
    "cashPnl": -1.4999,
    "percentPnl": -6.8645,
    "totalBought": 110,
    "realizedPnl": 0,
    "percentRealizedPnl": -6.8648,
    "curPrice": 0.185,
    "redeemable": false,
    "mergeable": false,
    "title": "Will SSC Napoli vs. Hellas Verona FC end in a draw?",
    "slug": "sea-nap-ver-2026-01-07-draw",
    "icon": "https://polymarket-upload.s3.us-east-2.amazonaws.com/Serie-A-Logo.png",
    "eventId": "122426",
    "eventSlug": "sea-nap-ver-2026-01-07",
    "outcome": "Yes",
    "outcomeIndex": 0,
    "oppositeOutcome": "No",
    "oppositeAsset": "95112836892198180846998784896569422395400572439224025482148126785932684619470",
    "endDate": "2026-01-07",
    "negativeRisk": true
  }
]
