const fs = require('node:fs/promises');
const path = require('node:path');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');
// Arbitrary constant used to serialise concurrent migration runs.
const LOCK_KEY = 7243911;

async function listMigrationFiles(dir = MIGRATIONS_DIR) {
  const entries = await fs.readdir(dir);
  return entries.filter((f) => f.endsWith('.sql')).sort();
}

/**
 * Apply every migration in `dir` that has not been applied yet, each inside
 * its own transaction. `client` must be a single connected pg.Client (or a
 * client checked out of a pool) so the advisory lock and transactions share
 * one session. Returns the names of the migrations that were applied.
 */
async function runMigrations(client, { dir = MIGRATIONS_DIR, log = () => {} } = {}) {
  await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));

    const newlyApplied = [];
    for (const file of await listMigrationFiles(dir)) {
      if (applied.has(file)) continue;
      const sql = await fs.readFile(path.join(dir, file), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        err.message = `Migration ${file} failed: ${err.message}`;
        throw err;
      }
      log(`applied ${file}`);
      newlyApplied.push(file);
    }
    return newlyApplied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
  }
}

module.exports = { runMigrations, listMigrationFiles, MIGRATIONS_DIR };
