import sys
sys.path.insert(0,'../season')
from scores import *
D=dt.date(2025,10,21)
def day25(i):
 d=(D+dt.timedelta(days=i)).strftime('%Y%m%d')
 return [(d,e) for e in fetch('d'+d,url+'scoreboard',dates=d)['events'] if e['status']['type']['completed']]
def schedule():
 with cf.ThreadPoolExecutor(7) as pool:events=sum(pool.map(day25,range(245)),[])
 names={'sa':'sas','gs':'gsw','ny':'nyk','no':'nop','utah':'uta','wsh':'was'}
 out={}
 for d,e in events:
  teams=sorted(e['competitions'][0]['competitors'],key=lambda t:t['homeAway'])
  a,b=[names.get(t['team']['abbreviation'].lower(),t['team']['abbreviation'].lower()) for t in teams]
  out[f'nba-{a}-{b}-{d[:4]}-{d[4:6]}-{d[6:]}']=e['id']
 return out
def meta():
 with cf.ThreadPoolExecutor(8) as pool:
  return {m['id']:m for h in pool.map(gamma,[D+dt.timedelta(days=i) for i in range(0,249,4)]) for m in h}
def down(id):
 x=pbp(id)
 return len((x or {}).get('plays',[]))
if __name__=='__main__':
 with cf.ThreadPoolExecutor(2) as p:
  task=p.submit(meta)
  s=schedule();json.dump(s,open('schedule.json','w'));print(len(s),flush=True)
  with cf.ThreadPoolExecutor(7) as pool:
   f=[pool.submit(down,x) for x in s.values()]
   m=task.result();print('markets',len(m),flush=True)
   print('empty',sum(not x.result() for x in f))
