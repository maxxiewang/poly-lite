from extract import *
def audit():
 rows=readcsv('line_audit');meta={m['id']:m for m in rows}
 g={r['game']:r for r in readcsv('coverage')}
 clocks=load('clock')
 entries={r['game']:r for r in readcsv('B_entries')}
 earliest={};all_ids=set()
 for batch in batches():
  d=load('over'+batch[0]['id'])
  for mid,(_,ticks) in d.items():
   if mid not in meta:continue
   all_ids.add(mid)
   m=meta[mid];game=m['game']
   if g[game]['status'] not in ('entry','no_signal'):continue
   info=clocks[game];l=float(m['line'])
   for t,lo,p in ticks:
    if not (int(m['start'])<=t<int(m['stop']) and lo>=.85 and p<.86):continue
    prev=next((x for x in reversed(info) if x[0]<t),None)
    if not prev:continue
    u,q,s,total,_=prev
    if q in (2,3,4) and s>=360 and t-u<=30 and 0<l+.5-total<=s*.075:
     item=(t,l,p,mid)
     earliest[game]=min(earliest.get(game,item),item)
 assert len(all_ids)==8671
 assert earliest=={k:(int(x['t']),float(x['line']),float(x['p']),x['id']) for k,x in entries.items()}
 print('earliest signals verified',len(earliest))
 print('data',len(rows),sum(int(x['raw_over']) for x in rows),sum(int(x['observations']) for x in rows),sum(int(x['observations'])>0 for x in rows))
 print('observed lines',sum(int(r['observed_lines']) for r in g.values() if r['status'] in ('entry','no_signal')))
 print('month',[(x['phase'],x['entries'],x['proxy_usd']) for x in readcsv('B_months')])
 print('quarter',[(q,len(z),sum(int(x['win']) for x in z),round(sum(float(x['pnl']) for x in z),3)) for q in ('2','3','4') if (z:=[x for x in entries.values() if x['quarter']==q])])
if __name__=='__main__':audit()
