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

## Notes For Future Agents

The legacy sports event, smart-money, profile, and old Polymarket analytics modules have been removed. The weather-focused modules (weather analysis/agent, METAR/TAF traders, AMSC, copy-trade, model-agreement, report-window capture) have since been removed as well; current Polymarket usage is crypto-specific and lives under the crypto strategy services and dashboard.
