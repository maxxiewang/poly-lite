module.exports = {
  apps: [
    {
      // The Python Weather Agent is an ordinary long-running HTTP process.
      // PM2 already owns this repository's application processes, so keep the
      // Agent in the same operational surface instead of adding another
      // systemd unit solely for process supervision.
      name: 'weather-agent',
      // Invoke the module with the virtualenv's Python directly. This avoids
      // depending on pip's optional console-script wrapper in bin/.
      script: '/var/www/next-app/poly-lite/agents/weather-agent/.venv-production/bin/python',
      args: '-m weather_agent.cli --config /var/www/next-app/poly-lite/agents/weather-agent/config/weather-agent.local.toml serve',
      interpreter: 'none',
      cwd: '/var/www/next-app/poly-lite/agents/weather-agent',
      out_file: '/var/log/poly-lite/weather-agent.log',
      error_file: '/var/log/poly-lite/weather-agent-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      time: true,
      autorestart: true,
      restart_delay: 3000,
      env: {
        PYTHONUNBUFFERED: '1',
      },
    },
    {
      name: 'next-app',
      script: 'npm',
      args: 'start',
      cwd: '/var/www/next-app/poly-lite/next',
      out_file: '/var/log/poly-lite/next-app.log',
      error_file: '/var/log/poly-lite/next-app-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      time: true,
      env: {
        NODE_ENV: 'production',
        WEATHER_AGENT_URL: 'http://127.0.0.1:8088',
        WEATHER_AGENT_MODE: 'shadow',
      },
    },
    /*
     * Temporarily disabled before the next production rollout.  The generic
     * weather-task scheduler and its database task definitions are retained
     * for review, but PM2 must not start it.
    {
      name: 'scheduler',
      script: 'npm',
      args: 'run scheduler',
      cwd: '/var/www/next-app/poly-lite/next',
      out_file: '/var/log/poly-lite/scheduler.log',
      error_file: '/var/log/poly-lite/scheduler-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      time: true,
      env: {
        NODE_ENV: 'production',
        DB_PATH: '/var/www/next-app/poly-lite/poly_data.db',
        BARK_SERVER: 'https://api.day.app',
        BARK_KEY: '2KKDD5jVnDaF4vMQefDu8W',
      },
    },
    */
    /*
     * Temporarily disabled before the next production rollout.  Keep these
     * definitions here (rather than deleting them) so their production
     * configuration can be reviewed and deliberately re-enabled together.
    {
      name: 'weather-com-forecast',
      script: 'npm',
      args: 'run weather-com-forecast',
      cwd: '/var/www/next-app/poly-lite/next',
      out_file: '/var/log/poly-lite/weather-com-forecast.log',
      error_file: '/var/log/poly-lite/weather-com-forecast-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      time: true,
      env: {
        NODE_ENV: 'production',
        DB_PATH: '/var/www/next-app/poly-lite/poly_data.db',
      },
    },
    */
    {
      name: 'weather-model-inference',
      script: 'npm',
      args: 'run weather-model-inference',
      cwd: '/var/www/next-app/poly-lite/next',
      out_file: '/var/log/poly-lite/weather-model-inference.log',
      error_file: '/var/log/poly-lite/weather-model-inference-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      time: true,
      env: {
        NODE_ENV: 'production',
        DB_PATH: '/var/www/next-app/poly-lite/poly_data.db',
        WEATHER_MODEL_INFERENCE_URL: 'http://127.0.0.1:8081',
        WEATHER_MODEL_STATIONS: 'ZBAA,ZSPD,LEMD,SBGR,ZGGG,FACT,SAEZ,ZSQD,ZHHH,ZHCC,ZSJN,ZUUU,ZUCK,RKSI,RKPK,ZGSZ,RPLL,UUWW,LLBG,MMMX',
        WEATHER_MODEL_VERSIONS: '{"ZBAA":"standard_07_15_v1","ZSPD":"standard_07_15_v1","LEMD":"standard_07_19_v1","SBGR":"standard_07_17_v1","ZGGG":"standard_07_18_v1","FACT":"standard_07_17_v1","SAEZ":"standard_07_18_v1","ZSQD":"standard_07_17_v1","ZHHH":"standard_07_18_v1","ZHCC":"standard_07_18_v1","ZSJN":"standard_07_18_v1","ZUUU":"standard_07_18_v1","ZUCK":"standard_07_18_v1","RKSI":"standard_07_20_v1","RKPK":"standard_07_20_v1","ZGSZ":"standard_07_18_v1","RPLL":"standard_07_18_v1","UUWW":"standard_07_23_v1","LLBG":"standard_07_18_v1","MMMX":"standard_07_18_v1"}',
        // METAR/SPECI is checked every 15 seconds. TAF remains independent at
        // one minute so its slower external collection never delays METAR inference.
        WEATHER_MODEL_POLL_INTERVAL_MS: '15000',
        WEATHER_MODEL_STATION_CONCURRENCY: '6',
        WEATHER_MODEL_TAF_POLL_INTERVAL_MS: '60000',
        WEATHER_MODEL_COLLECT_TAF: 'true',
      },
    },
    /*
     * Temporarily disabled before the next production rollout.  This worker
     * can submit/manage strategy orders when its environment enables it.
    {
      name: 'model-agreement-trader',
      script: 'npm',
      args: 'run model-agreement-trader',
      cwd: '/var/www/next-app/poly-lite/next',
      out_file: '/var/log/poly-lite/model-agreement-trader.log',
      error_file: '/var/log/poly-lite/model-agreement-trader-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      time: true,
      env: {
        NODE_ENV: 'production',
        DB_PATH: '/var/www/next-app/poly-lite/poly_data.db',
      },
    },
    */
    /*
     * Temporarily disabled before the next production rollout.  Its former
     * PM2 configuration explicitly enabled real exits, so do not restore it
     * without an intentional production review.
    {
      name: 'weather-position-fuse',
      script: 'npm',
      args: 'run weather-position-fuse',
      cwd: '/var/www/next-app/poly-lite/next',
      out_file: '/var/log/poly-lite/weather-position-fuse.log',
      error_file: '/var/log/poly-lite/weather-position-fuse-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      time: true,
      env: {
        NODE_ENV: 'production',
        DB_PATH: '/var/www/next-app/poly-lite/poly_data.db',
        // Weather fuse is a production safety process: keep the switches on in
        // the PM2 definition so a missing local env file cannot silently turn
        // monitoring or real exits off after a deploy/restart.
        WEATHER_POSITION_FUSE_ENABLED: 'true',
        WEATHER_POSITION_FUSE_REAL_ORDER_ENABLED: 'true',
        WEATHER_POSITION_FUSE_POLL_INTERVAL_MS: '60000',
        WEATHER_POSITION_FUSE_MAX_METAR_AGE_MS: '14400000',
        // SPECI impact shares the weather fuse worker and city-day latch.
        WEATHER_SPECI_IMPACT_ENABLED: 'true',
        WEATHER_SPECI_IMPACT_COUNT_THRESHOLD: '3',
        // Keep the reverse-YES implementation available, but do not register
        // signals or start its polling loop until the strategy is redesigned.
        MODEL_FUSE_REVERSE_YES_ENABLED: 'false',
        MODEL_FUSE_REVERSE_YES_ENTRY_ASK_CAP: '0.35',
        MODEL_FUSE_REVERSE_YES_BASE_SHARES: '5',
        MODEL_FUSE_REVERSE_YES_MIN_NOTIONAL_USD: '1',
        MODEL_FUSE_REVERSE_YES_EXIT_MULTIPLIER: '2',
        MODEL_FUSE_REVERSE_YES_POLL_INTERVAL_MS: '2000',
      },
    },
    */
    {
      // BTC/ETH 1h threshold strategy. The process itself only submits after
      // its 48-minute snapshot; it is still kept resident from minute 45 so
      // Gamma discovery and the CLOB market websocket are already warm.
      name: 'crypto-hourly-threshold-live',
      script: 'npm',
      args: 'run crypto-hourly:live',
      cwd: '/var/www/next-app/poly-lite/next',
      out_file: '/var/log/poly-lite/crypto-hourly-threshold-live.log',
      error_file: '/var/log/poly-lite/crypto-hourly-threshold-live-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      time: true,
      autorestart: true,
      restart_delay: 3000,
      env: {
        NODE_ENV: 'production',
        DB_PATH: '/var/www/next-app/poly-lite/poly_data.db',
        // The worker requires this explicit value even though this PM2 entry
        // is named "live". It prevents a direct `npm run crypto-hourly:live`
        // invocation from being able to trade by accident.
        CRYPTO_HOURLY_REAL_ORDER_ENABLED: 'true',
        CRYPTO_HOURLY_PREWARM_MINUTE: '45',
        CRYPTO_HOURLY_SNAPSHOT_MINUTE: '48',
        CRYPTO_HOURLY_TARGET_PRICE: '0.60',
        // Five shares at the 60c cap. maxSpend covers fees only; the order's
        // independent maxPrice remains 60c in the CLOB request.
        CRYPTO_HOURLY_ORDER_AMOUNT_USD: '3.00',
        CRYPTO_HOURLY_MAX_SPEND_USD: '3.15',
      },
    },
    {
      // ETH 15m skip-only fallback strategy. It has its own process and
      // durable condition-id ledger, so hourly restarts cannot duplicate or
      // interrupt its 10m->14m checkpoint chain.
      name: 'crypto-15m-eth-threshold-live',
      script: 'npm',
      args: 'run crypto-15m-eth:live',
      cwd: '/var/www/next-app/poly-lite/next',
      out_file: '/var/log/poly-lite/crypto-15m-eth-threshold-live.log',
      error_file: '/var/log/poly-lite/crypto-15m-eth-threshold-live-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      time: true,
      autorestart: true,
      restart_delay: 3000,
      env: {
        NODE_ENV: 'production',
        DB_PATH: '/var/www/next-app/poly-lite/poly_data.db',
        // Explicit user-authorized real-order switch. The live launcher also
        // independently refuses to run without this exact value.
        CRYPTO_15M_ETH_REAL_ORDER_ENABLED: 'true',
        CRYPTO_15M_ETH_PREWARM_MINUTE: '9',
        CRYPTO_15M_ETH_TARGET_PRICE: '0.75',
        CRYPTO_15M_ETH_ORDER_SHARES: '5',
        CRYPTO_15M_ETH_RETRY_ON_REJECTED_ENABLED: 'true',
        CRYPTO_15M_ETH_RETRY_MIN_PRICE: '0.50',
        CRYPTO_15M_ETH_RETRY_MAX_PRICE: '0.80',
        // $3.75 for five shares at 75c plus a conservative fee allowance;
        // the independent FAK maxPrice remains exactly 75c.
        CRYPTO_15M_ETH_MAX_SPEND_USD: '3.85',
      },
    },
    {
      // BTC uses the same audited 15m threshold engine but runs separately
      // from ETH, preserving independent restart and operational controls.
      name: 'crypto-15m-btc-threshold-live',
      script: 'npm',
      args: 'run crypto-15m-btc:live',
      cwd: '/var/www/next-app/poly-lite/next',
      out_file: '/var/log/poly-lite/crypto-15m-btc-threshold-live.log',
      error_file: '/var/log/poly-lite/crypto-15m-btc-threshold-live-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      time: true,
      autorestart: true,
      restart_delay: 3000,
      env: {
        NODE_ENV: 'production',
        DB_PATH: '/var/www/next-app/poly-lite/poly_data.db',
        CRYPTO_15M_BTC_REAL_ORDER_ENABLED: 'true',
        CRYPTO_15M_BTC_PREWARM_MINUTE: '9',
        CRYPTO_15M_BTC_TARGET_PRICE: '0.65',
        CRYPTO_15M_BTC_ORDER_SHARES: '5',
        CRYPTO_15M_BTC_RETRY_ON_REJECTED_ENABLED: 'true',
        CRYPTO_15M_BTC_RETRY_MIN_PRICE: '0.50',
        CRYPTO_15M_BTC_RETRY_MAX_PRICE: '0.80',
        // $3.25 for five shares at 65c, plus a fee allowance. The FAK
        // independently refuses any price above 65c.
        CRYPTO_15M_BTC_MAX_SPEND_USD: '3.40',
      },
    },
    // AMSC archive/signal workers are intentionally retired. deploy.sh deletes
    // any older PM2 instances before loading this file, so they stay stopped.
  ],
}
