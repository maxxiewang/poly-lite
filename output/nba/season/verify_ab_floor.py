from ab_floor import *
from panel_rules import choose
def readcsv(name):return list(csv.DictReader(open(name+'.csv',encoding='utf-8-sig')))
assert evidence([0,60,120,180],[.65,.66,.67,.1],180,3)==(60,.65,3)
assert evidence([1,60,120,180],[.65,.66,.67,.1],180,3)[0]>300
assert evidence([0,60,121,180],[.65,.4,.67,.9],180,3)==(61,.4,3)
for mode in ('minute','trade'):
 rr=readcsv(mode+'_ab_floor');ee=readcsv(mode+'_ab_floor_entries')
 assert len(rr)==(2088 if mode=='minute' else 4176)
 def key(x):return tuple(x[f] for f in ['strategy','lo','hi','maxgap','minutes','floor'])
 groups=collections.defaultdict(list)
 for x in ee:groups[key(x)].append(x)
 for r in rr:
  if (r['lo'],r['hi']) not in [('85','86'),('80','95')] or (r['minutes']=='0' and r['maxgap']=='300'):continue
  z=groups[key(r)]
  assert len(z)==len(set(x['game'] for x in z))==int(r['n'])
  assert abs(sum(float(x['win'])/float(x['p'])-1 for x in z)-float(r['usd']))<.000001
  if r['minutes']!='0':
   assert all(float(x['gap'])<=int(r['maxgap']) and float(x['minimum'])>=int(r['floor'])/100 for x in z)
  elif mode=='trade' and r['lo']=='85':
   old=readcsv('A85_first' if r['strategy']=='A' else 'B85_combo')
   assert {(x['game'],x['utc'],x['id']) for x in old}=={(x['game'],x['utc'],x['id']) for x in z}
  if r['hi']=='95' and r['floor']=='65' and r['maxgap']==('60' if mode=='minute' else '300') and (r['minutes']=='10' or r['strategy']=='B'):
   print(mode,r['strategy'],r['minutes'],r['with_history'],r['n'],r['loss'],r['usd'],r['avg'],r['changed_line'])
 print('validated',mode)
 for k in 'AB':
  r=next(x for x in rr if x['strategy']==k and x['minutes']!='0' and x['maxgap']==('60' if mode=='minute' else '300') and int(x['n'])>0)
  print('best',key(r),r['n'],r['loss'],r['usd'])

