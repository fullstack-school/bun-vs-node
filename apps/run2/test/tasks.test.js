const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, pool, request, setupDb, resetDb, signup, createProject, addMember, createTask } = require('./helpers');

describe('tasks', () => {
  let alice;
  let bob;
  let mallory;
  let project;

  before(setupDb);
  beforeEach(async () => {
    await resetDb();
    alice = await signup();
    bob = await signup();
    mallory = await signup();
    project = await createProject(alice, { name: 'Tracker' });
    await addMember(alice, project.id, bob);
  });
  after(() => pool.end());

  const tasksUrl = () => `/projects/${project.id}/tasks`;

  describe('POST /projects/:id/tasks', () => {
    it('creates a task with all fields', async () => {
      const res = await request(app)
        .post(tasksUrl())
        .set(alice.auth)
        .send({ title: ' Write docs ', dueDate: '2027-03-15', status: 'in_progress', assigneeId: bob.user.id });
      assert.equal(res.status, 201);
      const { task } = res.body;
      assert.equal(res.headers.location, `${tasksUrl()}/${task.id}`);
      assert.equal(task.title, 'Write docs');
      assert.equal(task.dueDate, '2027-03-15');
      assert.equal(task.status, 'in_progress');
      assert.equal(task.assigneeId, bob.user.id);
      assert.equal(task.projectId, project.id);
      assert.equal(task.createdBy, alice.user.id);
      assert.ok(!Number.isNaN(Date.parse(task.createdAt)));
    });

    it('defaults status to todo and optional fields to null', async () => {
      const task = await createTask(alice, project.id, { title: 'Minimal' });
      assert.equal(task.status, 'todo');
      assert.equal(task.dueDate, null);
      assert.equal(task.assigneeId, null);
    });

    it('lets members (not just the owner) create tasks', async () => {
      const task = await createTask(bob, project.id, { title: 'By bob', assigneeId: alice.user.id });
      assert.equal(task.createdBy, bob.user.id);
    });

    it('round-trips due dates exactly regardless of time zone', async () => {
      for (const dueDate of ['2027-01-01', '2027-12-31', '2028-02-29']) {
        const task = await createTask(alice, project.id, { title: dueDate, dueDate });
        assert.equal(task.dueDate, dueDate);
        const fetched = await request(app).get(`${tasksUrl()}/${task.id}`).set(alice.auth);
        assert.equal(fetched.body.task.dueDate, dueDate);
      }
    });

    const invalid = [
      ['missing title', {}, 'title'],
      ['blank title', { title: '  ' }, 'title'],
      ['non-string title', { title: 12 }, 'title'],
      ['overlong title', { title: 'x'.repeat(201) }, 'title'],
      ['unknown status', { title: 't', status: 'blocked' }, 'status'],
      ['non-string status', { title: 't', status: 1 }, 'status'],
      ['badly formatted date', { title: 't', dueDate: '15/03/2027' }, 'dueDate'],
      ['impossible date', { title: 't', dueDate: '2027-02-30' }, 'dueDate'],
      ['non-leap Feb 29', { title: 't', dueDate: '2027-02-29' }, 'dueDate'],
      ['datetime instead of date', { title: 't', dueDate: '2027-03-15T10:00:00Z' }, 'dueDate'],
      ['numeric date', { title: 't', dueDate: 20270315 }, 'dueDate'],
      ['string assignee', { title: 't', assigneeId: String(1) }, 'assigneeId'],
      ['negative assignee', { title: 't', assigneeId: -3 }, 'assigneeId'],
      ['huge assignee', { title: 't', assigneeId: 2 ** 40 }, 'assigneeId'],
    ];
    for (const [label, body, field] of invalid) {
      it(`rejects ${label}`, async () => {
        const res = await request(app).post(tasksUrl()).set(alice.auth).send(body);
        assert.equal(res.status, 400);
        assert.ok(res.body.details?.[field], `expected error for ${field}: ${JSON.stringify(res.body)}`);
      });
    }

    it('rejects an assignee who is not a project member', async () => {
      const res = await request(app).post(tasksUrl()).set(alice.auth).send({ title: 't', assigneeId: mallory.user.id });
      assert.equal(res.status, 400);
      assert.equal(res.body.details.assigneeId, 'assignee must be a member of the project');
    });

    it('rejects an assignee that does not exist', async () => {
      const res = await request(app).post(tasksUrl()).set(alice.auth).send({ title: 't', assigneeId: 999999 });
      assert.equal(res.status, 400);
    });

    it('returns 404 for non-members and does not create the task', async () => {
      const res = await request(app).post(tasksUrl()).set(mallory.auth).send({ title: 'sneaky' });
      assert.equal(res.status, 404);
      const { rows } = await pool.query('SELECT count(*)::int AS n FROM tasks');
      assert.equal(rows[0].n, 0);
    });

    it('requires authentication', async () => {
      const res = await request(app).post(tasksUrl()).send({ title: 't' });
      assert.equal(res.status, 401);
    });
  });

  describe('GET /projects/:id/tasks', () => {
    async function seed(n, statusFor = () => 'todo') {
      const tasks = [];
      for (let i = 1; i <= n; i += 1) {
        tasks.push(await createTask(alice, project.id, { title: `Task ${i}`, status: statusFor(i) }));
      }
      return tasks;
    }

    it('lists tasks with default pagination', async () => {
      const tasks = await seed(3);
      const res = await request(app).get(tasksUrl()).set(bob.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data.map((t) => t.id), tasks.map((t) => t.id));
      assert.deepEqual(res.body.pagination, { page: 1, limit: 20, total: 3, totalPages: 1 });
    });

    it('returns an empty page for a project with no tasks', async () => {
      const res = await request(app).get(tasksUrl()).set(alice.auth);
      assert.deepEqual(res.body, { data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } });
    });

    it('paginates with page and limit, covering every task exactly once', async () => {
      const tasks = await seed(7);
      const seen = [];
      for (let page = 1; page <= 3; page += 1) {
        const res = await request(app).get(tasksUrl()).query({ page, limit: 3 }).set(alice.auth);
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.pagination, { page, limit: 3, total: 7, totalPages: 3 });
        assert.equal(res.body.data.length, page < 3 ? 3 : 1);
        seen.push(...res.body.data.map((t) => t.id));
      }
      assert.deepEqual(seen, tasks.map((t) => t.id));
    });

    it('returns an empty page past the end', async () => {
      await seed(2);
      const res = await request(app).get(tasksUrl()).query({ page: 5, limit: 2 }).set(alice.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data, []);
      assert.equal(res.body.pagination.total, 2);
    });

    it('filters by status', async () => {
      const statuses = ['todo', 'in_progress', 'done'];
      const tasks = await seed(9, (i) => statuses[i % 3]);
      const res = await request(app).get(tasksUrl()).query({ status: 'done' }).set(alice.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data.map((t) => t.id), tasks.filter((t) => t.status === 'done').map((t) => t.id));
      assert.ok(res.body.data.every((t) => t.status === 'done'));
      assert.equal(res.body.pagination.total, 3);
    });

    it('filters by multiple statuses (comma-separated or repeated)', async () => {
      const statuses = ['todo', 'in_progress', 'done'];
      await seed(9, (i) => statuses[i % 3]);
      const comma = await request(app).get(`${tasksUrl()}?status=todo,done`).set(alice.auth);
      const repeated = await request(app).get(`${tasksUrl()}?status=todo&status=done`).set(alice.auth);
      assert.equal(comma.body.pagination.total, 6);
      assert.deepEqual(comma.body, repeated.body);
      assert.ok(comma.body.data.every((t) => t.status !== 'in_progress'));
    });

    it('combines the status filter with pagination', async () => {
      const tasks = await seed(10, (i) => (i % 2 ? 'done' : 'todo'));
      const done = tasks.filter((t) => t.status === 'done').map((t) => t.id);
      const res = await request(app).get(tasksUrl()).query({ status: 'done', page: 2, limit: 2 }).set(alice.auth);
      assert.deepEqual(res.body.data.map((t) => t.id), done.slice(2, 4));
      assert.deepEqual(res.body.pagination, { page: 2, limit: 2, total: 5, totalPages: 3 });
    });

    it('accepts the maximum limit of 100', async () => {
      const res = await request(app).get(tasksUrl()).query({ limit: 100 }).set(alice.auth);
      assert.equal(res.status, 200);
      assert.equal(res.body.pagination.limit, 100);
    });

    const badQueries = [
      [{ status: 'blocked' }, 'status'],
      [{ status: '' }, 'status'],
      [{ status: 'todo,nope' }, 'status'],
      [{ page: '0' }, 'page'],
      [{ page: '-1' }, 'page'],
      [{ page: 'abc' }, 'page'],
      [{ page: '1.5' }, 'page'],
      [{ limit: '0' }, 'limit'],
      [{ limit: '101' }, 'limit'],
      [{ limit: 'ten' }, 'limit'],
    ];
    for (const [query, field] of badQueries) {
      it(`rejects ${JSON.stringify(query)}`, async () => {
        const res = await request(app).get(tasksUrl()).query(query).set(alice.auth);
        assert.equal(res.status, 400);
        assert.ok(res.body.details[field]);
      });
    }

    it('does not leak tasks from other projects', async () => {
      await createTask(alice, project.id, { title: 'Mine' });
      const other = await createProject(mallory, { name: 'Other' });
      await createTask(mallory, other.id, { title: 'Theirs' });
      const res = await request(app).get(tasksUrl()).set(alice.auth);
      assert.deepEqual(res.body.data.map((t) => t.title), ['Mine']);
    });

    it('returns 404 to non-members', async () => {
      await seed(1);
      const res = await request(app).get(tasksUrl()).set(mallory.auth);
      assert.equal(res.status, 404);
      assert.equal(res.body.data, undefined);
    });
  });

  describe('single task routes', () => {
    let task;
    beforeEach(async () => {
      task = await createTask(alice, project.id, { title: 'Original', dueDate: '2027-05-01' });
    });
    const taskUrl = () => `${tasksUrl()}/${task.id}`;

    it('GET returns the task', async () => {
      const res = await request(app).get(taskUrl()).set(bob.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.task, task);
    });

    it('GET returns 404 for a task in a different project', async () => {
      const other = await createProject(alice, { name: 'Other' });
      const res = await request(app).get(`/projects/${other.id}/tasks/${task.id}`).set(alice.auth);
      assert.equal(res.status, 404);
    });

    it('PATCH updates provided fields only', async () => {
      const res = await request(app).patch(taskUrl()).set(bob.auth).send({ status: 'done', assigneeId: bob.user.id });
      assert.equal(res.status, 200);
      assert.equal(res.body.task.status, 'done');
      assert.equal(res.body.task.assigneeId, bob.user.id);
      assert.equal(res.body.task.title, 'Original');
      assert.equal(res.body.task.dueDate, '2027-05-01');
      assert.ok(Date.parse(res.body.task.updatedAt) >= Date.parse(task.updatedAt));
    });

    it('PATCH can clear nullable fields', async () => {
      await request(app).patch(taskUrl()).set(alice.auth).send({ assigneeId: bob.user.id });
      const res = await request(app).patch(taskUrl()).set(alice.auth).send({ assigneeId: null, dueDate: null });
      assert.equal(res.status, 200);
      assert.equal(res.body.task.assigneeId, null);
      assert.equal(res.body.task.dueDate, null);
    });

    it('PATCH validates input', async () => {
      for (const body of [{}, { title: '' }, { status: 'nope' }, { dueDate: '2027-13-01' }, { assigneeId: mallory.user.id }, { title: null }]) {
        const res = await request(app).patch(taskUrl()).set(alice.auth).send(body);
        assert.equal(res.status, 400, JSON.stringify(body));
      }
      const fetched = await request(app).get(taskUrl()).set(alice.auth);
      assert.deepEqual(fetched.body.task, task);
    });

    it('PATCH ignores unknown fields such as projectId', async () => {
      const other = await createProject(alice, { name: 'Other' });
      const res = await request(app).patch(taskUrl()).set(alice.auth).send({ title: 'Moved?', projectId: other.id, created_by: mallory.user.id });
      assert.equal(res.status, 200);
      assert.equal(res.body.task.projectId, project.id);
      assert.equal(res.body.task.createdBy, alice.user.id);
    });

    it('DELETE removes the task', async () => {
      const res = await request(app).delete(taskUrl()).set(bob.auth);
      assert.equal(res.status, 204);
      assert.equal((await request(app).get(taskUrl()).set(alice.auth)).status, 404);
      assert.equal((await request(app).delete(taskUrl()).set(alice.auth)).status, 404);
    });

    it('non-members cannot read, update or delete', async () => {
      assert.equal((await request(app).get(taskUrl()).set(mallory.auth)).status, 404);
      assert.equal((await request(app).patch(taskUrl()).set(mallory.auth).send({ title: 'pwned' })).status, 404);
      assert.equal((await request(app).delete(taskUrl()).set(mallory.auth)).status, 404);
      const fetched = await request(app).get(taskUrl()).set(alice.auth);
      assert.equal(fetched.body.task.title, 'Original');
    });

    it('rejects invalid task ids', async () => {
      const res = await request(app).get(`${tasksUrl()}/abc`).set(alice.auth);
      assert.equal(res.status, 400);
    });
  });
});
