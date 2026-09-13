"""Read-only analysis of cached public Gamma responses. No production imports."""
import collections, csv, datetime as dt, hashlib, json, pathlib, re

ROOT = pathlib.Path(__file__).resolve().parent
events = {}
tag_ids = collections.defaultdict(set)
for folder in sorted(ROOT.glob('keyset_*')):
    if not folder.is_dir(): continue
    for path in sorted(folder.glob('*.json')):
        for event in json.loads(path.read_text(encoding='utf-8-sig'))['events']:
            events[str(event['id'])] = event
            tag_ids[folder.name].add(str(event['id']))

def write_csv(name, rows, fields=None):
    if not fields: fields = list(rows[0]) if rows else ['empty']
    with (ROOT/name).open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=fields);w.writeheader();w.writerows(rows)

def codes(text):
    # Only extract explicit station identifiers; never infer an ICAO from city name.
    found = re.findall(r'(?:/|site=|station=)([A-Za-z]{4})(?=[/?&#.\s]|$)',text)
    found += re.findall(r'\bICAO\s*[:=]?\s*([A-Z]{4})\b',text)
    return sorted({x.upper() for x in found if x.lower() not in {'http','html','page','date','daily','time'}})

def urls(text): return sorted(set(re.findall(r'https?://[^\s<>"\)]+',text)))
def station_names(text):
    return sorted(set(x.strip() for x in re.findall(r'(?:recorded (?:by NOAA )?at |recorded by NOAA at |Forecast for (?:the )?)(.+?)(?: in degrees| once information| on \w+ \d|\.\s)',text,re.I)))

market_rows=[]; event_rows=[]; excluded=[]; series={}; rules={}
for eid,e in sorted(events.items(),key=lambda x:int(x[0])):
    title=e.get('title',''); slug=e.get('slug','')
    match=re.match(r'(Highest|Lowest) temperature in (.+?) on ',title,re.I)
    if not match:
        excluded.append({'event_id':eid,'title':title,'slug':slug,'created_at':e.get('createdAt',''),'url':'https://polymarket.com/event/'+slug})
        continue
    kind=match[1].lower();city=match[2].strip()
    city={'New York City':'NYC','Washington DC':'DC','Washington, DC':'DC','Seoul (Incheon)':'Seoul'}.get(city,city)
    event_codes=set();event_names=set();sources=set();variants=set();metadata_conflicts=0;event_refs=set()
    for s in e.get('series') or []:
        series[str(s['id'])]=s
    for m in e.get('markets') or []:
        text=m.get('description') or ''
        source=m.get('resolutionSource') or ''
        cs=codes(text);source_cs=codes(source); names=station_names(text)
        conflict=bool(cs and source_cs and set(cs)!=set(source_cs));metadata_conflicts+=int(conflict)
        provider='NOAA+WU fallback' if 'NOAA' in text and ('Wunderground' in text or 'Weather Underground' in text) else ('NOAA' if 'NOAA' in text else ('WU' if ('wunderground' in text.lower() or 'Weather Underground' in text) else ('HKO' if 'Hong Kong Observatory' in text else ('CWA' if 'Central Weather Administration' in text else 'OTHER'))))
        refs='|'.join(cs) or ('CWA:46692' if 'ID=46692' in text else ('HKO:Daily Extract' if provider=='HKO' else 'UNIDENTIFIED'))
        digest=hashlib.sha256(text.encode()).hexdigest()
        rules[digest]=text
        event_codes.update(cs);event_names.update(names);sources.add(provider);variants.add(refs);event_refs.add(refs)
        market_rows.append({'city':city,'kind':kind,'event_id':eid,'market_id':m['id'],'event_slug':slug,'bracket':m.get('groupItemTitle',''),'created_at':m.get('createdAt',''),'start_date':m.get('startDate',''),'end_date':m.get('endDate',''),'icao_explicit':'|'.join(cs),'station_reference':refs,'metadata_icao':'|'.join(source_cs),'metadata_conflict':conflict,'station_name':' | '.join(names),'provider':provider,'resolution_source':source,'rule_sha256':digest,'rule_text':text,'url':'https://polymarket.com/event/'+slug})
    # Target date: prefer explicit ISO suffix; otherwise event endDate is a proxy, labeled as such.
    sm=re.search(r'-(january|february|march|april|may|june|july|august|september|october|november|december)-(\d{1,2})-(20\d{2})(?:-|$)',slug)
    if sm:
        target=dt.datetime.strptime(f'{sm[1]} {sm[2]} {sm[3]}','%B %d %Y').date().isoformat();date_source='slug'
    else:
        target=(e.get('endDate') or '')[:10];date_source='endDate proxy'
        date_match=re.search(r'on ([A-Za-z]+ \d{1,2}, 20\d{2})',text)
        if date_match:
            try: target=dt.datetime.strptime(date_match[1],'%B %d, %Y').date().isoformat();date_source='rule text'
            except ValueError: pass
        short_match=re.search(r"on (\d{1,2} [A-Za-z]+ '?\d{2})[.\s]",text)
        if short_match:
            try: target=dt.datetime.strptime(short_match[1].replace("'",''),'%d %b %y').date().isoformat();date_source='rule text'
            except ValueError: pass
    event_rows.append({'city':city,'kind':kind,'event_id':eid,'slug':slug,'created_at':e.get('createdAt',''),'start_date':e.get('startDate',''),'target_date':target,'target_date_source':date_source,'closed':e.get('closed',False),'archived':e.get('archived',False),'markets':len(e.get('markets') or []),'icao_explicit':'|'.join(sorted(event_codes)),'station_reference':' ; '.join(sorted(event_refs)),'metadata_conflicts':metadata_conflicts,'station_name':' | '.join(sorted(event_names)),'provider':'|'.join(sorted(sources)),'within_event_station_variants':len(variants),'series_ids':'|'.join(str(s['id']) for s in e.get('series') or []),'url':'https://polymarket.com/event/'+slug})

