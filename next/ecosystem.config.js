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
    // AMSC archive/signal workers are intentionally retired. deploy.sh deletes
    // any older PM2 instances before loading this file, so they stay stopped.
  ],
}
