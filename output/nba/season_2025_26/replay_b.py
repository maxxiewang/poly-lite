from extract import *
def stats(label,rows):
 picks=[r for r in rows if r['status']=='entry']
 n=len(picks);wins=sum(r['win'] for r in picks);net=sum(r['pnl'] for r in picks)
 idle=sum(r['status']=='no_signal' for r in rows)
 return dict(phase=label,games=len(rows),observed=n+idle,no_signal=idle,excluded=len(rows)-n-idle,entries=n,wins=wins,losses=n-wins,win_pct=round(wins*100/n,3) if n else '',proxy_usd=round(net,6),mean_usd=round(net/n,6) if n else '')
def run(partial=False):
 clock=load('clock')
 games={r['game']:r for r in readcsv('games')}
 lines=readcsv('lines')
 ticks={}
 for batch in batches():
  if partial and not pathlib.Path('over'+batch[0]['id']+'.json.gz').exists():continue
  v=load('over'+batch[0]['id'])
  assert set(v)=={m['id'] for m in batch}
  ticks.update(v)
 bygame=collections.defaultdict(list)
 for r in lines:bygame[r['game']].append(r)
 entries=[];audit=[]
 for g,r in games.items():
  r.update(observed_lines=0,points=0)
  ms=bygame[g]
  if any(m['id'] not in ticks for m in ms):
   r['status']='pending';continue
  if not ms:continue
  info=clock[g];times=[v[0] for v in info]
  if any(y-x>12*3600 for x,y in zip(times,times[1:])):r['status']='bad_clock'
  candidates=[]
  for m in ms:
   raw,h=ticks[m['id']]
   a,b=int(m['start']),int(m['stop'])
   tape_=[x for x in h if a<=x[0]<b]
   audit.append(dict(**m,raw_over=raw,observations=len(tape_)))
   if not tape_:continue
   r['points']+=len(tape_);r['observed_lines']+=1
   if r['status']!='ok':continue
   line=float(m['line'])
   for t,low,p in tape_:
    if not .85<=low<=p<.86:continue
    j=bisect.bisect_left(times,t)-1
    if j<0:continue
    u,q,left,total,gap=info[j]
    if q not in (2,3,4) or left<360 or t-u>30:continue
    need=line+.5-total
    if need<=0 or need*60>4.5*left:continue
    y=int(m['win'])
    candidates.append(dict(game=g,phase=r['phase'],slug=m['slug'],id=m['id'],line=line,t=t,utc=dt.datetime.fromtimestamp(t,dt.timezone.utc).isoformat(),p=p,low=low,age=t-u,quarter=q,left=left,score=total,margin=gap,need=need,pressure=need*60/left,final=int(r['final']),win=y,pnl=y/p-1))
    break
  if r['status']!='ok':continue
  if not r['points']:r['status']='no_over';continue
  if not candidates:r['status']='no_signal';continue
  x=min(candidates,key=lambda x:(x['t'],x['line']))
  entries.append(x)
  r.update(status='entry',win=x['win'],pnl=x['pnl'])
 rows=list(games.values())
 for r in rows:r.setdefault('pnl','');r.setdefault('win','')
 summary=[stats(k,[x for x in rows if x['phase']==k]) for k in ['regular','playin','playoffs','cup_final']]
 summary.append(stats('all',rows))
 print(collections.Counter(r['status'] for r in rows))
 for v in summary:print(*v.values())
 if partial:return
 assert len(ticks)==8709 and len(audit)==8671 and len(games)==1322
 save('coverage',rows);save('line_audit',audit);save('B_entries',entries);save('B_losses',[x for x in entries if not x['win']]);save('B_results',summary)
 save('B_months',[stats(k,[x for x in rows if x['game'][-10:-3]==k]) for k in sorted(set(x['game'][-10:-3] for x in rows))])
if __name__=='__main__':run('--partial' in sys.argv)
