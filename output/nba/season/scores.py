from season import *
url='https://site.api.espn.com/apis/site/v2/sports/basketball/nba/'
def day(i):
 d=(dt.date(2026,10,20)+dt.timedelta(days=i)).strftime('%Y%m%d')
 return [(d,e) for e in fetch('d'+d,url+'scoreboard',dates=d)['events']]
def pbp(id):return fetch('p'+id,url+'summary',event=id)
def sched():
 with cf.ThreadPoolExecutor(6) as pool:events=sum(pool.map(day,range(56)),[])
 names={'sa':'sas','gs':'gsw','ny':'nyk','no':'nop','utah':'uta','wsh':'was','phx':'phx','bkn':'bkn'}
 out={}
 for d,e in events:
  teams=sorted(e['competitions'][0]['competitors'],key=lambda t:t['homeAway'])
  a,b=[names.get(t['team']['abbreviation'].lower(),t['team']['abbreviation'].lower()) for t in teams]
  out[f'nba-{a}-{b}-{d[:4]}-{d[4:6]}-{d[6:]}']=e['id']
 return out
if __name__=='__main__':
 s=sched();g=json.load(open('chosen.json'));print(len(s),len(g.keys()&s.keys()),sorted(g.keys()-s.keys())[:6],sorted(s.keys()-g.keys())[:6],flush=True)
 with cf.ThreadPoolExecutor(6) as pool:
  for i,x in enumerate(pool.map(pbp,s.values())):
   if i%100==0:print(i,len((x or {}).get('plays',[])),flush=True)
