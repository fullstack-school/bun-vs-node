const express = require('express');
const db = require('../db');
const v = require('../validation');
const { requireAuth } = require('../auth');
const { publicUser } = require('./auth');
const { forbidden, notFound, conflict } = require('../errors');
const tasksRouter = require('./tasks');

const router = express.Router();
router.use(requireAuth);

function publicProject(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    ownerId: row.owner_id,
    role: row.role,
    createdAt: row.created_at,
  };
}

// Loads the project into req.project if the current user is a member.
// Non-members get 404 so project existence isn't leaked.
async function loadProject(req, res, next) {
  const projectId = v.idParam(req.params.projectId);
  const { rows } = await db.query(
    `SELECT p.*, m.role FROM projects p
     JOIN project_members m ON m.project_id = p.id AND m.user_id = $2
     WHERE p.id = $1`,
    [projectId, req.user.id],
  );
  if (rows.length === 0) throw notFound('Project not found');
  req.project = rows[0];
  next();
}

router.post('/', async (req, res) => {
  const body = v.requireBody(req.body);
  const name = v.string(body, 'name', { required: true, max: 200 });
  const description = v.string(body, 'description', { max: 5000 }) ?? null;

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'INSERT INTO projects (name, description, owner_id) VALUES ($1, $2, $3) RETURNING *',
      [name, description, req.user.id],
    );
    await client.query(
      `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [rows[0].id, req.user.id],
    );
    await client.query('COMMIT');
    res.status(201).json({ project: publicProject({ ...rows[0], role: 'owner' }) });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

router.get('/', async (req, res) => {
  const { rows } = await db.query(
    `SELECT p.*, m.role FROM projects p
     JOIN project_members m ON m.project_id = p.id
     WHERE m.user_id = $1
     ORDER BY p.created_at, p.id`,
    [req.user.id],
  );
  res.json({ data: rows.map(publicProject) });
});

router.get('/:projectId', loadProject, (req, res) => {
  res.json({ project: publicProject(req.project) });
});

router.get('/:projectId/members', loadProject, async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.name, u.created_at, m.role FROM project_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.project_id = $1
     ORDER BY m.created_at, u.id`,
    [req.project.id],
  );
  res.json({ data: rows.map((r) => ({ ...publicUser(r), role: r.role })) });
});

router.post('/:projectId/members', loadProject, async (req, res) => {
  if (req.project.role !== 'owner') throw forbidden('Only the project owner can add members');
  const body = v.requireBody(req.body);
  const email = v.email(body);

  const { rows: users } = await db.query(
    'SELECT id, email, name, created_at FROM users WHERE lower(email) = $1',
    [email],
  );
  if (users.length === 0) throw notFound('User not found');

  const { rowCount } = await db.query(
    `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'member')
     ON CONFLICT DO NOTHING`,
    [req.project.id, users[0].id],
  );
  if (rowCount === 0) throw conflict('User is already a member of this project');

  res.status(201).json({ member: { ...publicUser(users[0]), role: 'member' } });
});

router.use('/:projectId/tasks', loadProject, tasksRouter);

module.exports = router;
