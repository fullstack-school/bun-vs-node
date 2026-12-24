const { Pool, types } = require('pg');
const config = require('./config');

// Return DATE columns as 'YYYY-MM-DD' strings instead of JS Dates, which pg
// would otherwise construct at local midnight and shift across time zones.
types.setTypeParser(types.builtins.DATE, (value) => value);

const pool = new Pool({ connectionString: config.databaseUrl });

module.exports = { pool };
