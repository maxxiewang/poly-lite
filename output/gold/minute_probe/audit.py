import datetime as dt,json,pathlib
from datetime import timezone as z
def date(t):return dt.datetime.fromtimestamp(t,z.utc).isoformat()
ev=sum([json.load(open('page%d.json'%n)) for n in [0,100,200]],[])
for i,e in enumerate(ev):
 paths=[pathlib.Path(str(i)+k+'.json') for k in ('','d')]
 if not all(f.exists() for f in paths):continue
 a,b=[json.loads(f.read_bytes())['data'] for f in paths]
 if not a+b:continue
 common=sorted(set(x['timestamp'] for x in a)&set(x['timestamp'] for x in b))
 print(i,len(a),len(b),date(min(x['timestamp'] for x in a+b)),len(common),next((date(x) for x,y in zip(common,common[59:]) if y-x==3540),None),e['startDate'],e['endDate'])
print('files',len(list(pathlib.Path('.').glob('[0-9]*.json'))))
