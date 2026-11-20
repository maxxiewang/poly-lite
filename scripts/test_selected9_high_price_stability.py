import unittest

from audit_selected9_high_price_stability import replay, summarize


def points(*samples):
    return [dict(t=stamp, p=price) for stamp, price in samples]


class HighPriceStabilityTests(unittest.TestCase):
    def test_confirm_at_timer_and_observe_strict_overtake(self):
        rows, _ = replay({
            'first': points((0, .96), (300, .96), (450, .40)),
            'winner': points((0, .04), (240, .40), (380, .96), (470, .99)),
            'other': points((0, .01), (240, .01), (480, .01)),
        }, 'winner', 0, 520)
        result = rows['first', 96, 'below_98', 5]
        self.assertEqual(result['signal_ts'], 300)
        self.assertEqual(result['overtake_ts'], 450)
        self.assertEqual(result['gap_seconds_before_overtake'], 0)
        self.assertEqual(result['overtaking_token'], 'winner')
        self.assertEqual(rows['winner', 96, 'below_98', 0]['signal_ts'], 380)

    def test_stale_other_bucket_resets_and_censors_first_overtake(self):
        rows, gaps = replay({
            'first': points((0, .96), (300, .96), (600, .96), (900, .96), (1200, .30)),
            'winner': points((0, .04), (400, .65), (700, .65), (1000, .65), (1250, .99)),
        }, 'winner', 0, 1300)
        self.assertEqual(gaps, 99)
        confirmation = rows['first', 96, 'all_high', 0]
        self.assertEqual(confirmation['gap_seconds_before_overtake'], 99)
        self.assertEqual(rows['first', 96, 'all_high', 5]['signal_ts'], 300)
        self.assertNotIn(('first', 96, 'all_high', 15), rows)

    def test_dip_at_exact_confirmation_and_98_cap_restart(self):
        rows, _ = replay({
            'first': points((0, .96), (300, .95), (340, .96), (400, 1), (500, .96), (750, .96)),
            'winner': points((0, .04), (250, .04), (500, .04), (750, .04)),
        }, 'winner', 0, 900)
        self.assertEqual(rows['first', 96, 'all_high', 5]['signal_ts'], 640)
        self.assertEqual(rows['first', 96, 'below_98', 5]['signal_ts'], 800)

    def test_close_exclusive_and_separate_city_day_denominator(self):
        rows, _ = replay({'first': points((0, .96)), 'winner': points((0, .04), (300, 1))},
                         'winner', 0, 300)
        self.assertNotIn(('first', 96, 'all_high', 5), rows)
        self.assertFalse(any(key[0] == 'winner' for key in rows))
        day = dict(city_id=49, market_date='2026-11-10', signal_price=.96)
        metrics = summarize([dict(day, loss=True, winner_rank_delta=2),
                             dict(day, loss=True, winner_rank_delta=1),
                             dict(day, loss=False, winner_rank_delta=0)])
        self.assertEqual((metrics['touches'], metrics['losses'], metrics['losing_city_days']), (3, 2, 1))


if __name__ == '__main__':
    unittest.main()
