import json,pathlib,datetime,statistics
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.dates as md
p=pathlib.Path('output/research/qingdao_20260912');tz=datetime.timezone(datetime.timedelta(hours=8));dt=lambda t:datetime.datetime.fromtimestamp(t,tz)
a=datetime.datetime(2026,9,12,8,tzinfo=tz).timestamp();b=a+36000
s={k:sorted([x for x in json.loads((p/f'history_4431526_{k}.json').read_text(encoding='utf-8-sig'))['history'] if a<=x['t']<b],key=lambda x:x['t']) for k in ['Yes','No']}
f,axs=plt.subplots(2,1,figsize=(12,8),layout='constrained');report={}
for side,color in [('Yes','#158a74'),('No','#d56b36')]:
 h=s[side]
 for ax in axs:ax.plot([dt(x['t']) for x in h],[x['p']*100 for x in h],color=color,label=side,marker='.',markersize=2,linewidth=1.3)
 changes=[{'from':dt(x['t']).isoformat(),'to':dt(y['t']).isoformat(),'from_cents':x['p']*100,'to_cents':y['p']*100,'change':round((y['p']-x['p'])*100,4),'seconds':y['t']-x['t']} for x,y in zip(h,h[1:])];v=sorted(abs(x['change']) for x in changes)
 report[side]={'points':len(h),'unique_timestamps':len(set(x['t'] for x in h)),'invalid_prices':sum(not 0<=x['p']<=1 for x in h),'median_abs_change':statistics.median(v),'p95_abs_change':v[int(.95*(len(v)-1))],'changes_ge5c':sum(x>=5 for x in v),'changes_ge10c':sum(x>=10 for x in v),'largest_changes':sorted(changes,key=lambda x:abs(x['change']),reverse=True)[:5]}
for ax in axs:
 ax.axhline(80,color='gray',ls='--',lw=.8);ax.set_ylim(-2,102);ax.set_ylabel('Historical price (cents)');ax.grid(alpha=.2);ax.legend();ax.xaxis.set_major_formatter(md.DateFormatter('%H:%M',tz=tz))
axs[0].set_xlim(dt(a),dt(b));axs[0].set_title('Qingdao 27 C | 2026-09-12 | Beijing time (UTC+8)')
axs[1].set_xlim(dt(a+20400),dt(a+22800));axs[1].set_title('13:40-14:20 zoom | Lines connect samples, not intraminute paths')
f.savefig(p/'27c_yes_no.png',dpi=160)
y={int((x['t']-a)//60):x for x in s['Yes']};n={int((x['t']-a)//60):x for x in s['No']};pairs=[(y[k]['p']+n[k]['p'],abs(y[k]['t']-n[k]['t'])) for k in y.keys()&n.keys()];report['pairs']={'max_time_offset':max(x[1] for x in pairs),'max_sum_deviation_cents':max(abs(x[0]-1)*100 for x in pairs),'same_timestamp_count':sum(x[1]==0 for x in pairs)}
(p/'27c_analysis.json').write_text(json.dumps(report,indent=2),encoding='utf-8');print(json.dumps(report,indent=2))
