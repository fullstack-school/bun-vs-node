CREATE TABLE tasks (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  title       TEXT NOT NULL CHECK (length(btrim(title)) > 0),
  status      TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
  due_date    DATE,
  assignee_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_by  INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Supports "list a project's tasks, optionally filtered by status, paginated by id".
CREATE INDEX tasks_project_status_id_idx ON tasks (project_id, status, id);
CREATE INDEX tasks_project_id_id_idx ON tasks (project_id, id);
CREATE INDEX tasks_assignee_id_idx ON tasks (assignee_id);
