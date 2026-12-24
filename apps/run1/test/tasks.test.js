const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { app, db, request, migrate, resetDb, signup, createProject, addMember, createTask } = require('./helpers');

describe('tasks', () => {
  let alice; // project owner
  let bob; // project member
  let eve; // outsider
  let project;
  let base;

  before(migrate);
  beforeEach(async () => {
    await resetDb();
    alice = await signup({ name: 'Alice' });
    bob = await signup({ name: 'Bob' });
    eve = await signup({ name: 'Eve' });
    project = await createProject(alice, { name: 'Tracker' });
    await addMember(alice, project.id, bob);
    base = `/projects/${project.id}/tasks`;
  });
  after(() => db.pool.end());

  describe('POST /projects/:id/tasks', () => {
    it('creates a task with all fields', async () => {
      const res = await request(app).post(base).set(alice.auth).send({
        title: ' Write docs ',
        description: 'API reference',
        dueDate: '2027-02-28',
        status: 'in_progress',
        assigneeId: bob.user.id,
      });
      assert.equal(res.status, 201);
      const { task } = res.body;
      assert.equal(task.title, 'Write docs');
      assert.equal(task.description, 'API reference');
      assert.equal(task.dueDate, '2027-02-28');
      assert.equal(task.status, 'in_progress');
      assert.equal(task.assigneeId, bob.user.id);
      assert.equal(task.projectId, project.id);
      assert.equal(task.createdBy, alice.user.id);
      assert.ok(task.createdAt);
      assert.ok(task.updatedAt);
    });

    it('applies defaults for optional fields', async () => {
      const task = await createTask(alice, project.id, { title: 'Minimal' });
      assert.equal(task.status, 'todo');
      assert.equal(task.dueDate, null);
      assert.equal(task.assigneeId, null);
      assert.equal(task.description, null);
    });

    it('lets any project member create tasks', async () => {
      const task = await createTask(bob, project.id, { title: 'By Bob', assigneeId: alice.user.id });
      assert.equal(task.createdBy, bob.user.id);
      assert.equal(task.assigneeId, alice.user.id);
    });

    it('returns 404 for outsiders and unknown projects', async () => {
      let res = await request(app).post(base).set(eve.auth).send({ title: 'Sneaky' });
      assert.equal(res.status, 404);
      res = await request(app).post('/projects/999999/tasks').set(alice.auth).send({ title: 'x' });
      assert.equal(res.status, 404);
      const { rows } = await db.query('SELECT count(*)::int AS n FROM tasks');
      assert.equal(rows[0].n, 0);
    });

    it('requires a non-empty title', async () => {
      for (const body of [{}, { title: '' }, { title: '   ' }, { title: 123 }, { title: 'x'.repeat(201) }]) {
        const res = await request(app).post(base).set(alice.auth).send(body);
        assert.equal(res.status, 400, JSON.stringify(body));
        assert.ok(res.body.details.title);
      }
    });

    it('rejects invalid statuses', async () => {
      const res = await request(app).post(base).set(alice.auth).send({ title: 'x', status: 'blocked' });
      assert.equal(res.status, 400);
      assert.match(res.body.details.status, /todo, in_progress, done/);
    });

    it('rejects invalid due dates', async () => {
      for (const dueDate of ['2027-02-30', '2027-13-01', '27-01-01', '2027/01/01', 'tomorrow', 20270101, '2027-01-01T00:00:00Z']) {
        const res = await request(app).post(base).set(alice.auth).send({ title: 'x', dueDate });
        assert.equal(res.status, 400, String(dueDate));
        assert.ok(res.body.details.dueDate);
      }
    });

    it('accepts leap days', async () => {
      const task = await createTask(alice, project.id, { title: 'Leap', dueDate: '2028-02-29' });
      assert.equal(task.dueDate, '2028-02-29');
    });

    it('requires the assignee to be a project member', async () => {
      let res = await request(app).post(base).set(alice.auth).send({ title: 'x', assigneeId: eve.user.id });
      assert.equal(res.status, 400);
      assert.match(res.body.details.assigneeId, /member/);

      res = await request(app).post(base).set(alice.auth).send({ title: 'x', assigneeId: 999999 });
      assert.equal(res.status, 400);

      res = await request(app).post(base).set(alice.auth).send({ title: 'x', assigneeId: 'bob' });
      assert.equal(res.status, 400);
      assert.equal(res.body.details.assigneeId, 'must be a positive integer');
    });
  });

  describe('GET /projects/:id/tasks', () => {
    async function seed() {
      const statuses = ['todo', 'in_progress', 'done', 'todo', 'done', 'todo', 'in_progress'];
      const tasks = [];
      for (const [i, status] of statuses.entries()) {
        tasks.push(await createTask(alice, project.id, { title: `Task ${i + 1}`, status }));
      }
      return tasks;
    }

    it('lists tasks with default pagination', async () => {
      const tasks = await seed();
      const res = await request(app).get(base).set(bob.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data.map((t) => t.id), tasks.map((t) => t.id));
      assert.deepEqual(res.body.pagination, { page: 1, limit: 20, total: 7, totalPages: 1 });
    });

    it('returns an empty page for a project without tasks', async () => {
      const res = await request(app).get(base).set(alice.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, { data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } });
    });

    it('only returns tasks from the requested project', async () => {
      await seed();
      const other = await createProject(alice, { name: 'Other' });
      const otherTask = await createTask(alice, other.id, { title: 'Elsewhere' });
      const res = await request(app).get(`/projects/${other.id}/tasks`).set(alice.auth);
      assert.deepEqual(res.body.data.map((t) => t.id), [otherTask.id]);
      assert.equal(res.body.pagination.total, 1);
    });

    it('filters by a single status', async () => {
      await seed();
      const res = await request(app).get(base).query({ status: 'todo' }).set(alice.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data.map((t) => t.title), ['Task 1', 'Task 4', 'Task 6']);
      assert.ok(res.body.data.every((t) => t.status === 'todo'));
      assert.equal(res.body.pagination.total, 3);
    });

    it('filters by multiple comma-separated statuses', async () => {
      await seed();
      const res = await request(app).get(base).query({ status: 'done,in_progress' }).set(alice.auth);
      assert.deepEqual(res.body.data.map((t) => t.title), ['Task 2', 'Task 3', 'Task 5', 'Task 7']);
      assert.equal(res.body.pagination.total, 4);
    });

    it('rejects unknown status filters', async () => {
      let res = await request(app).get(base).query({ status: 'todo,archived' }).set(alice.auth);
      assert.equal(res.status, 400);
      assert.ok(res.body.details.status);
      res = await request(app).get(`${base}?status=todo&status=done`).set(alice.auth);
      assert.equal(res.status, 400);
    });

    it('paginates with page and limit', async () => {
      const tasks = await seed();
      const pages = [];
      for (const page of [1, 2, 3]) {
        const res = await request(app).get(base).query({ page, limit: 3 }).set(alice.auth);
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.pagination, { page, limit: 3, total: 7, totalPages: 3 });
        pages.push(res.body.data.map((t) => t.id));
      }
      assert.deepEqual(pages, [
        tasks.slice(0, 3).map((t) => t.id),
        tasks.slice(3, 6).map((t) => t.id),
        tasks.slice(6).map((t) => t.id),
      ]);
    });

    it('returns an empty page past the end', async () => {
      await seed();
      const res = await request(app).get(base).query({ page: 5, limit: 3 }).set(alice.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data, []);
      assert.equal(res.body.pagination.total, 7);
    });

    it('combines status filter and pagination', async () => {
      await seed();
      const res = await request(app).get(base).query({ status: 'todo', page: 2, limit: 2 }).set(alice.auth);
      assert.deepEqual(res.body.data.map((t) => t.title), ['Task 6']);
      assert.deepEqual(res.body.pagination, { page: 2, limit: 2, total: 3, totalPages: 2 });
    });

    it('validates pagination parameters', async () => {
      for (const query of [{ page: 0 }, { page: -1 }, { page: 'abc' }, { page: '1.5' }, { limit: 0 }, { limit: 101 }, { limit: 'ten' }]) {
        const res = await request(app).get(base).query(query).set(alice.auth);
        assert.equal(res.status, 400, JSON.stringify(query));
        assert.ok(res.body.details);
      }
    });

    it('accepts the maximum limit', async () => {
      await seed();
      const res = await request(app).get(base).query({ limit: 100 }).set(alice.auth);
      assert.equal(res.status, 200);
      assert.equal(res.body.data.length, 7);
    });

    it('is not visible to outsiders', async () => {
      await seed();
      const res = await request(app).get(base).set(eve.auth);
      assert.equal(res.status, 404);
    });
  });

  describe('single task routes', () => {
    let task;
    beforeEach(async () => {
      task = await createTask(alice, project.id, { title: 'Original', dueDate: '2027-01-15' });
    });

    it('GET returns the task', async () => {
      const res = await request(app).get(`${base}/${task.id}`).set(bob.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.task, task);
    });

    it('GET returns 404 for a task in a different project', async () => {
      const other = await createProject(alice, { name: 'Other' });
      const res = await request(app).get(`/projects/${other.id}/tasks/${task.id}`).set(alice.auth);
      assert.equal(res.status, 404);
      assert.equal(res.body.error, 'Task not found');
    });

    it('GET returns 404 for unknown/invalid ids and outsiders', async () => {
      assert.equal((await request(app).get(`${base}/999999`).set(alice.auth)).status, 404);
      assert.equal((await request(app).get(`${base}/abc`).set(alice.auth)).status, 404);
      assert.equal((await request(app).get(`${base}/${task.id}`).set(eve.auth)).status, 404);
    });

    it('PATCH updates the given fields only', async () => {
      const res = await request(app)
        .patch(`${base}/${task.id}`)
        .set(bob.auth)
        .send({ status: 'done', assigneeId: bob.user.id });
      assert.equal(res.status, 200);
      assert.equal(res.body.task.status, 'done');
      assert.equal(res.body.task.assigneeId, bob.user.id);
      assert.equal(res.body.task.title, 'Original');
      assert.equal(res.body.task.dueDate, '2027-01-15');
      assert.ok(new Date(res.body.task.updatedAt) >= new Date(task.updatedAt));
    });

    it('PATCH can clear nullable fields', async () => {
      await request(app).patch(`${base}/${task.id}`).set(alice.auth).send({ assigneeId: bob.user.id }).expect(200);
      const res = await request(app)
        .patch(`${base}/${task.id}`)
        .set(alice.auth)
        .send({ assigneeId: null, dueDate: null, description: null });
      assert.equal(res.status, 200);
      assert.equal(res.body.task.assigneeId, null);
      assert.equal(res.body.task.dueDate, null);
      assert.equal(res.body.task.description, null);
    });

    it('PATCH validates input', async () => {
      const cases = [
        [{}, null],
        [{ title: '' }, 'title'],
        [{ title: null }, 'title'],
        [{ status: 'nope' }, 'status'],
        [{ status: null }, 'status'],
        [{ dueDate: '2027-02-31' }, 'dueDate'],
        [{ assigneeId: -3 }, 'assigneeId'],
        [{ assigneeId: eve.user.id }, 'assigneeId'],
      ];
      for (const [body, field] of cases) {
        const res = await request(app).patch(`${base}/${task.id}`).set(alice.auth).send(body);
        assert.equal(res.status, 400, JSON.stringify(body));
        if (field) assert.ok(res.body.details[field], JSON.stringify(body));
      }
      const unchanged = await request(app).get(`${base}/${task.id}`).set(alice.auth);
      assert.deepEqual(unchanged.body.task, task);
    });

    it('PATCH is not allowed for outsiders', async () => {
      const res = await request(app).patch(`${base}/${task.id}`).set(eve.auth).send({ status: 'done' });
      assert.equal(res.status, 404);
    });

    it('DELETE removes the task', async () => {
      const res = await request(app).delete(`${base}/${task.id}`).set(bob.auth);
      assert.equal(res.status, 204);
      assert.equal((await request(app).get(`${base}/${task.id}`).set(alice.auth)).status, 404);
      assert.equal((await request(app).delete(`${base}/${task.id}`).set(alice.auth)).status, 404);
    });

    it('DELETE is not allowed for outsiders', async () => {
      const res = await request(app).delete(`${base}/${task.id}`).set(eve.auth);
      assert.equal(res.status, 404);
      assert.equal((await request(app).get(`${base}/${task.id}`).set(alice.auth)).status, 200);
    });
  });
});
