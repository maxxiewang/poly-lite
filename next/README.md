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

- Hourly keeps six additive entry legs: BTC 50m+53m+55m at 80¢ (55m is the late fallback), and ETH 47m+53m at 80¢ plus a 56m/70¢ late fallback. Each leg independently arms at its snapshot and takes its first subsequent threshold crossing.
- BTC `12:00--15:00 / 70¢` and ETH `13:00--15:00 / 75¢` bidirectional-reversal runtimes are registered as `crypto_15m_btc_12m_70c_bidirectional_v1` and `crypto_15m_eth_13m_75c_bidirectional_v2`. Both start **paused** in their existing asset Worker, each with an independent engine, control key, claim namespace, User-WS-confirmed position controller and reversal audit trail. They do not share a legacy strategy's switch or strategy position. From their configured start minute, each direction arms below its threshold, takes its first later touch/crossing once, and an opposite entry starts its BUY while liquidating only that runtime's confirmed old-side position. The retired ETH `crypto_15m_eth_12m_65c_bidirectional_v1` key remains visible only in historical audit data; its runtime is not started.
- Both Hourly and 15m use V2 price-capped BUY FAKs, a single bounded retry after an explicit zero-match rejection, and User-WS-confirmed strategy positions. The BTC/ETH 15m live Workers deliberately use a 90¢ signed BUY ceiling for both their legacy and bidirectional runtimes, while preserving each 60/65/70/75¢ signal threshold separately in audit; Hourly remains unchanged. Their User WS prefers configured L2 credentials and otherwise derives them from the configured wallet during start-up; derived credentials stay only in memory.
- A later opposite-direction signal starts its BUY without waiting, while a separate SELL daemon liquidates only the confirmed old-side strategy position at best bid minus 20¢. Position recovery after a process restart is not implemented.
- Live strategy enablement is stored in `strategy_runtime_controls` and refreshed into a per-worker in-memory gate once per second. Signal and order hot paths only read that memory snapshot. Pausing suppresses new BUY entries (and any reversal caused by that entry) while market/User WS, fill tracking, reconciliation, and existing position handling remain alive; signals crossed while paused are audited and are never replayed after resume. Existing production strategies are seeded running, while every future strategy must be added to the strategy catalog with an explicit initial state.
- Dashboard control writes are disabled unless the Next.js process has `CRYPTO_STRATEGY_CONTROL_API_ENABLED=true`. The API accepts same-origin browser requests only and requires an operator plus a non-empty reason; each single or grouped change is appended to `strategy_control_events`. Enabling is also checked server-side: every requested strategy must have a fresh Worker-confirmed paused state and the Dashboard's observed control version must still match at write time. A stale page never blocks the safer paused write.
- Each live Worker writes a five-second per-strategy heartbeat containing its process instance, lifecycle, in-memory state and observed control version. The Dashboard reports a state as confirmed only when a fresh, unique, running Worker matches both the desired state and version; startup, mismatch, duplicate instances, degraded control sync, fatal failure and stale/offline states remain visibly unconfirmed. Enabling from the Dashboard is blocked unless that Worker has first confirmed the paused state; pausing remains available as the fail-safe operation.
- On live startup, credentials and trading eligibility are checked first, then the Worker must persist its `running` acknowledgement before the service is allowed to execute its first pulse. A failed acknowledgement therefore fails closed before any first-pulse entry can be submitted.

## Notes For Future Agents

The legacy sports event, smart-money, profile, and old Polymarket analytics modules have been removed. The weather-focused modules (weather analysis/agent, METAR/TAF traders, AMSC, copy-trade, model-agreement, report-window capture) have since been removed as well; current Polymarket usage is crypto-specific and lives under the crypto strategy services and dashboard.
