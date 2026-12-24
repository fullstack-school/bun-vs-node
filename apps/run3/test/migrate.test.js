const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers');
const { migrate } = require('../scripts/migrate');

describe('migrations', () => {
  before(h.setupDatabase);
  after(h.closeDatabase);

  it('records every migration file in schema_migrations', async () => {
    const files = fs
      .readdirSync(path.join(__dirname, '..', 'migrations'))
      .filter((f) => f.endsWith('.sql'))
      .sort();
    const { rows } = await h.db.query('SELECT name FROM schema_migrations ORDER BY name');
    assert.deepEqual(
      rows.map((r) => r.name),
      files,
    );
  });

  it('is idempotent when re-run', async () => {
    const ran = await migrate(h.config.databaseUrl, { log: () => {} });
    assert.deepEqual(ran, []);
  });

  it('creates the expected tables', async () => {
    const { rows } = await h.db.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = current_schema() ORDER BY table_name`,
    );
    const names = rows.map((r) => r.table_name);
    for (const t of ['users', 'projects', 'project_members', 'tasks', 'schema_migrations']) {
      assert.ok(names.includes(t), `missing table ${t}`);
    }
  });

  it('enforces the task status check constraint', async () => {
    await h.resetDatabase();
    const { rows: [u] } = await h.db.query(
      `INSERT INTO users (email, name, password_hash) VALUES ('c@example.com', 'C', 'x') RETURNING id`,
    );
    const { rows: [p] } = await h.db.query(
      `INSERT INTO projects (name, owner_id) VALUES ('P', $1) RETURNING id`,
      [u.id],
    );
    await assert.rejects(
      h.db.query(`INSERT INTO tasks (project_id, title, status) VALUES ($1, 'T', 'bogus')`, [p.id]),
      { code: '23514' },
    );
  });
});
