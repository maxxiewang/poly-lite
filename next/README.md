# Poly Lite Next App

This is the active Next.js app for the weather-focused Polymarket workflow.

## Active Areas

- `app/focus-weather` and `app/m/focus-weather`: focused desktop and mobile weather market views.
- `app/weather-analysis`: desktop city weather analysis, model data, METAR summaries, and trading notes.
- `app/weather-agent` and `app/m/weather-agent`: desktop and mobile Weather Agent task submission and decision audit.
- `app/api/weather-analysis/*`: weather analysis API routes.
- `app/api/weather-cities/*`: active city list and trading note APIs.
- `app/api/weather/*`: weather observations and hourly forecast APIs.
- `app/api/weather-market/*`: weather market snapshot and stream APIs.
- `app/api/weather-killshot/*`: weather market candidate scanner APIs.
- `scripts/scheduler.ts`: production weather data collection scheduler.
- `scripts/tomorrow-tracker.ts`: Tomorrow.io forecast tracking.

## Commands

```bash
npm run dev
npm run typecheck
npm run build
npm run scheduler
npm run tomorrow-tracker
```

## Notes For Future Agents

The legacy sports event, smart-money, profile, and old Polymarket analytics modules have been removed. Current Polymarket usage is weather-specific and lives under weather analysis and weather killshot code paths.

`agent/config.ts` is still used by weather LLM services for provider configuration. Do not delete it unless those imports are migrated first.
