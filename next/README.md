# Poly Lite Next App

This is the active Next.js app for the crypto-focused Polymarket workflow.

## Active Areas

- `app/crypto-strategies` and `app/m/crypto-strategies`: crypto threshold strategy dashboard (desktop and mobile).
- `app/api/crypto-strategies/*`: crypto strategy dashboard API routes.
- `app/api/polymarket/*`: current positions API.
- `app/sql` and `app/logs`: SQL console and log viewer.
- `services/crypto-hourly`: BTC/ETH 1h threshold engine and service.
- `services/crypto-15m`: ETH/BTC 15m threshold engine and service.
- `services/polymarket`: shared Polymarket clients (positions, FAK orders, secure client).

## Commands

```bash
npm run dev
npm run typecheck
npm run build
npm test
npm run crypto-hourly:live
npm run crypto-15m-eth:live
npm run crypto-15m-btc:live
```

## Execution Model

- User-authorized replacement (2026-09-13): BTC still observes the first ordered 13m+/67¢ crossing and ETH the first ordered 14m+/68¢ crossing, but buys the **opposite** outcome once and holds it to settlement. New keys are `crypto_15m_btc_13m_67c_opposite_hold_v1` and `crypto_15m_eth_14m_68c_opposite_hold_v1`; signed BUY ceilings are fixed at **38¢ / 37¢**, the authorized 5¢ tolerance over nominal complementary prices 33¢ / 32¢. Actual opposite asks are not assumed to equal one minus the signal ask. The original same-direction hold strategies are retired from launchers and the active control catalog, with their historical audit identities retained. Replacement strategies seed **paused** and require explicit enablement after deployment checks. Existing per-asset hold budget/max-spend environment settings are preserved; zero-match retry is initially disabled for the new keys, not inherited from the old strategy's 50¢+ risk range. No automatic SELL is added. The following same-direction descriptions are historical reference, not active launch configuration.

- Hourly keeps six additive entry legs: BTC 50m+53m+55m at 80¢ (55m is the late fallback), and ETH 47m+53m at 80¢ plus a 56m/70¢ late fallback. Each leg independently arms at its snapshot and takes its first subsequent threshold crossing.
- BTC `13:00--15:00 / 67¢` and ETH `14:00--15:00 / 68¢` single-entry-hold runtimes are registered as `crypto_15m_btc_13m_67c_single_entry_hold_v2` and `crypto_15m_eth_14m_68c_single_entry_hold_v3`. Both start **paused** in their existing asset Worker, each with an independent engine, control key, claim namespace and User-WS-confirmed position controller. From the configured start minute, each direction can arm below its threshold, but the first ordered later touch/crossing claims the entire market. That one BUY is held to settlement; any later opposite direction is not submitted and cannot trigger a strategy SELL. The retired BTC `crypto_15m_btc_12m_70c_bidirectional_v1`, ETH `crypto_15m_eth_13m_75c_bidirectional_v2`, and ETH `crypto_15m_eth_12m_65c_bidirectional_v1` keys remain visible only in historical audit data; their runtimes are not started.
- Both Hourly and the two 15m candidates use V2 price-capped BUY FAKs, a single bounded retry after an explicit zero-match rejection, and User-WS-confirmed strategy positions. The retired BTC/ETH additive 15m runtimes are no longer launched. The BTC `13m/67¢` single-entry-hold candidate has a fixed 72¢ ceiling and the ETH `14m/68¢` candidate a fixed 73¢ ceiling: each is exactly the authorised 5¢ tolerance above its signal, preserved separately in audit. Their zero-match retry range is bounded by the same 72¢/73¢ ceilings and cannot widen it. A durable `(strategy_key, condition_id)` claim prevents a restart or duplicate Worker instance from creating a second hold entry. Hourly remains unchanged. Their User WS prefers configured L2 credentials and otherwise derives them from the configured wallet during start-up; derived credentials stay only in memory.
- Legacy additive and retired bidirectional strategies retain their documented reversal semantics. The two single-entry-hold candidates never issue an automatic strategy SELL and hold their User-WS-confirmed fill to settlement. Position recovery after a process restart is not implemented.
- Hold safety hardening: the first emitted entry is immutable while its BUY is pending. Only `CONFIRMED` User WS taker trades credit hold positions, logged as `buy_fill_confirmed`; historical `buy_fill` rows are not upgraded to final fills. Submitted hold sessions remain subscribed across market windows for late confirmations. User WS gaps stay marked as requiring reconciliation; reconnect/PONG proves transport liveness, not replay completeness or a separate authentication acknowledgement. Restart recovery and automatic retrieval of missed trades remain unimplemented.
- Hold BUYs require successful execution warm-up and a live User WS heartbeat. A failed preparation is retried outside the signal path. The parent rechecks the in-memory gate after manual-control I/O and when draining its queue; the daemon requires a warmed market and checks the market deadline before signing and again before its single POST. No automatic SDK version-update resubmission is used for guarded hold orders. Thresholds, budgets, retry ranges and other strategies retain their configured behavior.
- Hold quotes reject stale/future or out-of-order timestamps and delayed REST snapshots cannot overwrite later WS quotes. Coalesced price-change sides are applied before choosing a crossing. A Worker that starts after its hold signal start skips that current market, since missed first crossings cannot be reconstructed safely. Failed suppression seals block further hold entries and retry in the background; final-fill audit failures are retained in memory and retried. Neither mechanism constitutes crash-safe fill recovery.
- Hold statistics use final recorded fills only; absent/incomplete evidence yields unknown shares/PnL rather than requested-budget estimates. Partial fills use only their recorded quantity and price. Statistics explicitly remain unreconciled and exclude fees; pre-hardening audit history requires separate reconciliation.
- Live strategy enablement is stored in `strategy_runtime_controls` and refreshed into a per-worker in-memory gate once per second. Signal and order hot paths only read that memory snapshot. Pausing suppresses new BUY entries (and any reversal caused by that entry) while market/User WS, fill tracking, reconciliation, and existing position handling remain alive; signals crossed while paused are audited and are never replayed after resume. Existing production strategies are seeded running, while every future strategy must be added to the strategy catalog with an explicit initial state.
- Dashboard control writes are disabled unless the Next.js process has `CRYPTO_STRATEGY_CONTROL_API_ENABLED=true`. The API accepts same-origin browser requests only and requires an operator plus a non-empty reason; each single or grouped change is appended to `strategy_control_events`. Enabling is also checked server-side: every requested strategy must have a fresh Worker-confirmed paused state and the Dashboard's observed control version must still match at write time. A stale page never blocks the safer paused write.
- Each live Worker writes a five-second per-strategy heartbeat containing its process instance, lifecycle, in-memory state and observed control version. The Dashboard reports a state as confirmed only when a fresh, unique, running Worker matches both the desired state and version; startup, mismatch, duplicate instances, degraded control sync, fatal failure and stale/offline states remain visibly unconfirmed. Enabling from the Dashboard is blocked unless that Worker has first confirmed the paused state; pausing remains available as the fail-safe operation.
- On live startup, credentials and trading eligibility are checked first, then the Worker must persist its `running` acknowledgement before the service is allowed to execute its first pulse. A failed acknowledgement therefore fails closed before any first-pulse entry can be submitted.

## Notes For Future Agents

The legacy sports event, smart-money, profile, and old Polymarket analytics modules have been removed. The weather-focused modules (weather analysis/agent, METAR/TAF traders, AMSC, copy-trade, model-agreement, report-window capture) have since been removed as well; current Polymarket usage is crypto-specific and lives under the crypto strategy services and dashboard.
