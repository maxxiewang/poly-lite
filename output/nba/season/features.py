from replay import *
import itertools,statistics
def build():
 s=sched();a={r['game']:r for r in csv.DictReader(open('audit.csv',encoding='utf-8-sig'))}
 rows=[]
 for game,m in json.load(open('chosen.json')).items():
  r=a[game]
  if r['status']!='observed':continue
  line=float(r['line']);y=int(r['winner'])
  plays=pbp(s[game])['plays']
  info=[]
  for x in plays:
   q=x['period']['number'];c=x['clock']['displayValue']
   sec=sum(float(v)*60**i for i,v in enumerate(reversed(c.split(':'))))
   info.append((ts(x['wallclock']),q,(4-q)*720+sec,x['awayScore']+x['homeScore'],abs(x['awayScore']-x['homeScore'])))
  start=info[0][0];stop=min([ts(m['closedTime']),info[-1][0]]+[x[0] for x in info if x[3]>line])
  info.sort(key=lambda x:x[0]);times=[x[0] for x in info]
  ticks=collections.defaultdict(list)
  for x in trades(m):
   if x['outcome']=='Over' and start<=x['timestamp']<stop:ticks[x['timestamp']].append(x['price'])
  for t,v in sorted(ticks.items()):
   if min(v)<.8 or max(v)>=.95:continue
   j=bisect.bisect_left(times,t)-1
   if j<0:raise ValueError(game)
   u,q,left,total,gap=info[j];need=int(line+0.5)-total
   prior=next((z for z in reversed(info[:j]) if z[2]>=left+300),None)
   pts=total-prior[3] if prior else -1
   rows.append(dict(game=game,utc=dt.datetime.fromtimestamp(t,dt.timezone.utc).isoformat(),line=line,p=max(v),low=min(v),quarter=q,left=left,score=total,margin=gap,need=need,points5=pts,age=t-u,win=y,pnl=y/max(v)-1,final=plays[-1]['awayScore']+plays[-1]['homeScore']))
 save('ticks',rows)
if __name__=='__main__':build()

