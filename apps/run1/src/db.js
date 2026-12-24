const { Pool, types } = require('pg');
const config = require('./config');

// Return DATE columns as 'YYYY-MM-DD' strings instead of JS Dates, which
// would otherwise be shifted by the server's local timezone.
types.setTypeParser(types.builtins.DATE, (value) => value);
// BIGINT ids fit comfortably in a JS number for this application.
types.setTypeParser(types.builtins.INT8, (value) => Number.parseInt(value, 10));

const pool = new Pool({ connectionString: config.databaseUrl });

module.exports = {
  pool,
  query: (text, params) => pool.query(text, params),
};
