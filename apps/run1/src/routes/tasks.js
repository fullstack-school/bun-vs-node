const express = require('express');
const db = require('../db');
const { Validator, requireBody, parseIdParam, parseIntQuery, TASK_STATUSES } = require('../validation');
const { notFound, badRequest } = require('../errors');
const serialize = require('../serializers');

// Mounted at /projects/:projectId/tasks after loadProject has set req.project.
const router = express.Router({ mergeParams: true });

async function assertAssigneeIsMember(projectId, assigneeId) {
  if (assigneeId === null || assigneeId === undefined) return;
  const { rowCount } = await db.query(
    'SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2',
    [projectId, assigneeId],
  );
  if (rowCount === 0) {
    throw badRequest('Validation failed', { assigneeId: 'must be a member of the project' });
  }
}

async function loadTask(req) {
  const id = parseIdParam(req.params.taskId);
  if (id === null) throw notFound('Task not found');
  const { rows } = await db.query('SELECT * FROM tasks WHERE id = $1 AND project_id = $2', [
    id,
    req.project.id,
  ]);
  if (rows.length === 0) throw notFound('Task not found');
  return rows[0];
}

function parseStatusFilter(raw) {
  if (raw === undefined || raw === '') return null;
  if (typeof raw !== 'string') {
    throw badRequest('Validation failed', { status: 'must be a comma-separated list of statuses' });
  }
  const statuses = [...new Set(raw.split(',').map((s) => s.trim()))];
  const invalid = statuses.filter((s) => !TASK_STATUSES.includes(s));
  if (invalid.length > 0) {
    throw badRequest('Validation failed', { status: `must be one of: ${TASK_STATUSES.join(', ')}` });
  }
  return statuses;
}

router.post('/', async (req, res) => {
  const body = requireBody(req.body);
  const v = new Validator();
  const title = v.string('title', body.title, { required: true, max: 200 });
  const description = v.string('description', body.description, { max: 5000, min: 0 });
  const status = v.status('status', body.status) ?? 'todo';
  const dueDate = v.date('dueDate', body.dueDate) ?? null;
  const assigneeId = v.id('assigneeId', body.assigneeId, { nullable: true }) ?? null;
  v.done();
  await assertAssigneeIsMember(req.project.id, assigneeId);

  const { rows } = await db.query(
    `INSERT INTO tasks (project_id, title, description, status, due_date, assignee_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [req.project.id, title, description ?? null, status, dueDate, assigneeId, req.user.id],
  );
  res.status(201).json({ task: serialize.task(rows[0]) });
});

// GET /projects/:projectId/tasks?status=todo,in_progress&page=1&limit=20
router.get('/', async (req, res) => {
  const statuses = parseStatusFilter(req.query.status);
  const page = parseIntQuery('page', req.query.page, { fallback: 1, min: 1, max: 1_000_000 });
  const limit = parseIntQuery('limit', req.query.limit, { fallback: 20, min: 1, max: 100 });
  const offset = (page - 1) * limit;

  const params = [req.project.id];
  let where = 'project_id = $1';
  if (statuses) {
    params.push(statuses);
    where += ` AND status = ANY($${params.length}::task_status[])`;
  }

  const [{ rows }, { rows: countRows }] = await Promise.all([
    db.query(
      `SELECT * FROM tasks WHERE ${where} ORDER BY id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    ),
    db.query(`SELECT count(*)::int AS total FROM tasks WHERE ${where}`, params),
  ]);
  const total = countRows[0].total;

  res.json({
    data: rows.map(serialize.task),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
});

router.get('/:taskId', async (req, res) => {
  res.json({ task: serialize.task(await loadTask(req)) });
});

router.patch('/:taskId', async (req, res) => {
  const existing = await loadTask(req);
  const body = requireBody(req.body);
  const v = new Validator();
  const updates = {
    title: v.string('title', body.title, { max: 200 }),
    description: v.string('description', body.description, { max: 5000, min: 0 }),
    status: v.status('status', body.status),
    due_date: v.date('dueDate', body.dueDate),
    assignee_id: v.id('assigneeId', body.assigneeId, { nullable: true }),
  };
  if (body.title === null) v.add('title', 'cannot be null');
  if (body.status === null) v.add('status', 'cannot be null');
  v.done();

  const fields = Object.entries(updates).filter(([, value]) => value !== undefined);
  if (fields.length === 0) throw badRequest('No updatable fields provided');
  await assertAssigneeIsMember(req.project.id, updates.assignee_id);

  const sets = fields.map(([col], i) => `${col} = $${i + 3}`);
  const { rows } = await db.query(
    `UPDATE tasks SET ${sets.join(', ')}, updated_at = now()
     WHERE id = $1 AND project_id = $2 RETURNING *`,
    [existing.id, req.project.id, ...fields.map(([, value]) => value)],
  );
  res.json({ task: serialize.task(rows[0]) });
});

router.delete('/:taskId', async (req, res) => {
  const task = await loadTask(req);
  await db.query('DELETE FROM tasks WHERE id = $1', [task.id]);
  res.status(204).end();
});

module.exports = router;
