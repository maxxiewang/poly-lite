# Poly Lite Next App

This is the active Next.js application for Polymarket weather research and the
Hermes trading bridge.

## Active areas

- `app/weather` and `weather-mcp`: weather research dashboard and read-only MCP.
- `trading-mcp`: explicitly enabled, risk-limited Hermes CLOB v2 trading MCP.
- `app/api/polymarket/*` and `services/polymarket`: shared positions and CLOB execution support.

## Commands

```bash
npm run dev
npm run typecheck
npm run build
npm test
```
