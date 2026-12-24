const config = require('./config');
const db = require('./db');
const { createApp } = require('./app');

const server = createApp().listen(config.port, () => {
  console.log(`Task tracker API listening on port ${config.port}`);
});

function shutdown() {
  server.close(() => db.pool.end().then(() => process.exit(0)));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
