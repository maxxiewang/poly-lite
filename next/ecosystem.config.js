module.exports = {
  apps: [
    {
      name: 'next-app',
      script: 'npm',
      args: 'start',
      cwd: '/var/www/next-app/poly-lite/next',
      env: {
        NODE_ENV: 'production',
      },
    },
    {
      name: 'scheduler',
      script: 'npm',
      args: 'run scheduler',
      cwd: '/var/www/next-app/poly-lite/next',
      env: {
        NODE_ENV: 'production',
        DB_PATH: '/var/www/next-app/poly-lite/poly_data.db',
        BARK_SERVER: 'https://api.day.app',
        BARK_KEY: '2KKDD5jVnDaF4vMQefDu8W',
      },
    },
    {
      name: 'agent',
      script: 'npm',
      args: 'run agent',
      cwd: '/var/www/next-app/poly-lite/next',
      env: {
        NODE_ENV: 'production',
        DB_PATH: '/var/www/next-app/poly-lite/poly_data.db',
        BARK_SERVER: 'https://api.day.app',
        BARK_KEY: '2KKDD5jVnDaF4vMQefDu8W',
      },
    },
  ],
}
