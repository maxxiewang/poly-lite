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
        TZ: 'Asia/Shanghai',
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
        TZ: 'Asia/Shanghai',
      },
    },
  ],
}