groups=collections.defaultdict(list)
for r in event_rows:groups[(r['city'],r['kind'])].append(r)
summary=[];changes=[];segments=[]
for (city,kind),rows in sorted(groups.items()):
    rows.sort(key=lambda r:(r['target_date'],int(r['event_id'])))
    first_created=min(rows,key=lambda r:r['created_at'] or '9999');starts=[r for r in rows if r['start_date']];first_start=min(starts,key=lambda r:r['start_date']) if starts else first_created
    signatures=sorted(set(r['icao_explicit'] for r in rows));missing=sum(not r['icao_explicit'] for r in rows)
    summary.append({'city':city,'kind':kind,'event_count':len(rows),'market_count':sum(r['markets'] for r in rows),'first_created_utc':first_created['created_at'],'first_open_field_utc':first_start['start_date'],'first_target_date':rows[0]['target_date'],'last_target_date':rows[-1]['target_date'],'icao_sets':' ; '.join(signatures),'provider_sets':' ; '.join(sorted(set(r['provider'] for r in rows))),'missing_icao_events':missing,'within_event_inconsistent':sum(r['within_event_station_variants']>1 for r in rows),'first_created_url':first_created['url'],'first_target_url':rows[0]['url'],'latest_url':rows[-1]['url']})
    segment=None;prev=None
    for r in rows:
        sig=(r['station_reference'],r['provider'])
        if prev and sig!=(prev['station_reference'],prev['provider']):
            changes.append({'city':city,'kind':kind,'type':'station reference change' if r['station_reference']!=prev['station_reference'] else 'provider only','last_old_target':prev['target_date'],'first_new_target':r['target_date'],'old_icao':prev['icao_explicit'],'new_icao':r['icao_explicit'],'old_reference':prev['station_reference'],'new_reference':r['station_reference'],'old_provider':prev['provider'],'new_provider':r['provider'],'old_station_name':prev['station_name'],'new_station_name':r['station_name'],'old_url':prev['url'],'new_url':r['url']})
        if segment is None or sig!=(segment['icao'],segment['provider']):
            segment={'city':city,'kind':kind,'first_target':r['target_date'],'last_target':r['target_date'],'icao':r['station_reference'],'provider':r['provider'],'events':0,'first_url':r['url'],'last_url':r['url']};segments.append(segment)
        segment['events']+=1;segment['last_target']=r['target_date'];segment['last_url']=r['url'];prev=r

write_csv('city_inventory.csv',summary);write_csv('event_inventory.csv',event_rows);write_csv('market_rules.csv',market_rows);write_csv('station_changes.csv',changes);write_csv('station_segments.csv',segments);write_csv('other_weather_events.csv',excluded)
(ROOT/'series.json').write_text(json.dumps(series,ensure_ascii=False,indent=2),encoding='utf-8')
(ROOT/'rules_by_hash.json').write_text(json.dumps(rules,ensure_ascii=False,indent=2),encoding='utf-8')
coverage={'generated_at':dt.datetime.now(dt.timezone.utc).isoformat(),'unique_events':len(events),'daily_temperature_events':len(event_rows),'cities':len(set(r['city'] for r in event_rows)),'city_kind_groups':len(groups),'markets':len(market_rows),'excluded_other_weather_events':len(excluded),'station_change_rows':len(changes),'missing_icao_events':sum(not r['icao_explicit'] for r in event_rows),'inconsistent_events':sum(r['within_event_station_variants']>1 for r in event_rows),'tag_counts':{k:len(v) for k,v in tag_ids.items()},'daily_tag_not_in_weather':sorted(tag_ids.get('keyset_103040',set())-tag_ids.get('keyset_weather',set())-tag_ids.get('keyset_84',set()),key=int)}
(ROOT/'coverage.json').write_text(json.dumps(coverage,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(coverage,ensure_ascii=False));print('CITY STATION CHANGES:');print(json.dumps(changes,ensure_ascii=False,indent=2))
