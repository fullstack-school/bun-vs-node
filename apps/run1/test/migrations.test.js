const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, migrate } = require('./helpers');
const { runMigrations, listMigrationFiles } = require('../src/migrate');

// Runs the migrations into a throwaway schema so we test a from-scratch
// migration without touching the tables the other tests use.
const SCHEMA = 'migration_test';

describe('migrations', () => {
  let client;

  before(async () => {
    await migrate();
    client = await db.pool.connect();
    await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await client.query(`CREATE SCHEMA ${SCHEMA}`);
    await client.query(`SET search_path TO ${SCHEMA}`);
  });

  after(async () => {
    await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await client.query('RESET search_path');
    client.release();
    await db.pool.end();
  });

  it('applies all migrations to an empty schema in order', async () => {
    const files = await listMigrationFiles();
    assert.ok(files.length > 0);
    const applied = await runMigrations(client);
    assert.deepEqual(applied, files);

    const { rows } = await client.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name`,
      [SCHEMA],
    );
    assert.deepEqual(
      rows.map((r) => r.table_name),
      ['project_members', 'projects', 'schema_migrations', 'tasks', 'users'],
    );
  });

  it('is idempotent', async () => {
    const applied = await runMigrations(client);
    assert.deepEqual(applied, []);
    const { rows } = await client.query('SELECT name FROM schema_migrations ORDER BY name');
    assert.deepEqual(rows.map((r) => r.name), await listMigrationFiles());
  });

  it('enforces constraints at the database level', async () => {
    await client.query(`INSERT INTO users (email, name, password_hash) VALUES ('a@x.io', 'A', 'h')`);
    await assert.rejects(
      client.query(`INSERT INTO users (email, name, password_hash) VALUES ('A@X.IO', 'A2', 'h')`),
      { code: '23505' },
    );
    const { rows: [user] } = await client.query('SELECT id FROM users');
    const { rows: [project] } = await client.query(
      `INSERT INTO projects (name, owner_id) VALUES ('P', $1) RETURNING id`,
      [user.id],
    );
    await assert.rejects(
      client.query(`INSERT INTO tasks (project_id, title, status) VALUES ($1, 'T', 'bogus')`, [project.id]),
      { code: '22P02' },
    );
    await assert.rejects(
      client.query(`INSERT INTO tasks (project_id, title) VALUES ($1, '  ')`, [project.id]),
      { code: '23514' },
    );
  });
});
