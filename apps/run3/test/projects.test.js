const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

describe('projects', () => {
  before(h.setupDatabase);
  beforeEach(h.resetDatabase);
  after(h.closeDatabase);

  it('requires authentication on every project route', async () => {
    await h.api().get('/projects').expect(401);
    await h.api().post('/projects').send({ name: 'X' }).expect(401);
    await h.api().get('/projects/1').expect(401);
    await h.api().get('/projects/1/tasks').expect(401);
    await h.api().post('/projects/1/tasks').send({ title: 'X' }).expect(401);
  });

  describe('POST /projects', () => {
    it('creates a project owned by the caller', async () => {
      const user = await h.createUser();
      const res = await h
        .api(user)
        .post('/projects')
        .send({ name: '  Launch  ', description: 'Ship v1' })
        .expect(201);
      assert.equal(res.body.project.name, 'Launch');
      assert.equal(res.body.project.description, 'Ship v1');
      assert.equal(res.body.project.ownerId, user.id);
      assert.equal(res.body.project.role, 'owner');

      const { rows } = await h.db.query('SELECT user_id, role FROM project_members');
      assert.deepEqual(rows, [{ user_id: user.id, role: 'owner' }]);
    });

    it('defaults description to null', async () => {
      const user = await h.createUser();
      const project = await h.createProject(user, { name: 'P' });
      assert.equal(project.description, null);
    });

    it('validates the name', async () => {
      const user = await h.createUser();
      await h.api(user).post('/projects').send({}).expect(400);
      await h.api(user).post('/projects').send({ name: '' }).expect(400);
      await h.api(user).post('/projects').send({ name: 123 }).expect(400);
      await h.api(user).post('/projects').send({ name: 'x'.repeat(201) }).expect(400);
      await h.api(user).post('/projects').send({ name: 'ok', description: 5 }).expect(400);
    });
  });

  describe('GET /projects', () => {
    it('lists only projects the caller belongs to', async () => {
      const alice = await h.createUser();
      const bob = await h.createUser();
      const a1 = await h.createProject(alice, { name: 'A1' });
      const a2 = await h.createProject(alice, { name: 'A2' });
      const b1 = await h.createProject(bob, { name: 'B1' });
      await h.addMember(bob, b1.id, alice);

      const aliceRes = await h.api(alice).get('/projects').expect(200);
      assert.deepEqual(
        aliceRes.body.data.map((p) => [p.id, p.role]),
        [[a1.id, 'owner'], [a2.id, 'owner'], [b1.id, 'member']],
      );

      const bobRes = await h.api(bob).get('/projects').expect(200);
      assert.deepEqual(bobRes.body.data.map((p) => p.id), [b1.id]);
    });

    it('returns an empty list for a new user', async () => {
      const user = await h.createUser();
      const res = await h.api(user).get('/projects').expect(200);
      assert.deepEqual(res.body.data, []);
    });
  });

  describe('GET /projects/:id', () => {
    it('returns the project to a member', async () => {
      const user = await h.createUser();
      const project = await h.createProject(user, { name: 'Mine' });
      const res = await h.api(user).get(`/projects/${project.id}`).expect(200);
      assert.equal(res.body.project.name, 'Mine');
    });

    it('returns 404 to non-members', async () => {
      const owner = await h.createUser();
      const outsider = await h.createUser();
      const project = await h.createProject(owner);
      const res = await h.api(outsider).get(`/projects/${project.id}`).expect(404);
      assert.equal(res.body.error, 'Project not found');
    });

    it('returns 404 for missing or malformed ids', async () => {
      const user = await h.createUser();
      await h.api(user).get('/projects/999999').expect(404);
      await h.api(user).get('/projects/abc').expect(404);
      await h.api(user).get('/projects/0').expect(404);
      await h.api(user).get('/projects/-1').expect(404);
      await h.api(user).get('/projects/99999999999').expect(404);
    });
  });

  describe('project members', () => {
    it('lets the owner add members by email and list them', async () => {
      const owner = await h.createUser();
      const member = await h.createUser({ email: 'teammate@example.com' });
      const project = await h.createProject(owner);

      const add = await h
        .api(owner)
        .post(`/projects/${project.id}/members`)
        .send({ email: 'TEAMMATE@example.com' })
        .expect(201);
      assert.equal(add.body.member.id, member.id);
      assert.equal(add.body.member.role, 'member');

      const list = await h.api(member).get(`/projects/${project.id}/members`).expect(200);
      assert.deepEqual(
        list.body.data.map((m) => [m.id, m.role]),
        [[owner.id, 'owner'], [member.id, 'member']],
      );
      assert.equal(list.body.data[0].passwordHash, undefined);
    });

    it('rejects adding an existing member', async () => {
      const owner = await h.createUser();
      const member = await h.createUser();
      const project = await h.createProject(owner);
      await h.addMember(owner, project.id, member);
      await h.api(owner).post(`/projects/${project.id}/members`).send({ email: member.email }).expect(409);
      await h.api(owner).post(`/projects/${project.id}/members`).send({ email: owner.email }).expect(409);
    });

    it('returns 404 for an unknown user', async () => {
      const owner = await h.createUser();
      const project = await h.createProject(owner);
      const res = await h
        .api(owner)
        .post(`/projects/${project.id}/members`)
        .send({ email: 'nobody@example.com' })
        .expect(404);
      assert.equal(res.body.error, 'User not found');
    });

    it('validates the email', async () => {
      const owner = await h.createUser();
      const project = await h.createProject(owner);
      await h.api(owner).post(`/projects/${project.id}/members`).send({}).expect(400);
      await h.api(owner).post(`/projects/${project.id}/members`).send({ email: 'bad' }).expect(400);
    });

    it('forbids non-owner members from adding members', async () => {
      const owner = await h.createUser();
      const member = await h.createUser();
      const other = await h.createUser();
      const project = await h.createProject(owner);
      await h.addMember(owner, project.id, member);
      await h.api(member).post(`/projects/${project.id}/members`).send({ email: other.email }).expect(403);
    });

    it('hides the project from outsiders', async () => {
      const owner = await h.createUser();
      const outsider = await h.createUser();
      const project = await h.createProject(owner);
      await h.api(outsider).get(`/projects/${project.id}/members`).expect(404);
      await h
        .api(outsider)
        .post(`/projects/${project.id}/members`)
        .send({ email: outsider.email })
        .expect(404);
    });
  });
});
