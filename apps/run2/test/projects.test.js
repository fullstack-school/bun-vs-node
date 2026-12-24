const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, pool, request, setupDb, resetDb, signup, createProject, addMember } = require('./helpers');

describe('projects', () => {
  before(setupDb);
  beforeEach(resetDb);
  after(() => pool.end());

  it('requires authentication', async () => {
    assert.equal((await request(app).get('/projects')).status, 401);
    assert.equal((await request(app).post('/projects').send({ name: 'P' })).status, 401);
  });

  describe('POST /projects', () => {
    it('creates a project owned by the caller', async () => {
      const alice = await signup();
      const res = await request(app).post('/projects').set(alice.auth).send({ name: ' Launch ', description: 'Q1 launch' });
      assert.equal(res.status, 201);
      assert.equal(res.headers.location, `/projects/${res.body.project.id}`);
      assert.equal(res.body.project.name, 'Launch');
      assert.equal(res.body.project.description, 'Q1 launch');
      assert.equal(res.body.project.ownerId, alice.user.id);
      assert.equal(res.body.project.role, 'owner');
    });

    it('allows omitting the description', async () => {
      const alice = await signup();
      const project = await createProject(alice, { name: 'No desc' });
      assert.equal(project.description, null);
    });

    it('validates input', async () => {
      const alice = await signup();
      for (const body of [{}, { name: '' }, { name: '   ' }, { name: 7 }, { name: 'x'.repeat(201) }, { name: 'ok', description: 5 }]) {
        const res = await request(app).post('/projects').set(alice.auth).send(body);
        assert.equal(res.status, 400, JSON.stringify(body));
        assert.equal(res.body.error, 'Validation failed');
      }
    });
  });

  describe('GET /projects', () => {
    it('lists only projects the caller owns or belongs to', async () => {
      const alice = await signup();
      const bob = await signup();
      const a1 = await createProject(alice, { name: 'A1' });
      const a2 = await createProject(alice, { name: 'A2' });
      const b1 = await createProject(bob, { name: 'B1' });
      await addMember(bob, b1.id, alice);

      const aliceList = await request(app).get('/projects').set(alice.auth);
      assert.equal(aliceList.status, 200);
      assert.deepEqual(aliceList.body.data.map((p) => [p.id, p.role]), [[a1.id, 'owner'], [a2.id, 'owner'], [b1.id, 'member']]);

      const bobList = await request(app).get('/projects').set(bob.auth);
      assert.deepEqual(bobList.body.data.map((p) => p.id), [b1.id]);
    });

    it('returns an empty list for a new user', async () => {
      const carol = await signup();
      const res = await request(app).get('/projects').set(carol.auth);
      assert.deepEqual(res.body, { data: [] });
    });
  });

  describe('GET /projects/:id', () => {
    it('returns the project to a member', async () => {
      const alice = await signup();
      const project = await createProject(alice, { name: 'Mine' });
      const res = await request(app).get(`/projects/${project.id}`).set(alice.auth);
      assert.equal(res.status, 200);
      assert.equal(res.body.project.name, 'Mine');
    });

    it('returns 404 to non-members, indistinguishable from a missing project', async () => {
      const alice = await signup();
      const mallory = await signup();
      const project = await createProject(alice);
      const hidden = await request(app).get(`/projects/${project.id}`).set(mallory.auth);
      const missing = await request(app).get('/projects/999999').set(mallory.auth);
      assert.equal(hidden.status, 404);
      assert.deepEqual(hidden.body, missing.body);
    });

    it('rejects invalid ids with 400', async () => {
      const alice = await signup();
      for (const id of ['abc', '0', '-1', '1.5', '99999999999']) {
        const res = await request(app).get(`/projects/${id}`).set(alice.auth);
        assert.equal(res.status, 400, id);
      }
    });
  });

  describe('members', () => {
    it('lets the owner add members by id or email and lists them', async () => {
      const alice = await signup();
      const bob = await signup({ email: 'bob@example.com' });
      const carol = await signup();
      const project = await createProject(alice);

      const byId = await request(app).post(`/projects/${project.id}/members`).set(alice.auth).send({ userId: carol.user.id });
      assert.equal(byId.status, 201);
      const byEmail = await request(app).post(`/projects/${project.id}/members`).set(alice.auth).send({ email: 'BOB@example.com' });
      assert.equal(byEmail.status, 201);
      assert.equal(byEmail.body.member.id, bob.user.id);

      const list = await request(app).get(`/projects/${project.id}/members`).set(bob.auth);
      assert.equal(list.status, 200);
      assert.deepEqual(
        list.body.data.map((m) => [m.id, m.role]),
        [[alice.user.id, 'owner'], [bob.user.id, 'member'], [carol.user.id, 'member']],
      );
      assert.equal(list.body.data[0].password_hash, undefined);
    });

    it('rejects adding an existing member', async () => {
      const alice = await signup();
      const bob = await signup();
      const project = await createProject(alice);
      await addMember(alice, project.id, bob);
      const again = await request(app).post(`/projects/${project.id}/members`).set(alice.auth).send({ userId: bob.user.id });
      assert.equal(again.status, 409);
      const self = await request(app).post(`/projects/${project.id}/members`).set(alice.auth).send({ userId: alice.user.id });
      assert.equal(self.status, 409);
    });

    it('returns 404 for unknown users and 400 for bad input', async () => {
      const alice = await signup();
      const project = await createProject(alice);
      const unknown = await request(app).post(`/projects/${project.id}/members`).set(alice.auth).send({ userId: 999999 });
      assert.equal(unknown.status, 404);
      const unknownEmail = await request(app).post(`/projects/${project.id}/members`).set(alice.auth).send({ email: 'nobody@x.io' });
      assert.equal(unknownEmail.status, 404);
      for (const body of [{}, { userId: 'abc' }, { userId: -1 }, { userId: 1.5 }]) {
        const res = await request(app).post(`/projects/${project.id}/members`).set(alice.auth).send(body);
        assert.equal(res.status, 400, JSON.stringify(body));
      }
    });

    it('only allows the owner to add members', async () => {
      const alice = await signup();
      const bob = await signup();
      const carol = await signup();
      const project = await createProject(alice);
      await addMember(alice, project.id, bob);
      const res = await request(app).post(`/projects/${project.id}/members`).set(bob.auth).send({ userId: carol.user.id });
      assert.equal(res.status, 403);
    });

    it('hides the member list from non-members', async () => {
      const alice = await signup();
      const mallory = await signup();
      const project = await createProject(alice);
      const res = await request(app).get(`/projects/${project.id}/members`).set(mallory.auth);
      assert.equal(res.status, 404);
      const add = await request(app).post(`/projects/${project.id}/members`).set(mallory.auth).send({ userId: mallory.user.id });
      assert.equal(add.status, 404);
    });
  });
});
