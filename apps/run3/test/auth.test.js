const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const h = require('./helpers');

describe('auth', () => {
  before(h.setupDatabase);
  beforeEach(h.resetDatabase);
  after(h.closeDatabase);

  describe('POST /auth/signup', () => {
    it('creates a user and returns a token', async () => {
      const res = await h
        .request(h.app)
        .post('/auth/signup')
        .send({ email: 'Alice@Example.com', name: ' Alice ', password: 'supersecret' })
        .expect(201);

      assert.equal(res.body.user.email, 'alice@example.com');
      assert.equal(res.body.user.name, 'Alice');
      assert.ok(Number.isInteger(res.body.user.id));
      assert.ok(res.body.user.createdAt);
      assert.equal(res.body.user.password, undefined);
      assert.equal(res.body.user.passwordHash, undefined);

      const payload = jwt.verify(res.body.token, h.config.jwtSecret);
      assert.equal(payload.sub, String(res.body.user.id));
      assert.ok(payload.exp > payload.iat);
    });

    it('stores a bcrypt hash, never the plain password', async () => {
      await h
        .request(h.app)
        .post('/auth/signup')
        .send({ email: 'a@example.com', name: 'A', password: 'supersecret' })
        .expect(201);
      const { rows } = await h.db.query('SELECT password_hash FROM users');
      assert.equal(rows.length, 1);
      assert.notEqual(rows[0].password_hash, 'supersecret');
      assert.match(rows[0].password_hash, /^\$2[aby]\$\d{2}\$/);
    });

    it('rejects duplicate emails case-insensitively', async () => {
      await h.createUser({ email: 'dup@example.com' });
      const res = await h
        .request(h.app)
        .post('/auth/signup')
        .send({ email: 'DUP@example.com', name: 'Dup', password: 'supersecret' })
        .expect(409);
      assert.match(res.body.error, /already registered/);
    });

    const invalid = [
      ['missing email', { name: 'A', password: 'supersecret' }, /email is required/],
      ['invalid email', { email: 'not-an-email', name: 'A', password: 'supersecret' }, /valid email/],
      ['non-string email', { email: 42, name: 'A', password: 'supersecret' }, /email must be a string/],
      ['missing name', { email: 'a@example.com', password: 'supersecret' }, /name is required/],
      ['blank name', { email: 'a@example.com', name: '   ', password: 'supersecret' }, /name is required/],
      ['missing password', { email: 'a@example.com', name: 'A' }, /password is required/],
      ['short password', { email: 'a@example.com', name: 'A', password: 'short' }, /at least 8/],
      ['overlong password', { email: 'a@example.com', name: 'A', password: 'x'.repeat(73) }, /at most 72/],
    ];
    for (const [label, body, message] of invalid) {
      it(`rejects ${label}`, async () => {
        const res = await h.request(h.app).post('/auth/signup').send(body).expect(400);
        assert.match(res.body.error, message);
      });
    }

    it('rejects passwords over 72 bytes even when under 72 characters', async () => {
      const res = await h
        .request(h.app)
        .post('/auth/signup')
        .send({ email: 'a@example.com', name: 'A', password: 'é'.repeat(40) })
        .expect(400);
      assert.match(res.body.error, /72 bytes/);
    });

    it('rejects a non-object JSON body', async () => {
      await h.request(h.app).post('/auth/signup').send([1, 2]).expect(400);
    });

    it('returns 400 for malformed JSON', async () => {
      const res = await h
        .request(h.app)
        .post('/auth/signup')
        .set('Content-Type', 'application/json')
        .send('{"email":')
        .expect(400);
      assert.equal(res.body.error, 'Malformed JSON body');
    });
  });

  describe('POST /auth/login', () => {
    it('returns a token for valid credentials', async () => {
      const user = await h.createUser({ email: 'bob@example.com' });
      const res = await h
        .request(h.app)
        .post('/auth/login')
        .send({ email: 'BOB@example.com', password: user.password })
        .expect(200);
      assert.equal(res.body.user.id, user.id);
      assert.equal(jwt.verify(res.body.token, h.config.jwtSecret).sub, String(user.id));
    });

    it('rejects a wrong password', async () => {
      const user = await h.createUser();
      const res = await h
        .request(h.app)
        .post('/auth/login')
        .send({ email: user.email, password: 'wrong password' })
        .expect(401);
      assert.equal(res.body.error, 'Invalid email or password');
      assert.equal(res.body.token, undefined);
    });

    it('rejects an unknown email with the same error', async () => {
      const res = await h
        .request(h.app)
        .post('/auth/login')
        .send({ email: 'ghost@example.com', password: 'whatever123' })
        .expect(401);
      assert.equal(res.body.error, 'Invalid email or password');
    });

    it('requires email and password', async () => {
      await h.request(h.app).post('/auth/login').send({ email: 'a@example.com' }).expect(400);
      await h.request(h.app).post('/auth/login').send({ password: 'supersecret' }).expect(400);
    });
  });

  describe('GET /auth/me and token handling', () => {
    it('returns the current user', async () => {
      const user = await h.createUser();
      const res = await h.api(user).get('/auth/me').expect(200);
      assert.equal(res.body.user.id, user.id);
      assert.equal(res.body.user.email, user.email);
    });

    it('requires a token', async () => {
      const res = await h.api().get('/auth/me').expect(401);
      assert.equal(res.body.error, 'Authentication required');
    });

    it('rejects non-Bearer schemes', async () => {
      const user = await h.createUser();
      await h.request(h.app).get('/auth/me').set('Authorization', `Basic ${user.token}`).expect(401);
    });

    it('rejects a malformed token', async () => {
      await h.api({ token: 'not.a.jwt' }).get('/auth/me').expect(401);
    });

    it('rejects a token signed with another secret', async () => {
      const user = await h.createUser();
      const token = jwt.sign({ sub: String(user.id) }, 'some-other-secret');
      await h.api({ token }).get('/auth/me').expect(401);
    });

    it('rejects an expired token', async () => {
      const user = await h.createUser();
      const token = jwt.sign({ sub: String(user.id) }, h.config.jwtSecret, { expiresIn: -10 });
      const res = await h.api({ token }).get('/auth/me').expect(401);
      assert.equal(res.body.error, 'Invalid or expired token');
    });

    it('rejects an unsigned (alg=none) token', async () => {
      const user = await h.createUser();
      const token = jwt.sign({ sub: String(user.id) }, null, { algorithm: 'none' });
      await h.api({ token }).get('/auth/me').expect(401);
    });

    it('rejects a token whose user no longer exists', async () => {
      const user = await h.createUser();
      await h.db.query('DELETE FROM users WHERE id = $1', [user.id]);
      await h.api(user).get('/auth/me').expect(401);
    });

    it('rejects a validly signed token with a non-numeric subject', async () => {
      const token = jwt.sign({ sub: 'abc' }, h.config.jwtSecret);
      await h.api({ token }).get('/auth/me').expect(401);
    });
  });
});
