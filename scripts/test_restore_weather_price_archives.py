"""Offline archive-restoration tests; no database or real network requests."""
import gzip
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit,parse_qs

from restore_weather_price_archives import fetch_histories,metadata_error,verify_payload,restore_one,refresh_missing
from download_polymarket_temperature_city_history import parse_time


def metadata():
    return [dict(city='Seoul',market_date='2026-09-01',event_slug='highest-temperature-in-seoul-on-september-1-2026',
                 event_start_utc='2026-08-31T00:00:00+00:00',event_closed_utc='2026-09-01T12:00:00+00:00',
                 yes_token=t,bucket_title=f'{i}°C',bucket_threshold=str(i),final_yes_price=str(i),is_winner=str(bool(i)).lower())
            for i,t in enumerate(['a','b'])]


def payload(history):
    return dict(version=1,fidelity_minutes=1,metadata=metadata(),histories=history,exclusion=None)


class Client:
    def __init__(self,results):self.results=iter(results);self.calls=[]
    def json(self,url,body=None):
        self.calls.append((url,body))
        result=next(self.results)
        if isinstance(result,Exception):raise result
        return result


class RestoreTests(unittest.TestCase):
    def test_settlement_requires_unique_winner_and_finite_values(self):
        meta=metadata();self.assertIsNone(metadata_error(meta))
        meta[0]['is_winner']='true';self.assertEqual(metadata_error(meta),'no_unique_final_winner')
        meta=metadata();meta[0]['final_yes_price']='nan'
        self.assertEqual(metadata_error(meta),'invalid_settlement_values')

    def test_actual_close_required_no_end_date_fallback(self):
        meta=metadata();meta[0]['event_closed_utc']='';meta[0]['event_end_utc']='2026-09-01T12:00:00Z'
        self.assertEqual(metadata_error(meta),'invalid_actual_closed_time')

    def test_raw_response_preserved_and_empty_batch_checked_independently(self):
        raw=dict(history=dict(a=[dict(t=1,p=.8)],b=[]),extra='retained')
        client=Client([raw,dict(history=[dict(t=2,p=.9)])])
        history,replies=fetch_histories(client,metadata())
        self.assertEqual(replies[0]['response'],raw)
        self.assertEqual(history['b'],[dict(t=2,p=.9)])
        self.assertEqual(len(client.calls),2)
        self.assertIn('prices-history?',client.calls[1][0])

    def test_empty_is_a_data_gap_and_never_a_missing_token_success(self):
        result=verify_payload(payload(dict(a=[],b=[])))
        self.assertEqual(result['status'],'verified_with_data_gaps')
        self.assertEqual(result['price_points'],0)
        self.assertEqual(result['empty_tokens'],['a','b'])
        self.assertEqual(result['fresh_panel_coverage_seconds'],0)
        with self.assertRaises(ValueError):verify_payload(payload(dict(a=[])))

    def test_invalid_points_not_interpolated_into_panel_coverage(self):
        start=parse_time(metadata()[0]['event_start_utc'])
        result=verify_payload(payload(dict(a=[dict(t=start,p=float('nan'))],b=[dict(t=start,p=.9)])))
        self.assertEqual(result['invalid_points'],1)
        self.assertEqual(result['fresh_panel_coverage_seconds'],0)
        self.assertEqual(result['price_points'],2)  # raw points retained, including invalid

    def test_shared_fresh_panel_coverage_expires_at_300_seconds(self):
        start=parse_time(metadata()[0]['event_start_utc'])
        result=verify_payload(payload({t:[dict(t=start,p=.9)] for t in ['a','b']}))
        self.assertEqual(result['fresh_panel_coverage_seconds'],301)
        self.assertEqual(result['status'],'verified_with_data_gaps')

    def test_corrupt_cache_replaced_and_valid_cache_uses_no_network(self):
        meta=metadata();start=parse_time(meta[0]['event_start_utc'])
        raw=dict(history={t:[dict(t=start,p=.8)] for t in ['a','b']})
        client=Client([raw])
        with tempfile.TemporaryDirectory() as tmp:
            out=Path(tmp);p=out/'days/2026-09-01.json.gz';p.parent.mkdir();p.write_bytes(b'corrupt')
            job=(dict(id=2,name='Seoul'), '2026-09-01',meta,out,dict(markets_sha256='source'))
            first=restore_one(client,job);second=restore_one(client,job)
            self.assertEqual(len(client.calls),1)
            self.assertFalse(first['reused']);self.assertTrue(second['reused'])
            self.assertEqual(first['sha256'],second['sha256'])
            self.assertEqual(json.loads(gzip.decompress(p.read_bytes()))['raw_price_api_responses'][0]['response'],raw)

    def test_transport_error_never_produces_an_empty_archive(self):
        with tempfile.TemporaryDirectory() as tmp:
            job=(dict(id=2,name='Seoul'),'2026-09-01',metadata(),Path(tmp),{})
            with self.assertRaises(RuntimeError):restore_one(Client([RuntimeError('offline')]),job)
            self.assertFalse((Path(tmp)/'days/2026-09-01.json.gz').exists())

    def test_invalid_api_shape_is_not_empty_history(self):
        with self.assertRaises(ValueError):fetch_histories(Client([dict(error='bad')]),metadata())

    def test_long_windows_and_empty_fallback_stay_within_five_days(self):
        meta=metadata()
        for m in meta:m['event_closed_utc']='2026-09-12T00:00:00+00:00'
        client=Client([dict(history=dict(a=[],b=[])) for _ in range(3)]+[dict(history=[]) for _ in range(6)])
        history,_=fetch_histories(client,meta)
        self.assertEqual(len(client.calls),9)
        self.assertEqual(history,dict(a=[],b=[]))
        for url,body in client.calls:
            if body:self.assertLessEqual(body['end_ts']-body['start_ts'],5*86400)
            else:
                params=parse_qs(urlsplit(url).query)
                self.assertLessEqual(int(params['endTs'][0])-int(params['startTs'][0]),5*86400)

    def test_archived_slug_recovers_metadata(self):
        event=dict(slug='arch-highest-temperature-in-seoul-on-september-1-2026')
        client=Client([[],[],[event]])
        with patch('restore_weather_price_archives.prepare',return_value=(metadata(),None)):
            meta,actual,replies,reason=refresh_missing(client,dict(name='Seoul'),'2026-09-01')
        self.assertEqual(meta,metadata());self.assertEqual(actual,event)
        self.assertEqual(len(replies),3);self.assertIsNone(reason)

    def test_invalid_archived_event_reason_is_preserved(self):
        event=dict(slug='arch-highest-temperature-in-seoul-on-september-1-2026')
        client=Client([[],[],[event],[]])
        with patch('restore_weather_price_archives.prepare',return_value=([],'invalid_actual_closed_time')):
            meta,_,replies,reason=refresh_missing(client,dict(name='Seoul'),'2026-09-01')
        self.assertFalse(meta);self.assertEqual(reason,'invalid_actual_closed_time')
        self.assertEqual(replies[2]['validation_exclusion'],'invalid_actual_closed_time')


if __name__=='__main__':unittest.main()
