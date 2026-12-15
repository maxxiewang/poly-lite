from download import *
def load(p):return json.loads(gzip.decompress(pathlib.Path(p+'.json.gz').read_bytes()))
def link():
 s=json.load(open('schedule.json'));byid={v:k for k,v in s.items()}
 events={byid[e['id']]:e for i in range(245) for e in load('d'+(D+dt.timedelta(days=i)).strftime('%Y%m%d'))['events'] if e['id'] in byid and '2026-02-15' not in byid[e['id']]}
 teams=collections.defaultdict(list)
 for k,e in events.items():teams[k[:-10]].append((ts(e['date']),k))
 groups=collections.defaultdict(list);bad=[]
 for m in json.load(open('markets.json')):
  if 'Over' not in m['outcomes']:continue
  k=m['slug'].split('-total-')[0]
  choices=sorted((abs(t-ts(m['gameStartTime'])),j) for t,j in teams[k[:-10]]) if m['gameStartTime'] else []
  if not choices or choices[0][0]>21600:bad.append(m);continue
  groups[choices[0][1]].append(m)
 return events,groups,bad
if __name__=='__main__':
 e,g,b=link();print(len(e),len(g),len(b),[k for k in e if k not in g]);print([(m['slug'],m['gameStartTime']) for m in b[:6]])
 print(collections.Counter(m['outcomePrices'] for v in g.values() for m in v).most_common(6))
 print([(m['slug'],m['gameStartTime']) for v in g.values() for m in v if not m['slug'].endswith('pt5')][:5])
 print(collections.Counter(e[k]['season']['type'] for k in e))
