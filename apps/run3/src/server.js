const config = require('./config');
const { createApp } = require('./app');
const { pool } = require('./db');

const server = createApp().listen(config.port, () => {
  console.log(`Task tracker API listening on port ${config.port}`);
});

function shutdown() {
  server.close(() => pool.end().finally(() => process.exit(0)));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
