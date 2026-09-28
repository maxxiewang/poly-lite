# Sports Middle scanner

This is an independent, read-only Polymarket sports strategy. It does not use
weather markets, weather backtests, or the existing single-order trading queue.

Run one snapshot from `next/`:

```bash
npm run sports-middle:scan
npm run sports-middle:scan -- --event fif-jpn-ven-2026-09-28-more-markets
```

The initial allowlist covers full-game `totals` and two-outcome `spreads` only.
It pairs Over at the lower line with Under at the upper line, or the named team
at a shallower negative spread with the other team at the next deeper spread.
The two legs must have different market IDs and token IDs, matching event and
market-family slug prefixes, and adjacent half-point lines. Period, team-total,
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

Results are market snapshots, not executable reservations or EV estimates.
`scripts/sports-middle-live.ts` is a separate live entry point, gated by
`SPORTS_MIDDLE_LIVE=true` and an explicit
`SPORTS_MIDDLE_MAX_UNWIND_LOSS_PER_SHARE` from 0 to 0.04. It signs two BUY
limit orders of exactly five shares and posts them as FAK in one batch, then
checks each order's terminal fill. The batch is not atomic. If shares are
unmatched, it tries a SELL FAK of just the excess shares within the configured
loss limit; failure or uncertain submission stops the process and leaves an
audit record in `sports-middle/state/`. One run can submit at most one pair;
`--watch` keeps scanning every 20 seconds until one submission or an error.
This process must not be run in parallel with itself.

Before signing, the executor checks each selected token and outcome against
the CLOB market's condition ID and token labels. It also requires the order's
`original_size` to establish the unit of `size_matched`, and recognizes
market-resolved cancellation as a terminal state that can contain a partial
fill. Ambiguous batch responses or transport failures are recorded as
`unknown`; the executor queries recent trades for evidence and stops. Those
trades are only possible matches and do not authorize an automatic retry.

The live entry point uses the existing wallet environment at runtime but has
its own strategy and order code. For an explicit one-pair watch from `next/`:

```bash
SPORTS_MIDDLE_LIVE=true SPORTS_MIDDLE_MAX_UNWIND_LOSS_PER_SHARE=0.04 \
  node --env-file=.env.production --import tsx scripts/sports-middle-live.ts --watch
```

It stops after the first attempted pair; restart it only after reviewing the
trade ledger. An executing order cannot reserve the other leg's book depth.

The production PM2 entry is `sports-middle-live`, separate from `next-app`.
`deploy.sh` starts both. The worker writes a heartbeat and scan summary to
`sports-middle/state/status.json`; the read-only `/sports-middle` dashboard
and `/api/sports-middle/status` display it. Before the first order submission,
the worker creates `sports-middle/state/paused.json`. PM2 restarts keep the
worker paused until an operator reviews the ledger and deliberately removes
that file. The state directory is Git-ignored and must persist across deploys.

The live trigger is the user-specified price rule only: both legs must be
40–64¢, five-share depth must be available, and the combined cost at both
FAK price caps including estimated sports taker fees must be at most 104¢.
No live order has been submitted yet.
