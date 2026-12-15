"""Offline full-game total lines. Run from output/nba/season after collect_lines.py."""
from replay import *
from decimal import Decimal
def loadfile(name):
 return json.loads(gzip.decompress(pathlib.Path(name+'.json.gz').read_bytes()))
def price(v):
 return float(Decimal(str(v)).quantize(Decimal('0.000001')))
def game_info(eid):
 plays=loadfile('p'+eid)['plays']
 info=[]
 for x in plays:
  q=x['period']['number']
  sec=sum(float(v)*60**i for i,v in enumerate(reversed(x['clock']['displayValue'].split(':'))))
  info.append((ts(x['wallclock']),q,(4-q)*720+sec,x['awayScore']+x['homeScore'],abs(x['awayScore']-x['homeScore'])))
 start,end,final=info[0][0],info[-1][0],info[-1][3]
 info.sort(key=lambda z:z[0])
 return start,end,final,info
def tape(m):
 for i in range(100):
  h=loadfile(f't{m["id"]}-{i}')
  for x in h['data']:
   assert x['condition_id']==m['conditionId']
   if x['outcome']=='Over':yield x['timestamp'],price(x['price'])
  if not h['pagination']['has_more']:return
 raise ValueError(m['slug'])
def build(mode):
 chosen=json.load(open('chosen.json'));sch=sched()
 groups=collections.defaultdict(list)
 for m in json.load(open('all_lines.json')):
  groups[m['slug'].split('-total-')[0]].append(m)
 assert groups.keys()==sch.keys()==chosen.keys()
 events=[];audit=[]
 for game,markets in groups.items():
  start,end,final,info=game_info(sch[game])
  times=[v[0] for v in info]
  score_ok=final==sum(map(int,chosen[game]['events'][0]['score'].split('-')))
  for m in markets:
   line=float(m['slug'].split('-total-')[1].replace('pt','.'))
   a=max(start,ts(m['createdAt']))
   b=min([end,ts(m['closedTime'])]+[v[0] for v in info if v[3]>line])
   win=int(json.loads(m['outcomePrices'])[0])
   r=dict(game=game,line=line,id=m['id'],status='ok',points=0,band=0,start=a,stop=b,final=final,win=win)
   audit.append(r)
   if not score_ok or (final>line)!=win:r['status']='score_conflict';continue
   ticks=collections.defaultdict(list)
   if mode=='minute':
    name='../over_audit/'+m['id']
    if not pathlib.Path(name+'.json.gz').exists():r['status']='outside_archive';continue
    h=loadfile(name);assert not h['pagination']['has_more']
    for x in h['data']:
     if x['resolution_seconds']==60 and a<=x['timestamp'] and x['timestamp']+60<b:
      ticks[x['timestamp']+60].append(price(x['price']))
   else:
    for t,p in tape(m):
     if a<=t<b:ticks[t].append(p)
   r['points']=len(ticks)
   if not ticks:r['status']='no_observations';continue
   for t,v in ticks.items():
    if not .80<=min(v)<=max(v)<.95:continue
    j=bisect.bisect_left(times,t)-1
    if j<0:continue
    u,q,left,total,gap=info[j];need=int(line+.5)-total
    assert need>0
    prior=next((z for z in reversed(info[:j]) if z[2]>=left+180),None)
    pts=total-prior[3] if prior else -1
    prior5=next((z for z in reversed(info[:j]) if z[2]>=left+300),None)
    pts5=total-prior5[3] if prior5 else -1
    r['band']+=1
    events.append(dict(game=game,id=m['id'],line=line,first_line=int(m['id']==chosen[game]['id']),t=t,utc=dt.datetime.fromtimestamp(t,dt.timezone.utc).isoformat(),p=max(v),low=min(v),age=t-u,quarter=q,left=left,score=total,margin=gap,need=need,pts3=pts,pts5=pts5,win=win,pnl=win/max(v)-1))
 events.sort(key=lambda x:(x['game'],x['t'],x['line']))
 save(mode+'_lines',audit);save(mode+'_candidates',events)
 for status in set(x['status'] for x in audit):
  z=[x for x in audit if x['status']==status];print(status,len(z),len(set(x['game'] for x in z)))
 print('band',sum(x['band']>0 for x in audit),len(events))
 return events
if __name__=='__main__':build(sys.argv[1])

