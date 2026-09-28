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
      name: 'sports-middle-live',
      script: 'node',
      args: '--env-file=.env.production --import tsx scripts/sports-middle-live.ts --watch',
      cwd: '/var/www/next-app/poly-lite/next',
      out_file: '/var/log/poly-lite/sports-middle-live.log',
      error_file: '/var/log/poly-lite/sports-middle-live-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      time: true,
      env: {
        NODE_ENV: 'production',
        SPORTS_MIDDLE_LIVE: 'true',
        SPORTS_MIDDLE_MAX_UNWIND_LOSS_PER_SHARE: '0.04',
      },
    },
  ],
}
