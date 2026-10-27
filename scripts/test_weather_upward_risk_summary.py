"""Window-level behavior: distinct days, missing data, price scopes, fixed gates."""
import unittest
from datetime import date, timedelta

from weather_upward_risk_replay import checkpoint_labels
from weather_upward_risk_summary import summarize_city

CITY = dict(id=49, name='Qingdao', name_cn='青岛', timezone='Asia/Shanghai')


def fixture(n=1):
    rows, audits = [], []
    for i in range(n):
        day = (date(2026, 6, 1) + timedelta(days=i)).isoformat()
        audits.append(dict(city_id=49, market_date=day, price_points=109, exclusion=None))
        for label in checkpoint_labels():
            rows.append(dict(city_id=49, market_date=day, checkpoint_local=label,
                             status='eligible', entry_price=.9, outcome='same', final_winner_is_higher=False))
    return rows, audits


def window(summary, scope='all', start='10:00'):
    return next(w for w in summary['windows'] if w['scope'] == scope and w['window_start'] == start)


class WindowRiskTests(unittest.TestCase):
    def test_repeated_checkpoints_count_one_day_and_early_danger_not_erased(self):
        rows, audits = fixture()
        rows[0].update(outcome='up', final_winner_is_higher=True)
        s = summarize_city(CITY, rows, audits)
        w = window(s)
        self.assertEqual((w['eligible_days'], w['dangerous_days'], w['dangerous_day_rate']), (1, 1, 1))
        self.assertEqual(s['checkpoint_grid'][1]['upward_rate'], 0)

    def test_unknown_checkpoint_excludes_window_not_treated_safe_or_no_entry(self):
        rows, audits = fixture(2)
        rows[0].update(status='stale_panel', outcome=None, final_winner_is_higher=None)
        rows[1].update(outcome='up', final_winner_is_higher=True)
        w = window(summarize_city(CITY, rows, audits))
        self.assertEqual((w['eligible_days'], w['dangerous_days']), (1, 0))
        self.assertEqual(w['incomplete_window_days'], 1)
        self.assertEqual(w['incomplete_with_observed_danger'], 1)
        self.assertEqual(w['incomplete_with_observed_eligible'], 1)

    def test_closed_and_above_cap_are_known_no_entry_not_missing(self):
        rows, audits = fixture()
        for r in rows:
            r.update(status='price_above_cap', entry_price=.95, outcome=None, final_winner_is_higher=None)
        rows[0]['status'] = 'closed'
        w = window(summarize_city(CITY, rows, audits))
        self.assertEqual((w['complete_window_days'], w['known_no_entry_days']), (1, 1))
        self.assertEqual(w['eligible_days'], 0)
        self.assertIsNone(w['dangerous_day_rate'])
        self.assertEqual(w['min_checkpoint_coverage'], 0)

    def test_price_floor_is_separate_scope_and_partition_has_exact_boundaries(self):
        rows, audits = fixture(5)
        for i, p in enumerate((.69, .70, .80, .85, .90)):
            for r in rows[i * 109:(i + 1) * 109]:
                r['entry_price'] = p
        s = summarize_city(CITY, rows, audits)
        self.assertEqual(window(s)['eligible_days'], 5)
        self.assertEqual(window(s, 'high_85_to_cap')['eligible_days'], 2)
        for band in s['checkpoint_grid'][0]['price_bands']:
            self.assertEqual(band['eligible_entries'], 2 if band['scope'] == 'high_85_to_cap' else 1)

    def test_below_floor_is_known_fresh_no_entry_and_bounds_are_inclusive(self):
        rows, audits = fixture(3)
        for i, price in enumerate((.7499, .75, .90)):
            for r in rows[i * 109:(i + 1) * 109]:
                r['entry_price'] = price
                if i == 0:
                    r.update(status='price_below_floor', outcome=None, final_winner_is_higher=None)
        s = summarize_city(CITY, rows, audits, price_floor=.75, price_cap=.90)
        w = window(s)
        self.assertEqual((w['eligible_days'], w['known_no_entry_days'], w['incomplete_window_days']), (2, 1, 0))
        self.assertEqual(w['min_checkpoint_coverage'], 1)
        self.assertEqual(s['checkpoint_grid'][0]['eligible_entries'], 2)
        self.assertEqual(s['checkpoint_grid'][0]['status_counts']['price_below_floor'], 1)
        rows[0].update(status='eligible', outcome='same', final_winner_is_higher=False)
        with self.assertRaises(ValueError):
            summarize_city(CITY, rows, audits, price_floor=.75, price_cap=.90)

    def test_fixed_gates_and_monthly_partition(self):
        rows, audits = fixture(60)
        rows[0].update(outcome='up', final_winner_is_higher=True)
        s = summarize_city(CITY, rows, audits)
        self.assertEqual(window(s)['tier'], 'priority')
        months = [m for m in s['monthly_windows'] if m['scope'] == 'all' and m['window_start'] == '10:00']
        self.assertEqual(sum(m['eligible_days'] for m in months), 60)
        self.assertEqual(sum(m['dangerous_days'] for m in months), 1)
        rows[1].update(status='missing_panel', outcome=None, final_winner_is_higher=None)
        self.assertEqual(window(summarize_city(CITY, rows, audits))['tier'], 'evidence_insufficient')

    def test_secondary_and_rejected_risks_do_not_select_best_checkpoint(self):
        rows, audits = fixture(60)
        for i in range(4):
            rows[i * 109].update(outcome='up', final_winner_is_higher=True)
        self.assertEqual(window(summarize_city(CITY, rows, audits))['tier'], 'secondary')
        for i in range(7):
            rows[i * 109].update(outcome='up', final_winner_is_higher=True)
        self.assertEqual(window(summarize_city(CITY, rows, audits))['tier'], 'not_selected')

    def test_duplicate_missing_and_inconsistent_rows_rejected(self):
        rows, audits = fixture()
        for broken in (rows + rows[:1], rows[:-1], [dict(rows[0], city_id=50)] + rows[1:]):
            with self.assertRaises(ValueError):
                summarize_city(CITY, broken, audits)

    def test_window_end_included_and_late_extension_labelled(self):
        rows, audits = fixture()
        rows[24].update(outcome='up', final_winner_is_higher=True)  # 12:00 endpoint
        s = summarize_city(CITY, rows, audits)
        self.assertEqual(window(s)['dangerous_days'], 1)
        self.assertEqual(window(s, start='15:00')['layer'], 'standard')
        self.assertEqual(window(s, start='16:00')['layer'], 'late_extension')


if __name__ == '__main__':
    unittest.main()
