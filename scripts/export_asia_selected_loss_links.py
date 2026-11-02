#!/usr/bin/env python3
"""Restore the original unrestricted 19-city study and export losing-market links."""
import csv
import gzip
import hashlib
import json
import re

from audit_weather_price_tail_exit import ROOT,write_csv

OUT=ROOT/'output/weather/asia_19_entry_1h_floor45_90_98'


def main():
    s=json.loads((OUT/'summary.json').read_text())
    v=json.loads((OUT/'validation.json').read_text())
    assert v['passed'] and s['city_count']==v['cities']==19
    links=[]
    for city in s['cities']:
        c=city['city'];q=city['selected_rule']['threshold_cents']
        assert city['selected_rule']==city['grid'][0]
        with (OUT/'cities'/str(c['id'])/'selected_daily.csv').open() as f:rows=list(csv.DictReader(f))
        assert {int(r['threshold_cents']) for r in rows}=={q}
        losses=[r for r in rows if r['status']=='buy_hold' and r['final_winner']=='False']
        assert sum(r['in_common_cohort']=='True' for r in losses)==city['selected_rule']['losses']
        inventory=json.loads((ROOT/city['source_inventory']).read_text())
        audits={a['market_date']:a for a in inventory['audit']}
        base=(ROOT/inventory['audit'][0]['source']).parent.parent
        events_path=base/'events.json'
        events={e['slug']:e for e in json.loads(events_path.read_text())['events']} if events_path.exists() else {}
        for row in losses:
            a=audits[row['market_date']];raw=(ROOT/a['source']).read_bytes()
            assert hashlib.sha256(raw).hexdigest()==a['sha256']
            p=json.loads(gzip.decompress(raw))
            m=next(m for m in p['metadata'] if m['yes_token']==row['token'])
            assert m['is_winner']=='false' and float(m['final_yes_price'])<=.01 and m['bucket_title']==row['bucket']
            assert row['history_complete']=='True' and float(row['history_min_price_cents'])>=45-1e-9
            assert float(row['stake_proxy_pnl_usd'])==-1
            slug=None
            for market in events.get(p['event']['slug'],{}).get('markets',[]):
                tokens=market.get('clobTokenIds',[])
                if isinstance(tokens,str):tokens=json.loads(tokens)
                if row['token'] in tokens:slug=market['slug'];break
            basis='archived_market_slug'
            if slug is None:
                match=re.fullmatch(r'(-?\d+(?:\.\d+)?)°([CF])(?: or (higher|below))?',row['bucket'])
                assert match,row['bucket']
                value,unit,bound=match.groups()
                suffix=value+unit.lower()+('or'+bound if bound else '')
                slug=p['event']['slug']+'-'+suffix
                basis='constructed_from_archived_event_and_bucket'
            label_bucket=row['bucket'].replace('°C or higher','°C及以上').replace('°C or below','°C及以下')
            links.append(dict(city_id=c['id'],city=c['name_cn'],market_date=row['market_date'],bucket=row['bucket'],
                threshold_cents=q,in_common_cohort=row['in_common_cohort']=='True',
                entry_local=row['entry_local'],entry_price=row['entry_price'],token=row['token'],
                market_slug=slug,slug_basis=basis,url='https://www.betmoar.fun/market/'+slug,
                label=f"{c['name_cn']} {row['market_date'][5:]} · {label_bucket}"))
    primary=[r for r in links if r['in_common_cohort']]
    extra=[r for r in links if not r['in_common_cohort']]
    assert len(primary)==sum(c['selected_rule']['losses'] for c in s['cities'])
    assert len({(r['city_id'],r['market_date']) for r in links})==len(links)
    lines=['# 原亚洲区19城、不限输单：选定配置的输单链接', '',
           f"恢复原19城、各城按累计代理美元选参、不设输单数上限。原表共同样本共{len(primary)}笔输单；选定单一配置在其他自身可观察日期另有{len(extra)}笔，单独附后。青岛、成都、新加坡、武汉没有已观察到的选定配置输单。", '',
           '日期均为2026年市场目标日；链接对应买入的温度档。原归档中有market slug时直接复用，其余按事件slug及温度档格式构造，来源记录在CSV。', '']
    lines += [f"- [{r['label']}]({r['url']})" for r in primary]
    lines += ['', '共同样本外，选定配置仍可观察到的另外3笔输单（不计入原表）：', '']
    lines += [f"- [{r['label']}]({r['url']})" for r in extra]
    (OUT/'SELECTED_LOSS_MARKET_LINKS.md').write_text('\n'.join(lines)+'\n')
    write_csv(OUT/'selected_loss_market_links.csv',links)
    config=dict(scope='original_asia_19',city_ids=[c['city']['id'] for c in s['cities']],loss_cap_per_city=None,
        selection_basis='full-sample cumulative fixed-$1 historical display-price proxy USD',
        parameters=s['parameters'],cities=[dict(city_id=c['city']['id'],city=c['city']['name_cn'],
            threshold_cents=c['selected_rule']['threshold_cents']) for c in s['cities']],
        primary_losses=len(primary),additional_observable_losses=len(extra),
        source_summary_sha256=hashlib.sha256((OUT/'summary.json').read_bytes()).hexdigest(),
        note='Research selection only; no production or frontend configuration changed.')
    (OUT/'current_selection.json').write_text(json.dumps(config,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(dict(cities=19,loss_cap=None,common_losses=len(primary),additional_losses=len(extra),total_links=len(links)),ensure_ascii=False))


if __name__=='__main__':main()
