const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

describe('tasks', () => {
  before(h.setupDatabase);
  beforeEach(h.resetDatabase);
  after(h.closeDatabase);

  async function ownerWithProject() {
    const owner = await h.createUser();
    const project = await h.createProject(owner);
    return { owner, project, url: `/projects/${project.id}/tasks` };
  }

  describe('POST /projects/:id/tasks', () => {
    it('creates a task with all fields', async () => {
      const { owner, project, url } = await ownerWithProject();
      const member = await h.createUser();
      await h.addMember(owner, project.id, member);

      const res = await h
        .api(owner)
        .post(url)
        .send({
          title: ' Write docs ',
          description: 'README',
          dueDate: '2027-01-15',
          status: 'in_progress',
          assigneeId: member.id,
        })
        .expect(201);

      const { task } = res.body;
      assert.equal(task.title, 'Write docs');
      assert.equal(task.description, 'README');
      assert.equal(task.dueDate, '2027-01-15');
      assert.equal(task.status, 'in_progress');
      assert.equal(task.assigneeId, member.id);
      assert.equal(task.projectId, project.id);
      assert.equal(task.createdBy, owner.id);
      assert.ok(task.createdAt && task.updatedAt);
    });

    it('applies defaults for optional fields', async () => {
      const { owner, url } = await ownerWithProject();
      const res = await h.api(owner).post(url).send({ title: 'Minimal' }).expect(201);
      assert.equal(res.body.task.status, 'todo');
      assert.equal(res.body.task.dueDate, null);
      assert.equal(res.body.task.assigneeId, null);
      assert.equal(res.body.task.description, null);
    });

    it('lets a project member create tasks', async () => {
      const { owner, project, url } = await ownerWithProject();
      const member = await h.createUser();
      await h.addMember(owner, project.id, member);
      const res = await h.api(member).post(url).send({ title: 'By member', assigneeId: owner.id }).expect(201);
      assert.equal(res.body.task.createdBy, member.id);
    });

    it('returns 404 for non-members and missing projects', async () => {
      const { url } = await ownerWithProject();
      const outsider = await h.createUser();
      await h.api(outsider).post(url).send({ title: 'Nope' }).expect(404);
      await h.api(outsider).post('/projects/424242/tasks').send({ title: 'Nope' }).expect(404);
      const { rows } = await h.db.query('SELECT count(*)::int AS n FROM tasks');
      assert.equal(rows[0].n, 0);
    });

    it('rejects an assignee who is not a project member', async () => {
      const { owner, url } = await ownerWithProject();
      const outsider = await h.createUser();
      const res = await h.api(owner).post(url).send({ title: 'T', assigneeId: outsider.id }).expect(400);
      assert.match(res.body.error, /member of the project/);
      await h.api(owner).post(url).send({ title: 'T', assigneeId: 999999 }).expect(400);
    });

    const invalid = [
      ['missing title', {}, /title is required/],
      ['blank title', { title: '  ' }, /title is required/],
      ['non-string title', { title: 1 }, /title must be a string/],
      ['overlong title', { title: 'x'.repeat(201) }, /at most 200/],
      ['bad status', { title: 'T', status: 'blocked' }, /status must be one of/],
      ['badly formatted dueDate', { title: 'T', dueDate: '15/01/2027' }, /YYYY-MM-DD/],
      ['impossible dueDate', { title: 'T', dueDate: '2027-02-30' }, /valid calendar date/],
      ['timestamp dueDate', { title: 'T', dueDate: '2027-01-15T10:00:00Z' }, /YYYY-MM-DD/],
      ['numeric dueDate', { title: 'T', dueDate: 20270115 }, /YYYY-MM-DD/],
      ['string assigneeId', { title: 'T', assigneeId: '1' }, /positive integer/],
      ['zero assigneeId', { title: 'T', assigneeId: 0 }, /positive integer/],
      ['fractional assigneeId', { title: 'T', assigneeId: 1.5 }, /positive integer/],
    ];
    for (const [label, body, message] of invalid) {
      it(`rejects ${label}`, async () => {
        const { owner, url } = await ownerWithProject();
        const res = await h.api(owner).post(url).send(body).expect(400);
        assert.match(res.body.error, message);
      });
    }

    it('accepts a leap-day due date', async () => {
      const { owner, url } = await ownerWithProject();
      const res = await h.api(owner).post(url).send({ title: 'T', dueDate: '2028-02-29' }).expect(201);
      assert.equal(res.body.task.dueDate, '2028-02-29');
    });
  });

  describe('GET /projects/:id/tasks', () => {
    async function seed() {
      const ctx = await ownerWithProject();
      const statuses = ['todo', 'in_progress', 'done', 'todo', 'done', 'todo', 'in_progress', 'todo'];
      ctx.tasks = [];
      for (const [i, status] of statuses.entries()) {
        ctx.tasks.push(await h.createTask(ctx.owner, ctx.project.id, { title: `T${i + 1}`, status }));
      }
      return ctx;
    }

    it('lists all tasks in creation order with default pagination', async () => {
      const { owner, url, tasks } = await seed();
      const res = await h.api(owner).get(url).expect(200);
      assert.deepEqual(res.body.data.map((t) => t.id), tasks.map((t) => t.id));
      assert.deepEqual(res.body.pagination, { page: 1, limit: 20, total: 8, totalPages: 1 });
    });

    it('only lists tasks from the requested project', async () => {
      const { owner, url } = await seed();
      const other = await h.createProject(owner, { name: 'Other' });
      await h.createTask(owner, other.id, { title: 'Elsewhere' });
      const res = await h.api(owner).get(url).expect(200);
      assert.equal(res.body.pagination.total, 8);
      assert.ok(res.body.data.every((t) => t.title !== 'Elsewhere'));
    });

    it('filters by a single status', async () => {
      const { owner, url } = await seed();
      const res = await h.api(owner).get(`${url}?status=todo`).expect(200);
      assert.deepEqual(res.body.data.map((t) => t.title), ['T1', 'T4', 'T6', 'T8']);
      assert.equal(res.body.pagination.total, 4);
    });

    it('filters by multiple comma-separated statuses', async () => {
      const { owner, url } = await seed();
      const res = await h.api(owner).get(`${url}?status=done,in_progress`).expect(200);
      assert.deepEqual(res.body.data.map((t) => t.title), ['T2', 'T3', 'T5', 'T7']);
    });

    it('filters by repeated status params', async () => {
      const { owner, url } = await seed();
      const res = await h.api(owner).get(`${url}?status=done&status=in_progress`).expect(200);
      assert.equal(res.body.pagination.total, 4);
    });

    it('returns an empty page when no tasks match', async () => {
      const { owner, project, url } = await ownerWithProject();
      await h.createTask(owner, project.id, { status: 'todo' });
      const res = await h.api(owner).get(`${url}?status=done`).expect(200);
      assert.deepEqual(res.body.data, []);
      assert.deepEqual(res.body.pagination, { page: 1, limit: 20, total: 0, totalPages: 0 });
    });

    it('rejects an unknown status filter', async () => {
      const { owner, url } = await seed();
      const res = await h.api(owner).get(`${url}?status=todo,blocked`).expect(400);
      assert.match(res.body.error, /status must be one of/);
    });

    it('paginates with page and limit', async () => {
      const { owner, url, tasks } = await seed();
      const page1 = await h.api(owner).get(`${url}?limit=3&page=1`).expect(200);
      const page2 = await h.api(owner).get(`${url}?limit=3&page=2`).expect(200);
      const page3 = await h.api(owner).get(`${url}?limit=3&page=3`).expect(200);
      const page4 = await h.api(owner).get(`${url}?limit=3&page=4`).expect(200);

      assert.deepEqual(page1.body.data.map((t) => t.id), tasks.slice(0, 3).map((t) => t.id));
      assert.deepEqual(page2.body.data.map((t) => t.id), tasks.slice(3, 6).map((t) => t.id));
      assert.deepEqual(page3.body.data.map((t) => t.id), tasks.slice(6).map((t) => t.id));
      assert.deepEqual(page4.body.data, []);
      assert.deepEqual(page2.body.pagination, { page: 2, limit: 3, total: 8, totalPages: 3 });
    });

    it('combines status filter with pagination', async () => {
      const { owner, url } = await seed();
      const res = await h.api(owner).get(`${url}?status=todo&limit=3&page=2`).expect(200);
      assert.deepEqual(res.body.data.map((t) => t.title), ['T8']);
      assert.deepEqual(res.body.pagination, { page: 2, limit: 3, total: 4, totalPages: 2 });
    });

    it('accepts the maximum limit', async () => {
      const { owner, url } = await seed();
      const res = await h.api(owner).get(`${url}?limit=100`).expect(200);
      assert.equal(res.body.pagination.limit, 100);
    });

    for (const qs of ['page=0', 'page=-1', 'page=abc', 'page=1.5', 'limit=0', 'limit=101', 'limit=x', 'page=1&page=2']) {
      it(`rejects invalid pagination: ${qs}`, async () => {
        const { owner, url } = await ownerWithProject();
        await h.api(owner).get(`${url}?${qs}`).expect(400);
      });
    }

    it('is visible to members but not outsiders', async () => {
      const { owner, project, url } = await seed();
      const member = await h.createUser();
      const outsider = await h.createUser();
      await h.addMember(owner, project.id, member);
      const res = await h.api(member).get(url).expect(200);
      assert.equal(res.body.pagination.total, 8);
      await h.api(outsider).get(url).expect(404);
    });
  });

  describe('single task routes', () => {
    it('fetches a task by id', async () => {
      const { owner, project, url } = await ownerWithProject();
      const task = await h.createTask(owner, project.id, { title: 'Fetch me' });
      const res = await h.api(owner).get(`${url}/${task.id}`).expect(200);
      assert.equal(res.body.task.title, 'Fetch me');
    });

    it('does not expose a task through a different project', async () => {
      const { owner, project } = await ownerWithProject();
      const other = await h.createProject(owner, { name: 'Other' });
      const task = await h.createTask(owner, project.id);
      await h.api(owner).get(`/projects/${other.id}/tasks/${task.id}`).expect(404);
      await h.api(owner).patch(`/projects/${other.id}/tasks/${task.id}`).send({ status: 'done' }).expect(404);
      await h.api(owner).delete(`/projects/${other.id}/tasks/${task.id}`).expect(404);
    });

    it('returns 404 for missing or malformed task ids', async () => {
      const { owner, url } = await ownerWithProject();
      await h.api(owner).get(`${url}/999999`).expect(404);
      await h.api(owner).get(`${url}/abc`).expect(404);
    });

    it('updates fields with PATCH', async () => {
      const { owner, project, url } = await ownerWithProject();
      const member = await h.createUser();
      await h.addMember(owner, project.id, member);
      const task = await h.createTask(owner, project.id, { title: 'Old', dueDate: '2027-01-01' });

      const res = await h
        .api(member)
        .patch(`${url}/${task.id}`)
        .send({ title: 'New', status: 'done', assigneeId: member.id, dueDate: '2027-03-01' })
        .expect(200);
      assert.equal(res.body.task.title, 'New');
      assert.equal(res.body.task.status, 'done');
      assert.equal(res.body.task.assigneeId, member.id);
      assert.equal(res.body.task.dueDate, '2027-03-01');
      assert.ok(new Date(res.body.task.updatedAt) >= new Date(task.updatedAt));
    });

    it('leaves unspecified fields untouched and allows clearing nullable fields', async () => {
      const { owner, project, url } = await ownerWithProject();
      const task = await h.createTask(owner, project.id, {
        title: 'Keep',
        description: 'desc',
        dueDate: '2027-01-01',
        assigneeId: owner.id,
      });
      const res = await h
        .api(owner)
        .patch(`${url}/${task.id}`)
        .send({ dueDate: null, assigneeId: null, description: null })
        .expect(200);
      assert.equal(res.body.task.title, 'Keep');
      assert.equal(res.body.task.status, 'todo');
      assert.equal(res.body.task.dueDate, null);
      assert.equal(res.body.task.assigneeId, null);
      assert.equal(res.body.task.description, null);
    });

    it('validates PATCH bodies', async () => {
      const { owner, project, url } = await ownerWithProject();
      const outsider = await h.createUser();
      const task = await h.createTask(owner, project.id);
      const taskUrl = `${url}/${task.id}`;
      await h.api(owner).patch(taskUrl).send({}).expect(400);
      await h.api(owner).patch(taskUrl).send({ title: '' }).expect(400);
      await h.api(owner).patch(taskUrl).send({ title: null }).expect(400);
      await h.api(owner).patch(taskUrl).send({ status: null }).expect(400);
      await h.api(owner).patch(taskUrl).send({ status: 'nope' }).expect(400);
      await h.api(owner).patch(taskUrl).send({ dueDate: '2027-13-01' }).expect(400);
      await h.api(owner).patch(taskUrl).send({ assigneeId: outsider.id }).expect(400);

      const res = await h.api(owner).get(taskUrl).expect(200);
      assert.deepEqual(res.body.task, task);
    });

    it('deletes a task', async () => {
      const { owner, project, url } = await ownerWithProject();
      const task = await h.createTask(owner, project.id);
      await h.api(owner).delete(`${url}/${task.id}`).expect(204);
      await h.api(owner).get(`${url}/${task.id}`).expect(404);
      await h.api(owner).delete(`${url}/${task.id}`).expect(404);
    });

    it('keeps the task but clears the assignee when the assignee is deleted', async () => {
      const { owner, project, url } = await ownerWithProject();
      const member = await h.createUser();
      await h.addMember(owner, project.id, member);
      const task = await h.createTask(owner, project.id, { assigneeId: member.id });
      await h.db.query('DELETE FROM users WHERE id = $1', [member.id]);
      const res = await h.api(owner).get(`${url}/${task.id}`).expect(200);
      assert.equal(res.body.task.assigneeId, null);
    });
  });
});
