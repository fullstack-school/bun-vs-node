const express = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../auth');
const { badRequest, forbidden, notFound, conflict } = require('../errors');
const { TASK_STATUSES, requireBody, check, isValidDate, isId, parseId, stringError } = require('../validation');

const router = express.Router();
router.use(requireAuth);

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const TASK_COLUMNS = 'id, project_id, title, status, due_date, assignee_id, created_by, created_at, updated_at';

const toProject = (row) => ({
  id: row.id,
  name: row.name,
  description: row.description,
  ownerId: row.owner_id,
  role: row.role,
  createdAt: row.created_at,
});

const toTask = (row) => ({
  id: row.id,
  projectId: row.project_id,
  title: row.title,
  status: row.status,
  dueDate: row.due_date,
  assigneeId: row.assignee_id,
  createdBy: row.created_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/**
 * Loads a project the current user belongs to. Responds 404 (not 403) for
 * projects the user can't see so their existence isn't leaked.
 */
async function loadProject(req) {
  const projectId = parseId(req.params.projectId, 'project id');
  const { rows } = await pool.query(
    `SELECT p.*, m.role FROM projects p
     JOIN project_members m ON m.project_id = p.id AND m.user_id = $2
     WHERE p.id = $1`,
    [projectId, req.user.id],
  );
  if (rows.length === 0) throw notFound('Project not found');
  return rows[0];
}

async function isMember(projectId, userId) {
  const { rowCount } = await pool.query(
    'SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2',
    [projectId, userId],
  );
  return rowCount > 0;
}

/**
 * Validates task fields present in `body`. With `partial`, absent fields are
 * skipped (PATCH); otherwise title is required. Returns only provided fields.
 */
function validateTask(body, { partial }) {
  const errors = {};
  const fields = {};

  if (!partial || body.title !== undefined) {
    const err = stringError(body.title, { field: 'title', required: true, max: 200 });
    if (err) errors.title = err;
    else fields.title = body.title.trim();
  }
  if (body.status !== undefined) {
    if (!TASK_STATUSES.includes(body.status)) errors.status = `status must be one of ${TASK_STATUSES.join(', ')}`;
    else fields.status = body.status;
  }
  if (body.dueDate !== undefined) {
    if (body.dueDate !== null && !isValidDate(body.dueDate)) errors.dueDate = 'dueDate must be a date in YYYY-MM-DD format or null';
    else fields.due_date = body.dueDate;
  }
  if (body.assigneeId !== undefined) {
    if (body.assigneeId !== null && !isId(body.assigneeId)) errors.assigneeId = 'assigneeId must be a user id or null';
    else fields.assignee_id = body.assigneeId;
  }
  check(errors);
  return fields;
}

async function checkAssignee(projectId, assigneeId) {
  if (assigneeId != null && !(await isMember(projectId, assigneeId))) {
    throw badRequest('Validation failed', { assigneeId: 'assignee must be a member of the project' });
  }
}

// --- Projects ---------------------------------------------------------------

router.post('/', async (req, res) => {
  const { name, description } = requireBody(req);
  const errors = {};
  const nameError = stringError(name, { field: 'name', required: true, max: 200 });
  if (nameError) errors.name = nameError;
  const descError = stringError(description, { field: 'description', required: false, max: 2000 });
  if (descError) errors.description = descError;
  check(errors);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'INSERT INTO projects (name, description, owner_id) VALUES ($1, $2, $3) RETURNING *',
      [name.trim(), description ?? null, req.user.id],
    );
    await client.query(
      "INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')",
      [rows[0].id, req.user.id],
    );
    await client.query('COMMIT');
    res.status(201).location(`/projects/${rows[0].id}`).json({ project: toProject({ ...rows[0], role: 'owner' }) });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT p.*, m.role FROM projects p
     JOIN project_members m ON m.project_id = p.id
     WHERE m.user_id = $1
     ORDER BY p.id`,
    [req.user.id],
  );
  res.json({ data: rows.map(toProject) });
});

router.get('/:projectId', async (req, res) => {
  const project = await loadProject(req);
  res.json({ project: toProject(project) });
});

// --- Members ----------------------------------------------------------------

router.get('/:projectId/members', async (req, res) => {
  const project = await loadProject(req);
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.name, m.role FROM project_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.project_id = $1 ORDER BY u.id`,
    [project.id],
  );
  res.json({ data: rows });
});

router.post('/:projectId/members', async (req, res) => {
  const project = await loadProject(req);
  if (project.role !== 'owner') throw forbidden('Only the project owner can add members');

  const { userId, email } = requireBody(req);
  let lookup;
  if (userId !== undefined) {
    if (!isId(userId)) throw badRequest('Validation failed', { userId: 'userId must be a user id' });
    lookup = pool.query('SELECT id, email, name FROM users WHERE id = $1', [userId]);
  } else if (typeof email === 'string') {
    lookup = pool.query('SELECT id, email, name FROM users WHERE lower(email) = $1', [email.trim().toLowerCase()]);
  } else {
    throw badRequest('Validation failed', { userId: 'userId or email is required' });
  }
  const { rows } = await lookup;
  if (rows.length === 0) throw notFound('User not found');
  const user = rows[0];

  const result = await pool.query(
    `INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)
     ON CONFLICT DO NOTHING`,
    [project.id, user.id],
  );
  if (result.rowCount === 0) throw conflict('User is already a member of this project');
  res.status(201).json({ member: { ...user, role: 'member' } });
});

