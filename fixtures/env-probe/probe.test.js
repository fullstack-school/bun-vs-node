// #region probe
// The first lines of apps/run1/test/helpers.js: test-only defaults, set before the app loads.
process.env.BCRYPT_ROUNDS ||= '4'; // keep hashing fast in tests
process.env.JWT_SECRET ||= 'test-jwt-secret';
// Then what apps/run1/src/config.js does when the app loads. dotenv never overwrites a set variable.
require('dotenv').config({ quiet: true });
// #endregion

const { test } = require('node:test');

test('report the config the suite sees', () => {
  const { BCRYPT_ROUNDS, JWT_SECRET, NODE_ENV, DATABASE_URL } = process.env;
  console.log(`PROBE ${JSON.stringify({ BCRYPT_ROUNDS, JWT_SECRET, NODE_ENV: NODE_ENV ?? null, DATABASE_URL: DATABASE_URL ?? null })}`);
});
