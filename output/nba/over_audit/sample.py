from probe import *
def sample(date):
 h=fetch('sample'+date,'https://gamma-api.polymarket.com/markets',tag_id=745,sports_market_types='totals',closed='true',order='volumeNum',ascending='false',limit=15,end_date_min=date+'T00:00:00Z',end_date_max=date+'T23:59:59Z')
 m=next((m for m in h if m.get('gameStartTime') and m.get('closedTime') and 'total-' in m['slug']),None)
 if not m:return print(date,'no sample')
 t=fetch('trades'+date,'https://data-api.polymarket.com/v2/trades',conditionId=m['conditionId'],limit=1000)
 print(m['slug'],len(hist(m)['data']),len(t['data']),t['pagination']['has_more'],sum(ts(m['gameStartTime'])<=x['timestamp']<ts(m['closedTime']) for x in t['data']))
with cf.ThreadPoolExecutor(4) as pool:list(pool.map(sample,['2026-11-20','2026-10-30','2026-04-10','2025-12-20']))
