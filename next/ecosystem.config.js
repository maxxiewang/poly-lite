module.exports = {
  apps: [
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
      },
    },
    {
      // BTC/ETH 1h additive threshold strategy. One unified service shares
      // market data across BTC 50m+53m and ETH 47m+53m / 80c legs.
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
        // Each independent additive leg has a fixed $1.10 FAK budget and
        // its own 80c cap in the signed CLOB order.
        CRYPTO_HOURLY_ORDER_AMOUNT_USD: '1.10',
        CRYPTO_HOURLY_MAX_SPEND_USD: '1.10',
        // Retry only the CLOB's explicit zero-match FAK rejection, once, at a
        // fresh ask that remains within the original 50--80c risk envelope.
        CRYPTO_HOURLY_RETRY_ON_REJECTED_ENABLED: 'true',
        CRYPTO_HOURLY_RETRY_MIN_PRICE: '0.50',
        CRYPTO_HOURLY_RETRY_MAX_PRICE: '0.80',
        // Reverse a User-WS-confirmed old-side position at best bid minus 20c.
        CRYPTO_HOURLY_REVERSAL_SELL_SLIPPAGE: '0.20',
      },
    },
    {
      // ETH 15m: independent 10--13m checkpoints plus a 14:00--15:00
      // continuous reversal fallback. It has its own durable crossing ledger.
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
        CRYPTO_15M_ETH_FINAL_MINUTE_TARGET_PRICE: '0.60',
        CRYPTO_15M_ETH_REVERSAL_SELL_SLIPPAGE: '0.20',
        // Fixed $1.10 total budget, including fees.
        CRYPTO_15M_ETH_ORDER_AMOUNT_USD: '1.10',
        CRYPTO_15M_ETH_RETRY_ON_REJECTED_ENABLED: 'true',
        CRYPTO_15M_ETH_RETRY_MIN_PRICE: '0.50',
        CRYPTO_15M_ETH_RETRY_MAX_PRICE: '0.80',
        CRYPTO_15M_ETH_MAX_SPEND_USD: '1.10',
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
        CRYPTO_15M_BTC_FINAL_MINUTE_TARGET_PRICE: '0.60',
        CRYPTO_15M_BTC_REVERSAL_SELL_SLIPPAGE: '0.20',
        // Fixed $1.10 total budget, including fees.
        CRYPTO_15M_BTC_ORDER_AMOUNT_USD: '1.10',
        CRYPTO_15M_BTC_RETRY_ON_REJECTED_ENABLED: 'true',
        CRYPTO_15M_BTC_RETRY_MIN_PRICE: '0.50',
        CRYPTO_15M_BTC_RETRY_MAX_PRICE: '0.80',
        CRYPTO_15M_BTC_MAX_SPEND_USD: '1.10',
      },
    },
    // AMSC archive/signal workers are intentionally retired. deploy.sh deletes
    // any older PM2 instances before loading this file, so they stay stopped.
  ],
}
