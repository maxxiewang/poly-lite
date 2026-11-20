import unittest

from audit_selected7_after96_drawdowns import first_fresh_touches, trace


def points(*samples):
    return [dict(t=stamp, p=price) for stamp, price in samples]


class After96DrawdownTests(unittest.TestCase):
    def test_first_touch_waits_for_full_fresh_panel(self):
        histories = {'early': points((0, .96), (350, .96)),
                     'other': points((301, .04), (400, .96))}
        touches, has_panel = first_fresh_touches(histories, 0, 400)
        self.assertTrue(has_panel)
        self.assertEqual(touches, {'early': (350, .96)})

    def test_panel_can_recover_without_new_price_on_high_bucket(self):
        histories = {'early': points((0, .96)), 'other': points((300, .04))}
        touches, has_panel = first_fresh_touches(histories, 0, 301)
        self.assertTrue(has_panel)
        self.assertEqual(touches, {'early': (300, .96)})

    def test_multiple_lows_are_one_episode_until_recovered(self):
        summary, episodes = trace(points((60, .95), (120, .90), (180, .96),
                                         (240, .95), (300, .91)), 0, .97, 330)
        self.assertEqual(summary['below96_episodes'], 2)
        self.assertAlmostEqual(summary['drop_from_touch_cents'], 7)
        self.assertEqual(summary['episodes_recovered'], 1)
        self.assertEqual([(r['minimum'], r['recover_ts']) for r in episodes], [(.90, 180), (.91, None)])

    def test_gaps_mark_uncertainty_without_inventing_new_episodes(self):
        summary, episodes = trace(points((400, .93), (800, .91), (900, .96), (960, .95)),
                                  0, .96, 980)
        self.assertEqual(summary['below96_episodes'], 2)
        self.assertEqual(summary['below96_with_fresh_transition'], 1)
        self.assertTrue(episodes[0]['starts_after_gap'])
        self.assertEqual(episodes[0]['minimum'], .91)

    def test_exclude_settlement_boundary_and_do_not_impute_zero(self):
        summary, episodes = trace(points((10, .96), (30, 1), (100, 0)), 10, .96, 100)
        self.assertEqual(summary['min_after'], 1)
        self.assertFalse(episodes)
        summary, _ = trace(points((100, 0)), 10, .96, 100)
        self.assertIsNone(summary['min_after'])


if __name__ == '__main__':
    unittest.main()
