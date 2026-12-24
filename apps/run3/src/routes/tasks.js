const express = require('express');
const db = require('../db');
const v = require('../validation');
const { badRequest, notFound } = require('../errors');

// Mounted under /projects/:projectId/tasks after loadProject has set req.project.
const router = express.Router();

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 20;

function publicTask(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    description: row.description,
    dueDate: row.due_date,
    status: row.status,
    assigneeId: row.assignee_id,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function assertAssignable(projectId, assigneeId) {
  if (assigneeId === undefined || assigneeId === null) return;
  const { rowCount } = await db.query(
    'SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2',
    [projectId, assigneeId],
  );
  if (rowCount === 0) throw badRequest('assigneeId must be a member of the project');
}

function parseStatusFilter(raw) {
  if (raw === undefined) return null;
  const values = (Array.isArray(raw) ? raw : [raw])
    .flatMap((s) => String(s).split(','))
    .map((s) => s.trim())
    .filter(Boolean);
  if (values.length === 0) return null;
  for (const s of values) {
    if (!v.TASK_STATUSES.includes(s)) {
      throw badRequest(`status must be one of: ${v.TASK_STATUSES.join(', ')}`);
    }
  }
  return [...new Set(values)];
}

router.post('/', async (req, res) => {
  const body = v.requireBody(req.body);
  const title = v.string(body, 'title', { required: true, max: 200 });
  const description = v.string(body, 'description', { max: 5000 }) ?? null;
  const dueDate = v.date(body, 'dueDate') ?? null;
  const status = v.status(body) ?? 'todo';
  const assigneeId = v.optionalId(body, 'assigneeId') ?? null;
  await assertAssignable(req.project.id, assigneeId);

  const { rows } = await db.query(
    `INSERT INTO tasks (project_id, title, description, due_date, status, assignee_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [req.project.id, title, description, dueDate, status, assigneeId, req.user.id],
  );
  res.status(201).json({ task: publicTask(rows[0]) });
});

router.get('/', async (req, res) => {
  const statuses = parseStatusFilter(req.query.status);
  const page = v.positiveIntQuery(req.query, 'page', { fallback: 1 });
  const limit = v.positiveIntQuery(req.query, 'limit', { fallback: DEFAULT_LIMIT, max: MAX_LIMIT });
  const offset = (page - 1) * limit;

  const where = ['project_id = $1'];
  const params = [req.project.id];
  if (statuses) {
    params.push(statuses);
    where.push(`status = ANY($${params.length})`);
  }
  const whereSql = where.join(' AND ');

  const [{ rows }, { rows: countRows }] = await Promise.all([
    db.query(
      `SELECT * FROM tasks WHERE ${whereSql}
       ORDER BY created_at, id
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    ),
    db.query(`SELECT count(*)::int AS total FROM tasks WHERE ${whereSql}`, params),
  ]);

  const total = countRows[0].total;
  res.json({
    data: rows.map(publicTask),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
});

async function loadTask(req) {
  const taskId = v.idParam(req.params.taskId);
  const { rows } = await db.query('SELECT * FROM tasks WHERE id = $1 AND project_id = $2', [
    taskId,
    req.project.id,
  ]);
  if (rows.length === 0) throw notFound('Task not found');
  return rows[0];
}

router.get('/:taskId', async (req, res) => {
  res.json({ task: publicTask(await loadTask(req)) });
});

router.patch('/:taskId', async (req, res) => {
  const task = await loadTask(req);
  const body = v.requireBody(req.body);

  const updates = {};
  if ('title' in body) updates.title = v.string(body, 'title', { required: true, max: 200 });
  if ('description' in body) updates.description = v.string(body, 'description', { max: 5000 });
  if ('dueDate' in body) updates.due_date = v.date(body, 'dueDate');
  if ('status' in body) {
    if (body.status === null) throw badRequest('status cannot be null');
    updates.status = v.status(body);
  }
  if ('assigneeId' in body) {
    updates.assignee_id = v.optionalId(body, 'assigneeId');
    await assertAssignable(req.project.id, updates.assignee_id);
  }

  const columns = Object.keys(updates);
  if (columns.length === 0) {
    throw badRequest('Provide at least one of: title, description, dueDate, status, assigneeId');
  }

  const sets = columns.map((c, i) => `${c} = $${i + 3}`);
  const { rows } = await db.query(
    `UPDATE tasks SET ${sets.join(', ')}, updated_at = now()
     WHERE id = $1 AND project_id = $2 RETURNING *`,
    [task.id, req.project.id, ...columns.map((c) => updates[c] ?? null)],
  );
  res.json({ task: publicTask(rows[0]) });
});

router.delete('/:taskId', async (req, res) => {
  const task = await loadTask(req);
  await db.query('DELETE FROM tasks WHERE id = $1', [task.id]);
  res.status(204).end();
});

module.exports = router;
