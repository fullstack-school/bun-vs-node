#!/usr/bin/env node
const { Client } = require('pg');
const config = require('../src/config');
const { runMigrations } = require('../src/migrate');

async function main() {
  const client = new Client({ connectionString: config.databaseUrl });
  await client.connect();
  try {
    const applied = await runMigrations(client, { log: (msg) => console.log(msg) });
    console.log(applied.length ? `Applied ${applied.length} migration(s).` : 'Database is up to date.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
