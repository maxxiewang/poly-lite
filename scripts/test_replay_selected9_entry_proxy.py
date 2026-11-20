import unittest

from replay_selected9_entry_proxy import first_entries, first_entry, window_passes


def stream(price, stop=7500, overrides=None):
    values = dict.fromkeys(range(0, stop, 60), price)
    values.update(overrides or {})
    return [dict(t=stamp, p=value) for stamp, value in sorted(values.items())]


class EntryProxyTests(unittest.TestCase):
    def test_raw_subminute_dip_and_exclusive_current_price(self):
        times = sorted([*range(0, 3601, 60), 3599])
        prices = [.64 if stamp in (3599, 3600) else .70 for stamp in times]
        self.assertFalse(window_passes(times, prices, 3600))
        times.remove(3599)
        prices.pop(-2)
        self.assertTrue(window_passes(times, prices, 3600))

    def test_window_can_recover_on_timer_without_recross(self):
        histories = {'candidate': stream(.94, overrides={30: .64}), 'other': stream(.06)}
        result = first_entry(histories, 3600, 7500, .93)
        self.assertEqual((result['token'], result['entry_ts']), ('candidate', 3660))

    def test_does_not_choose_between_two_candidates_or_at_cap(self):
        histories = {'first': stream(.94, overrides={3660: .98}),
                     'second': stream(.94)}
        result = first_entry(histories, 3600, 7500, .93)
        self.assertEqual((result['token'], result['entry_ts']), ('second', 3660))

    def test_panel_gap_is_unknown_and_close_is_exclusive(self):
        result = first_entry({'candidate': stream(.94), 'other': []}, 3600, 7500, .93)
        self.assertEqual(result['status'], 'unknown_no_entry')
        result = first_entry({'candidate': stream(.70, overrides={3660: .94}),
                              'other': stream(.06)}, 3600, 3660, .93)
        self.assertEqual(result['status'], 'no_entry')

    def test_thresholds_choose_independent_first_signals(self):
        histories = {'first': stream(.70, overrides={3600: .93, 3660: .97}),
                     'second': stream(.06)}
        thresholds = (.90, .93, .94, .95, .96)
        results = first_entries(histories, 3600, 7500, thresholds)
        self.assertEqual(results, {threshold: first_entry(histories, 3600, 7500, threshold)
                                   for threshold in thresholds})
        self.assertEqual([results[threshold]['entry_ts'] for threshold in thresholds],
                         [3600, 3600, 3660, 3660, 3660])


if __name__ == '__main__':
    unittest.main()
