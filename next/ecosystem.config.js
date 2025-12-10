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
      },
    },
  ],
}
