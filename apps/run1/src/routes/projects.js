const express = require('express');
const db = require('../db');
const { requireAuth } = require('../auth');
const { Validator, requireBody, parseIdParam } = require('../validation');
const { notFound, forbidden, badRequest, conflict } = require('../errors');
const serialize = require('../serializers');
const tasksRouter = require('./tasks');

const router = express.Router();
router.use(requireAuth);

/**
 * Loads the project from :projectId and verifies the current user is a member.
 * Non-members get a 404 so project existence isn't leaked.
 */
async function loadProject(req, res, next) {
  const id = parseIdParam(req.params.projectId);
  if (id === null) throw notFound('Project not found');
  const { rows } = await db.query(
    `SELECT p.* FROM projects p
     JOIN project_members m ON m.project_id = p.id AND m.user_id = $2
     WHERE p.id = $1`,
    [id, req.user.id],
  );
  if (rows.length === 0) throw notFound('Project not found');
  req.project = rows[0];
  next();
}

function requireOwner(req, res, next) {
  if (req.project.owner_id !== req.user.id) {
    throw forbidden('Only the project owner can do this');
  }
  next();
}

router.post('/', async (req, res) => {
  const body = requireBody(req.body);
  const v = new Validator();
  const name = v.string('name', body.name, { required: true, max: 200 });
  const description = v.string('description', body.description, { max: 5000, min: 0 });
  v.done();

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'INSERT INTO projects (name, description, owner_id) VALUES ($1, $2, $3) RETURNING *',
      [name, description ?? null, req.user.id],
    );
    await client.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)', [
      rows[0].id,
      req.user.id,
    ]);
    await client.query('COMMIT');
    res.status(201).json({ project: serialize.project(rows[0]) });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// Projects the current user owns or is a member of.
router.get('/', async (req, res) => {
  const { rows } = await db.query(
    `SELECT p.* FROM projects p
     JOIN project_members m ON m.project_id = p.id
     WHERE m.user_id = $1
     ORDER BY p.id`,
    [req.user.id],
  );
  res.json({ data: rows.map(serialize.project) });
});

router.get('/:projectId', loadProject, (req, res) => {
  res.json({ project: serialize.project(req.project) });
});

router.get('/:projectId/members', loadProject, async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.name, m.added_at,
            CASE WHEN u.id = $2 THEN 'owner' ELSE 'member' END AS role
     FROM project_members m JOIN users u ON u.id = m.user_id
     WHERE m.project_id = $1
     ORDER BY m.added_at, u.id`,
    [req.project.id, req.project.owner_id],
  );
  res.json({ data: rows.map(serialize.member) });
});

// Add a team member by user id or email. Owner only.
router.post('/:projectId/members', loadProject, requireOwner, async (req, res) => {
  const body = requireBody(req.body);
  const v = new Validator();
  const userId = v.id('userId', body.userId);
  const email = body.email === undefined ? undefined : v.email('email', body.email);
  if (userId === undefined && email === undefined && !v.errors.userId && !v.errors.email) {
    v.add('userId', 'userId or email is required');
  }
  v.done();

  const { rows: users } = userId !== undefined
    ? await db.query('SELECT id, email, name FROM users WHERE id = $1', [userId])
    : await db.query('SELECT id, email, name FROM users WHERE lower(email) = $1', [email]);
  if (users.length === 0) throw badRequest('Validation failed', { [userId !== undefined ? 'userId' : 'email']: 'user does not exist' });
  const user = users[0];

  const { rows } = await db.query(
    `INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)
     ON CONFLICT DO NOTHING RETURNING added_at`,
    [req.project.id, user.id],
  );
  if (rows.length === 0) throw conflict('User is already a member of this project');

  res.status(201).json({
    member: serialize.member({ ...user, added_at: rows[0].added_at, role: 'member' }),
  });
});

router.delete('/:projectId/members/:userId', loadProject, requireOwner, async (req, res) => {
  const userId = parseIdParam(req.params.userId);
  if (userId === null) throw notFound('Member not found');
  if (userId === req.project.owner_id) throw badRequest('The project owner cannot be removed');

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const { rowCount } = await client.query(
      'DELETE FROM project_members WHERE project_id = $1 AND user_id = $2',
      [req.project.id, userId],
    );
    if (rowCount === 0) throw notFound('Member not found');
    // Tasks can only be assigned to members, so unassign the removed user.
    await client.query(
      'UPDATE tasks SET assignee_id = NULL, updated_at = now() WHERE project_id = $1 AND assignee_id = $2',
      [req.project.id, userId],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  res.status(204).end();
});

router.delete('/:projectId', loadProject, requireOwner, async (req, res) => {
  await db.query('DELETE FROM projects WHERE id = $1', [req.project.id]);
  res.status(204).end();
});

router.use('/:projectId/tasks', loadProject, tasksRouter);

module.exports = router;
