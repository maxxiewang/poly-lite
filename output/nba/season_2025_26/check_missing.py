from matching import *
e,g,b=link()
print([(m['slug'],m['closedTime'],m['score']) for m in b[5:]])
def check(k):
 day=dt.date.fromisoformat(k[-10:])
 for i in range(2):
  slug=k[:-10]+str(day+dt.timedelta(days=i))
  h=fetch('extra'+slug,'https://gamma-api.polymarket.com/events',slug=slug)
  if h:print(slug,h[0].get('score'),len(h[0]['markets']),[(m['slug'],m.get('sportsMarketType')) for m in h[0]['markets'] if 'total-' in m['slug']][:2])
with cf.ThreadPoolExecutor(4) as p:list(p.map(check,e.keys()-g.keys()))
