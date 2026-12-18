from matching import *
from full_panel import game_info,price
import csv,bisect
def save(name,rows):
 with open(name+'.csv','w',newline='',encoding='utf-8-sig') as f:
  w=csv.DictWriter(f,fieldnames=list(rows[0]))
  w.writeheader();w.writerows(rows)
def phase(k,e):
 if k.endswith('2025-12-16'):return 'cup_final'
 return {2:'regular',5:'playin',3:'playoffs'}[e['season']['type']]
def line(m):return float(m['slug'].split('-total-')[1].replace('pt','.'))
def prepare():
 events,groups,bad=link()
 for m in bad:
  # Originally postponed events whose archived gameStartTime is absent or stale.
  if 'world' in m['slug'] or 'stars' in m['slug']:continue
  candidates=[k for k in events if k[:-10]==m['slug'].split('-total-')[0][:-10] and 0<ts(m['closedTime'])-ts(events[k]['date'])<12*3600]
  assert len(candidates)==1,(m,candidates)
  groups[candidates[0]].append(m)
 games=[];lines=[];clock={}
 for k,e in sorted(events.items(),key=lambda v:v[0][-10:]):
  ms=groups[k];p=phase(k,e)
  score=sum(int(x['score']) for x in e['competitions'][0]['competitors'])
  plays=load('p'+e['id'])['plays']
  gm=dict(game=k,phase=p,espn=e['id'],lines=len(ms),final=score,plays=len(plays),gamma_score='',status='ok')
  games.append(gm)
  if not ms:gm['status']='no_total';continue
  if not all(v.get('wallclock') for v in plays):gm['status']='missing_clock';continue
  a,b,total,info=game_info(e['id']);clock[k]=info
  scores={sum(map(int,m['score'].split('-'))) for m in ms if m['score']}
  gm['gamma_score']='|'.join(map(str,scores))
  if score!=total or scores-{total}:gm['status']='score_conflict'
  elif not scores:gm['status']='no_gamma_score'
  elif plays[-1]['period']['number']<4 or a>=b:gm['status']='bad_clock'
  for m in ms:
   l=line(m);y=int(json.loads(m['outcomePrices'])[0])
   lo=max(a,ts(m['createdAt']));hi=min([b,ts(m['closedTime'])]+[v[0] for v in info if v[3]>l])
   if y!=int(total>l):gm['status']='settlement_conflict'
   lines.append(dict(game=k,id=m['id'],slug=m['slug'],line=l,win=y,start=lo,stop=hi,score_available=int(bool(m['score']))))
 save('games',games);save('lines',lines)
 pathlib.Path('clock.json.gz').write_bytes(gzip.compress(json.dumps(clock).encode(),1))
 print(collections.Counter((x['phase'],x['status']) for x in games),len(lines),sum(x['start']>=x['stop'] for x in lines))
if __name__=='__main__':prepare()
