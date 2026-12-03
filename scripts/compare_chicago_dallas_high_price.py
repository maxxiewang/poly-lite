"""Compare local Chicago and Dallas archives with the frozen nine-city audit."""
import csv

from audit_selected9_high_price_stability import OUT, audit_city, grouped, write_csv


def main():
    destination = OUT / 'chicago_dallas_comparison'
    destination.mkdir(exist_ok=True)
    fields = ('threshold_cents', 'hold_minutes', 'price_band')
    with (OUT / 'overall.csv').open() as handle:
        comparison = [dict(city='原9城合计', **row) for row in csv.DictReader(handle)]
    audits, coverage, losses = [], [], []
    for city_id, name, slug in [(30, '芝加哥', 'chicago'), (32, '达拉斯', 'dallas')]:
        city = dict(city_id=city_id, city=name, timezone='America/Chicago')
        days, signals, covered = audit_city((city, slug, True))
        summary = grouped(signals, ('city', *fields))
        assert len(summary) == 40
        assert sum(row['touches'] for row in summary) == len(signals)
        comparison.extend(summary)
        audits.extend(days)
        coverage.extend(covered)
        losses.extend(row for row in signals if row['loss'])
    for name, rows in [('comparison', comparison), ('daily_audit', audits),
                       ('coverage', coverage), ('loss_cases', losses)]:
        write_csv(destination / f'{name}.csv', rows)


if __name__ == '__main__':
    main()
