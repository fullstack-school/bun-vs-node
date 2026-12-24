const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pool, setupDb, resetDb } = require('./helpers');
const { migrate } = require('../scripts/migrate');

describe('migrations', () => {
  before(setupDb);
  beforeEach(resetDb);
  after(() => pool.end());

  it('records every migration file and is idempotent', async () => {
    const files = fs.readdirSync(path.join(__dirname, '..', 'migrations')).filter((f) => f.endsWith('.sql')).sort();
    const ran = await migrate(process.env.DATABASE_URL, { log: () => {} });
    assert.deepEqual(ran, []);
    const { rows } = await pool.query('SELECT name FROM schema_migrations ORDER BY name');
    assert.deepEqual(rows.map((r) => r.name), files);
  });

  it('handles concurrent runs without errors', async () => {
    const results = await Promise.all([1, 2, 3].map(() => migrate(process.env.DATABASE_URL, { log: () => {} })));
    assert.deepEqual(results, [[], [], []]);
  });

  it('enforces case-insensitive email uniqueness in the schema', async () => {
    await pool.query("INSERT INTO users (email, name, password_hash) VALUES ('a@x.io', 'A', 'h')");
    await assert.rejects(
      pool.query("INSERT INTO users (email, name, password_hash) VALUES ('A@X.IO', 'A', 'h')"),
      { code: '23505' },
    );
  });

  it('enforces the task status check constraint', async () => {
    const { rows: [u] } = await pool.query("INSERT INTO users (email, name, password_hash) VALUES ('a@x.io', 'A', 'h') RETURNING id");
    const { rows: [p] } = await pool.query('INSERT INTO projects (name, owner_id) VALUES ($1, $2) RETURNING id', ['P', u.id]);
    await assert.rejects(
      pool.query("INSERT INTO tasks (project_id, title, status, created_by) VALUES ($1, 't', 'bogus', $2)", [p.id, u.id]),
      { code: '23514' },
    );
  });

  it('cascades project deletion to members and tasks', async () => {
    const { rows: [u] } = await pool.query("INSERT INTO users (email, name, password_hash) VALUES ('a@x.io', 'A', 'h') RETURNING id");
    const { rows: [p] } = await pool.query('INSERT INTO projects (name, owner_id) VALUES ($1, $2) RETURNING id', ['P', u.id]);
    await pool.query("INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')", [p.id, u.id]);
    await pool.query("INSERT INTO tasks (project_id, title, created_by) VALUES ($1, 't', $2)", [p.id, u.id]);
    await pool.query('DELETE FROM projects WHERE id = $1', [p.id]);
    const { rows } = await pool.query('SELECT (SELECT count(*) FROM tasks)::int AS t, (SELECT count(*) FROM project_members)::int AS m');
    assert.deepEqual(rows[0], { t: 0, m: 0 });
  });
});