// --- Tasks ------------------------------------------------------------------

router.post('/:projectId/tasks', async (req, res) => {
  const project = await loadProject(req);
  const fields = validateTask(requireBody(req), { partial: false });
  await checkAssignee(project.id, fields.assignee_id);

  const { rows } = await pool.query(
    `INSERT INTO tasks (project_id, title, status, due_date, assignee_id, created_by)
     VALUES ($1, $2, COALESCE($3, 'todo'), $4, $5, $6)
     RETURNING ${TASK_COLUMNS}`,
    [project.id, fields.title, fields.status ?? null, fields.due_date ?? null, fields.assignee_id ?? null, req.user.id],
  );
  res.status(201).location(`/projects/${project.id}/tasks/${rows[0].id}`).json({ task: toTask(rows[0]) });
});

router.get('/:projectId/tasks', async (req, res) => {
  const project = await loadProject(req);
  const { status, page = '1', limit = String(DEFAULT_LIMIT) } = req.query;

  const errors = {};
  let statuses = null;
  if (status !== undefined) {
    // Accept ?status=todo, ?status=todo,done and ?status=todo&status=done.
    statuses = [].concat(status).flatMap((s) => String(s).split(',')).map((s) => s.trim());
    if (statuses.length === 0 || !statuses.every((s) => TASK_STATUSES.includes(s))) {
      errors.status = `status must be one or more of ${TASK_STATUSES.join(', ')}`;
    }
  }
  const pageNum = typeof page === 'string' && /^[1-9]\d{0,8}$/.test(page) ? Number(page) : NaN;
  if (!pageNum) errors.page = 'page must be a positive integer';
  const limitNum = typeof limit === 'string' && /^[1-9]\d{0,2}$/.test(limit) ? Number(limit) : NaN;
  if (!limitNum || limitNum > MAX_LIMIT) errors.limit = `limit must be an integer between 1 and ${MAX_LIMIT}`;
  check(errors);

  const params = [project.id];
  let where = 'project_id = $1';
  if (statuses) {
    params.push(statuses);
    where += ` AND status = ANY($${params.length})`;
  }

  const [countResult, dataResult] = await Promise.all([
    pool.query(`SELECT count(*)::int AS total FROM tasks WHERE ${where}`, params),
    pool.query(
      `SELECT ${TASK_COLUMNS} FROM tasks WHERE ${where}
       ORDER BY id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limitNum, (pageNum - 1) * limitNum],
    ),
  ]);
  const total = countResult.rows[0].total;

  res.json({
    data: dataResult.rows.map(toTask),
    pagination: { page: pageNum, limit: limitNum, total, totalPages: Math.ceil(total / limitNum) },
  });
});

router.get('/:projectId/tasks/:taskId', async (req, res) => {
  const project = await loadProject(req);
  const taskId = parseId(req.params.taskId, 'task id');
  const { rows } = await pool.query(
    `SELECT ${TASK_COLUMNS} FROM tasks WHERE id = $1 AND project_id = $2`,
    [taskId, project.id],
  );
  if (rows.length === 0) throw notFound('Task not found');
  res.json({ task: toTask(rows[0]) });
});

router.patch('/:projectId/tasks/:taskId', async (req, res) => {
  const project = await loadProject(req);
  const taskId = parseId(req.params.taskId, 'task id');
  const fields = validateTask(requireBody(req), { partial: true });
  const columns = Object.keys(fields);
  if (columns.length === 0) throw badRequest('No updatable fields provided');
  await checkAssignee(project.id, fields.assignee_id);

  // Column names come from validateTask's fixed whitelist, never from input.
  const sets = columns.map((col, i) => `${col} = $${i + 3}`);
  const { rows } = await pool.query(
    `UPDATE tasks SET ${sets.join(', ')}, updated_at = now()
     WHERE id = $1 AND project_id = $2
     RETURNING ${TASK_COLUMNS}`,
    [taskId, project.id, ...columns.map((col) => fields[col])],
  );
  if (rows.length === 0) throw notFound('Task not found');
  res.json({ task: toTask(rows[0]) });
});

router.delete('/:projectId/tasks/:taskId', async (req, res) => {
  const project = await loadProject(req);
  const taskId = parseId(req.params.taskId, 'task id');
  const { rowCount } = await pool.query('DELETE FROM tasks WHERE id = $1 AND project_id = $2', [taskId, project.id]);
  if (rowCount === 0) throw notFound('Task not found');
  res.status(204).end();
});

module.exports = router;
