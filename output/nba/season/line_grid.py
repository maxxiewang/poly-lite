from panel_rules import *
def grid(mode):
 data=read(mode)
 out=[]
 # Sample state at the last play strictly before the price timestamp.
 for name,fn in {
  'all':lambda x:True,'Q4':lambda x:x['quarter']==4,'before4':lambda x:x['quarter']<4,
  'early':lambda x:x['left']>=360,'last6':lambda x:0<x['left']<=360,
  'close':lambda x:x['margin']<=10,
  'pace5':lambda x:x['pts5']>=0 and x['left']>0 and (x['pts5']*x['left']-300*x['need'])>=0,
  'slow5':lambda x:x['pts5']>=0 and x['left']>0 and (x['pts5']*x['left']-300*x['need'])<0}.items():
  z=[x for x in data if name=='all' or (x['age']<=60 and x['quarter']<=4 and fn(x))]
  for lo,hi in combinations(range(80,96),2):
   # data are already ordered by game, second and ascending total.
   selected={}
   for x in z:
    if x['game'] not in selected and lo/100<=x['low']<=x['p']<hi/100:selected[x['game']]=x
   d=stats([dict(x,choices=1) for x in selected.values()]);del d['multi']
   out.append(dict(rule=name,lo=lo,hi=hi,**d))
 out.sort(key=lambda x:-x['usd'])
 assert len(out)==960
 save(mode+'_line_grid',out)
 print(out[:2])
if __name__=='__main__':grid(sys.argv[1])

