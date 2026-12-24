const user = (row) => ({
  id: row.id,
  email: row.email,
  name: row.name,
  createdAt: row.created_at,
});

const project = (row) => ({
  id: row.id,
  name: row.name,
  description: row.description,
  ownerId: row.owner_id,
  createdAt: row.created_at,
});

const member = (row) => ({
  id: row.id,
  email: row.email,
  name: row.name,
  role: row.role,
  addedAt: row.added_at,
});

const task = (row) => ({
  id: row.id,
  projectId: row.project_id,
  title: row.title,
  description: row.description,
  status: row.status,
  dueDate: row.due_date,
  assigneeId: row.assignee_id,
  createdBy: row.created_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

module.exports = { user, project, member, task };
