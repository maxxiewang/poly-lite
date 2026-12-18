from baseline_b_v1.check import baseline,compare
import csv,collections,statistics
def read(f):return list(csv.DictReader(open(f+'.csv',encoding='utf-8-sig')))
def save(f,z):
 with open(f+'.csv','w',newline='',encoding='utf-8-sig') as h:
  w=csv.DictWriter(h,fieldnames=z[0].keys());w.writeheader();w.writerows(z)
def idx(x):return x['game'],x['id'],x['utc']
base=baseline()
b={x['game']:x for x in base}
simple=read('simplified_B')
a={idx(x):x for x in read('activity_input')}
loss=[x for x in base if not float(x['win'])]
assert len(loss)==15 and len(simple)==241
def classify(x):
 old=b.get(x['game'])
 if not old:return 'new'
 if idx(old)==idx(x):return 'same'
 return 'same_line' if old['id']==x['id'] else 'other_line'
print(collections.Counter((classify(x),b.get(x['game'],{}).get('win','-'),x['win']) for x in simple))
print('shortfall',sorted(int(float(x['shortfall'])) for x in loss))
for q in (2,3,4):
 for first in (True,False):
  sub=[x for x in base if float(x['quarter'])==q and (float(x['qleft'])>360)==first]
  if sub:print(q,first,len(sub),sum(not float(x['win']) for x in sub),round(sum(float(x['pnl']) for x in sub),2))
for key in ['margin','pts3','pts5','required','age','fills10','dollars10']:
 print(key,[round(statistics.median(float(x.get(key,a[idx(x)].get(key))) for x in base if float(x['win'])==w),2) for w in (0,1)])
rules={'excludeQ2':lambda x:x['quarter']!=2,'excludeQ4':lambda x:x['quarter']!=4,'first6':lambda x:x['qleft']>360,'gap10':lambda x:x['margin']<=10,'gap15':lambda x:x['margin']<=15,'fresh15':lambda x:x['age']<=15,'need4':lambda x:x['required']<=4,'pace3':lambda x:x['pts3']>=3*x['required'],'pace5':lambda x:x['pts5']>=5*x['required']}
res=[]
for name,fn in rules.items():
 keep=[x for x in base if fn({k:float(x[k]) for k in ['quarter','qleft','margin','age','required','pts3','pts5']})]
 r=compare(keep);res.append(dict(rule=name,**r))
 print(name,r['removed_wins'],r['removed_losses'],round(r['delta_usd'],2))
save('B_fixed_filters',res)
save('B_fixed_losses',loss)
save('B_simple_loss_review',[dict(**x,relation=classify(x),base_line=b.get(x['game'],{}).get('line',''),base_win=b.get(x['game'],{}).get('win','')) for x in simple if x['win']=='0'])
print('new losses',collections.Counter((float(x['pressure'])>4.5,float(x['age'])>30) for x in simple if x['win']=='0' and classify(x)!='same'))
