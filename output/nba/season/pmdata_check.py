from full_panel import *
import duckdb
def utc(t):return dt.datetime.fromtimestamp(t,dt.timezone.utc).date()
d=duckdb.read_parquet(os.environ['TEMP']+'/pmdata_nba.parquet')
rows=d.filter("market_slug like 'nba-%-total-%'").select("market_slug,record_start,record_end,yes_outcome,no_outcome").fetchall()
cat={k:(utc(a.timestamp()),utc(b.timestamp()),y,n) for k,a,b,y,n in rows}
sch=sched();games={k:game_info(v)[:2] for k,v in sch.items()}
out=[]
for m in json.load(open('all_lines.json')):
 k=m['slug'];g=k.split('-total-')[0];a,b=games[g];a=utc(max(a,ts(m['createdAt'])));b=utc(min(b,ts(m['closedTime'])))
 u,v,y,n=cat.get(k,(None,None,None,None))
 out.append(dict(game=g,slug=k,start_utc=a,end_utc=b,record_start=u,record_end=v,yes=y,no=n,covered=bool(u and u<=a<=b<=v),files=1+(b-a).days))
save('pmdata_coverage',out)
print(len(out),len(set(x['game'] for x in out)),collections.Counter((x['covered'],x['yes'],x['no']) for x in out),sum(x['files'] for x in out))
bad=[x for x in out if not x['covered']]
print(len(set(x['game'] for x in bad)),bad[:1])
