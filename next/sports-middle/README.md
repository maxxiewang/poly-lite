# Sports Middle scanner

This is an independent, read-only Polymarket sports strategy. It does not use
weather markets, weather backtests, or the existing single-order trading queue.

Run one snapshot from `next/`:

```bash
npm run sports-middle:scan
npm run sports-middle:scan -- --event fif-jpn-ven-2026-09-28-more-markets
```

The initial allowlist covers full-game `totals` and two-outcome `spreads` only.
It pairs Over at any lower line with Under at any higher line in the same
market family, or the named team at a shallower negative spread with the other
team at any deeper spread in the same team family.
The two legs must have different market IDs and token IDs, matching event and
market-family slug prefixes, and half-point lines with at least one overlapping
integer score or margin. Period, team-total,
and player-prop market types are excluded. Automatic discovery excludes events
tagged Esports.
Each leg is priced for five equal shares against public CLOB asks. The scanner
requires both pre-fee average prices in 40–64¢, ranks 45–59¢ on both legs
first, and requires a fee-inclusive combined cost of at most 104¢ per share.
It also checks that the two maximum FAK prices together stay within 104¢
after estimated fees, so a worse fill within the price caps cannot break the
cost rule.

`execution.ts` provides a pure preflight and fill reconciler for a future
executor. Preflight requires a refreshed event with identical market IDs,
tokens, outcomes, and lines, plus a quote observed within two seconds. Each
FAK would buy the same number of shares with its own maximum price. A pair is
complete only after exchange-confirmed fills show the full share count on
both legs; one filled leg is an unmatched position requiring an explicit
handling policy. The selected policy is to prepare an immediate limit sale of
only the unmatched shares. `prepareUnwind` checks fresh bid depth and requires
an explicit maximum realized loss per share; it returns no sale plan when
liquidity or the loss limit fails. An executor must then freeze new entries,
record the open exposure, and alert the operator.

Results are market snapshots, not executable reservations or profit estimates.
The existing `sports-middle-live` PM2 entry now only scans public markets every
20 seconds and updates `sports-middle/state/status.json` for the read-only
`/sports-middle` dashboard. It does not load wallet credentials, sign orders,
or submit orders. Historical audit files, if present, remain visible.

Each successful scan also appends one row to `sports_middle_scans` in the shared
SQLite database. Candidate quotes shown in Current Candidates (up to 20 per
scan) are stored as consecutive periods in `sports_middle_candidate_periods`:
the same pair and exact quote extends `last_seen` and `seen_count`, while a
quote change or a scan without that pair starts a new period. Empty scans are
recorded in `sports_middle_scans`. Existing per-scan sightings are migrated to
periods on first access and retained as raw audit data. The archive write
commits before `status.json` is updated, and the dashboard pages through quote
periods. Older overwritten `status.json` snapshots cannot be recovered.

The worker also checks archived candidates against public Gamma market results
every five minutes, up to 60 distinct pairs per batch without blocking the
watch loop on network requests. It requires both market IDs, the
selected outcomes and lines, closed markets, and resolved status before saving
each leg's payout in `sports_middle_candidate_settlements`. Pending and
unverifiable results are retried after 15 minutes. Pairs are ordered by last
check (first sighting if unchecked), with past dates winning ties.
For past-date NBA, CFB, NFL, CBB and NCAAB (America/New_York) full-game half-point spreads
and totals, Gamma's final score can populate an estimated payout. Estimates
remain eligible for retry and are excluded from confirmed profit totals
and the profitable-only filter.
The dashboard subtracts simulated ask spend and taker fees from payout.
Each consumed level is treated as one fill with fees rounded to five decimals.
Gamma market fee settings override the sports default (rate 0.05, exponent 1).
Disabled fees are zero. New snapshots include levels and applied fee parameters.
Older rows use each leg's VWAP and the historical default at read time. The
original cap-based fields remain available for audit. Both the profit filter
and page totals use the same estimated costs. Actual fills may differ. Run `npm run sports-middle:settle` from `next/` to process
one batch of up to 100 distinct historical pairs without running the scanner.
