from season import *
def markets():
 gs=json.load(open('chosen.json'))
 ms={}
 for i in range(0,57,4):
  for m in gamma(dt.date(2026,10,20)+dt.timedelta(days=i)):
   if m['slug'].split('-total-')[0] in gs:
    ms[m['id']]={k:m.get(k) for k in ('slug','id','createdAt','closedTime','outcomes','outcomePrices','conditionId','gameStartTime')}
 assert len(ms)==len(set(m['slug'] for m in ms.values()))==len(set(m['conditionId'] for m in ms.values()))
 return list(ms.values())

