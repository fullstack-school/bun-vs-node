const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { app, db, request, migrate, resetDb, signup, createProject, addMember, createTask } = require('./helpers');

describe('projects', () => {
  let alice;
  let bob;

  before(migrate);
  beforeEach(async () => {
    await resetDb();
    alice = await signup({ name: 'Alice' });
    bob = await signup({ name: 'Bob' });
  });
  after(() => db.pool.end());

  it('requires authentication for every project route', async () => {
    const project = await createProject(alice);
    const routes = [
      ['get', '/projects'],
      ['post', '/projects'],
      ['get', `/projects/${project.id}`],
      ['delete', `/projects/${project.id}`],
      ['get', `/projects/${project.id}/members`],
      ['post', `/projects/${project.id}/members`],
      ['get', `/projects/${project.id}/tasks`],
      ['post', `/projects/${project.id}/tasks`],
    ];
    for (const [method, url] of routes) {
      const res = await request(app)[method](url);
      assert.equal(res.status, 401, `${method.toUpperCase()} ${url}`);
    }
  });

  describe('POST /projects', () => {
    it('creates a project owned by the current user', async () => {
      const res = await request(app)
        .post('/projects')
        .set(alice.auth)
        .send({ name: '  Website relaunch ', description: 'Q3 goals' });
      assert.equal(res.status, 201);
      assert.equal(res.body.project.name, 'Website relaunch');
      assert.equal(res.body.project.description, 'Q3 goals');
      assert.equal(res.body.project.ownerId, alice.user.id);
      assert.equal(typeof res.body.project.id, 'number');
    });

    it('makes the creator a member with the owner role', async () => {
      const project = await createProject(alice);
      const res = await request(app).get(`/projects/${project.id}/members`).set(alice.auth);
      assert.equal(res.status, 200);
      assert.equal(res.body.data.length, 1);
      assert.equal(res.body.data[0].id, alice.user.id);
      assert.equal(res.body.data[0].role, 'owner');
    });

    it('defaults description to null', async () => {
      const project = await createProject(alice, { name: 'No desc' });
      assert.equal(project.description, null);
    });

    it('validates the name', async () => {
      for (const body of [{}, { name: '' }, { name: '   ' }, { name: 5 }, { name: 'x'.repeat(201) }]) {
        const res = await request(app).post('/projects').set(alice.auth).send(body);
        assert.equal(res.status, 400, JSON.stringify(body));
        assert.ok(res.body.details.name);
      }
    });
  });

  describe('GET /projects', () => {
    it('lists only projects the user owns or belongs to', async () => {
      const a1 = await createProject(alice, { name: 'A1' });
      const b1 = await createProject(bob, { name: 'B1' });
      await createProject(bob, { name: 'B2' });
      await addMember(bob, b1.id, alice);

      const res = await request(app).get('/projects').set(alice.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data.map((p) => p.id), [a1.id, b1.id]);
    });

    it('returns an empty list for a new user', async () => {
      const res = await request(app).get('/projects').set(alice.auth);
      assert.deepEqual(res.body.data, []);
    });
  });

  describe('GET /projects/:id', () => {
    it('returns the project to a member', async () => {
      const project = await createProject(alice, { name: 'Mine' });
      const res = await request(app).get(`/projects/${project.id}`).set(alice.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.project, project);
    });

    it('returns 404 to non-members so existence is not leaked', async () => {
      const project = await createProject(alice);
      const res = await request(app).get(`/projects/${project.id}`).set(bob.auth);
      assert.equal(res.status, 404);
      assert.equal(res.body.error, 'Project not found');
    });

    it('returns 404 for unknown or invalid ids', async () => {
      for (const id of ['999999', 'abc', '0', '-1', '1.5', '99999999999999999999']) {
        const res = await request(app).get(`/projects/${id}`).set(alice.auth);
        assert.equal(res.status, 404, id);
      }
    });
  });

  describe('members', () => {
    it('owner can add a member by user id', async () => {
      const project = await createProject(alice);
      const res = await request(app)
        .post(`/projects/${project.id}/members`)
        .set(alice.auth)
        .send({ userId: bob.user.id });
      assert.equal(res.status, 201);
      assert.equal(res.body.member.id, bob.user.id);
      assert.equal(res.body.member.role, 'member');

      const view = await request(app).get(`/projects/${project.id}`).set(bob.auth);
      assert.equal(view.status, 200);
    });

    it('owner can add a member by email (case-insensitive)', async () => {
      const project = await createProject(alice);
      const res = await request(app)
        .post(`/projects/${project.id}/members`)
        .set(alice.auth)
        .send({ email: bob.user.email.toUpperCase() });
      assert.equal(res.status, 201);
      assert.equal(res.body.member.id, bob.user.id);
    });

    it('lists members with roles', async () => {
      const project = await createProject(alice);
      await addMember(alice, project.id, bob);
      const res = await request(app).get(`/projects/${project.id}/members`).set(bob.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(
        res.body.data.map((m) => [m.id, m.role]),
        [[alice.user.id, 'owner'], [bob.user.id, 'member']],
      );
    });

    it('rejects adding an existing member', async () => {
      const project = await createProject(alice);
      await addMember(alice, project.id, bob);
      const res = await request(app)
        .post(`/projects/${project.id}/members`)
        .set(alice.auth)
        .send({ userId: bob.user.id });
      assert.equal(res.status, 409);
    });

    it('rejects unknown users and missing identifiers', async () => {
      const project = await createProject(alice);
      let res = await request(app).post(`/projects/${project.id}/members`).set(alice.auth).send({ userId: 999999 });
      assert.equal(res.status, 400);
      assert.ok(res.body.details.userId);

      res = await request(app).post(`/projects/${project.id}/members`).set(alice.auth).send({ email: 'nobody@example.com' });
      assert.equal(res.status, 400);
      assert.ok(res.body.details.email);

      res = await request(app).post(`/projects/${project.id}/members`).set(alice.auth).send({});
      assert.equal(res.status, 400);

      res = await request(app).post(`/projects/${project.id}/members`).set(alice.auth).send({ userId: '2' });
      assert.equal(res.status, 400);
    });

    it('only the owner can add members', async () => {
      const carol = await signup({ name: 'Carol' });
      const project = await createProject(alice);
      await addMember(alice, project.id, bob);
      const res = await request(app)
        .post(`/projects/${project.id}/members`)
        .set(bob.auth)
        .send({ userId: carol.user.id });
      assert.equal(res.status, 403);
    });

    it('non-members cannot see or modify membership', async () => {
      const project = await createProject(alice);
      let res = await request(app).get(`/projects/${project.id}/members`).set(bob.auth);
      assert.equal(res.status, 404);
      res = await request(app).post(`/projects/${project.id}/members`).set(bob.auth).send({ userId: bob.user.id });
      assert.equal(res.status, 404);
    });

    it('owner can remove a member, which unassigns their tasks and revokes access', async () => {
      const project = await createProject(alice);
      await addMember(alice, project.id, bob);
      const task = await createTask(alice, project.id, { title: 'For Bob', assigneeId: bob.user.id });

      const res = await request(app).delete(`/projects/${project.id}/members/${bob.user.id}`).set(alice.auth);
      assert.equal(res.status, 204);

      const view = await request(app).get(`/projects/${project.id}`).set(bob.auth);
      assert.equal(view.status, 404);
      const t = await request(app).get(`/projects/${project.id}/tasks/${task.id}`).set(alice.auth);
      assert.equal(t.body.task.assigneeId, null);
    });

    it('cannot remove the owner or a non-member', async () => {
      const project = await createProject(alice);
      let res = await request(app).delete(`/projects/${project.id}/members/${alice.user.id}`).set(alice.auth);
      assert.equal(res.status, 400);
      res = await request(app).delete(`/projects/${project.id}/members/${bob.user.id}`).set(alice.auth);
      assert.equal(res.status, 404);
    });

    it('members cannot remove other members', async () => {
      const carol = await signup({ name: 'Carol' });
      const project = await createProject(alice);
      await addMember(alice, project.id, bob);
      await addMember(alice, project.id, carol);
      const res = await request(app).delete(`/projects/${project.id}/members/${carol.user.id}`).set(bob.auth);
      assert.equal(res.status, 403);
    });
  });

  describe('DELETE /projects/:id', () => {
    it('owner can delete a project and its tasks', async () => {
      const project = await createProject(alice);
      await createTask(alice, project.id, { title: 'Doomed' });
      const res = await request(app).delete(`/projects/${project.id}`).set(alice.auth);
      assert.equal(res.status, 204);

      const after = await request(app).get(`/projects/${project.id}`).set(alice.auth);
      assert.equal(after.status, 404);
      const { rows } = await db.query('SELECT count(*)::int AS n FROM tasks WHERE project_id = $1', [project.id]);
      assert.equal(rows[0].n, 0);
    });

    it('members cannot delete the project', async () => {
      const project = await createProject(alice);
      await addMember(alice, project.id, bob);
      const res = await request(app).delete(`/projects/${project.id}`).set(bob.auth);
      assert.equal(res.status, 403);
    });
  });
});
