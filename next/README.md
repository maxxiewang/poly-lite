# Poly Lite Next App

This is the active Next.js application for Polymarket weather research and the
Hermes trading bridge.

## Active areas

- `app/weather` and `weather-mcp`: weather research dashboard and read-only MCP.
- `trading-mcp`: explicitly enabled, risk-limited Hermes CLOB v2 trading MCP.
- `app/api/polymarket/*` and `services/polymarket`: shared positions and CLOB execution support.
- `app/crypto-strategies` and `app/api/crypto-strategies/*`: read-only archived Crypto audit history; no Crypto Worker remains.

## Commands

```bash
npm run dev
npm run typecheck
npm run build
npm test
```

## Crypto retirement

Crypto execution Workers, runtime controls, services, and their mutable ledger
repositories have been retired. Historical SQLite tables are intentionally kept
until the read-only Crypto audit pages and retention policy are retired in a
later change. The production PM2 configuration now starts only the Next.js app;
existing Crypto PM2 processes must be explicitly stopped during deployment.
