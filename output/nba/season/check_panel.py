from panel_rules import *
def report(mode):
 z=read(mode)
 lines=list(csv.DictReader(open(mode+'_lines.csv',encoding='utf-8-sig')))
 assert len(lines)==len(set(r['id'] for r in lines))==11323
 md={r['id']:r for r in lines}
 for x in z:
  m=md[x['id']]
  assert int(m['start'])<=x['t']<int(m['stop']) and x['score']<x['line']
  assert (int(m['final'])>x['line'])==bool(x['win'])
  assert abs(x['pnl']-(x['win']/x['p']-1))<1e-9
  assert .8<=x['low']<=x['p']<.95
 cohort=set(x['game'] for x in csv.DictReader(open('minute_lines.csv',encoding='utf-8-sig')) if x['status']=='ok')
 print('observed games',len({r['game'] for r in lines if r['status']=='ok'}),'qualified games',len(set(x['game'] for x in z)))
 print('observations',sum(int(x['points']) for x in lines))
 for lo,hi in [(80,95),(81,87)]:
  orig=choose(z,lo,hi,lo==81,single=True)
  panel=choose(z,lo,hi,lo==81)
  first={x['game']:x for x in panel}
  assert all(first[x['game']]['t']<=x['t'] for x in orig)
  print(lo,'earlier',sum(first[x['game']]['t']<x['t'] for x in orig),'first3',sum(x['left']>2700 for x in panel),'nonfirst',sum(not x['first_line'] for x in panel))
  print('matched',stats([x for x in panel if x['game'] in cohort]))
  print('months',[(m,stats([x for x in panel if x['game'][-5:-3]==m])['usd']) for m in ('10','11','12')])
  print('cost 1c',sum(x['win']/(x['p']+.01)-1 for x in panel if x['p']+.01<.95))
 results=list(csv.DictReader(open(mode+'_results.csv',encoding='utf-8-sig')))
 entries=list(csv.DictReader(open(mode+'_entries.csv',encoding='utf-8-sig')))
 for r in results:
  subset=[x for x in entries if (x['rule'],x['policy'])==(r['rule'],r['policy'])]
  assert len(set(x['game'] for x in subset))==len(subset)==int(r['n'])
  assert abs(sum(float(x['pnl']) for x in subset)-float(r['usd']))<.00001
 print('verified',len(results))
if __name__=='__main__':report(sys.argv[1])
