from panel_rules import *
def detail(mode):
 data=read(mode)
 top=next(csv.DictReader(open(mode+'_line_grid.csv',encoding='utf-8-sig')))
 fn={'all':lambda x:True,'Q4':lambda x:x['quarter']==4,'before4':lambda x:x['quarter']<4,'early':lambda x:x['left']>=360,'last6':lambda x:0<x['left']<=360,'close':lambda x:x['margin']<=10,'pace5':lambda x:x['pts5']>=0 and x['left']>0 and x['pts5']*x['left']>=300*x['need'],'slow5':lambda x:x['pts5']>=0 and x['left']>0 and x['pts5']*x['left']<300*x['need']}[top['rule']]
 z=choose([x for x in data if top['rule']=='all' or (x['age']<=60 and x['quarter']<=4 and fn(x))],int(top['lo']),int(top['hi']))
 assert len(z)==int(top['n']) and stats(z)['usd']==float(top['usd'])
 save(mode+'_grid_first',z)
 print(top,stats(z))
if __name__=='__main__':detail(sys.argv[1])
