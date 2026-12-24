const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

describe('GET /health', () => {
  before(h.setupDatabase);
  after(h.closeDatabase);

  it('reports ok when the database is reachable', async () => {
    const res = await h.request(h.app).get('/health').expect(200);
    assert.deepEqual(res.body, { status: 'ok', database: 'ok' });
  });

  it('does not require authentication', async () => {
    await h.request(h.app).get('/health').set('Authorization', 'Bearer garbage').expect(200);
  });

  it('returns 503 when the database query fails', async (t) => {
    t.mock.method(h.db, 'query', async () => {
      throw new Error('connection refused');
    });
    const res = await h.request(h.app).get('/health').expect(503);
    assert.deepEqual(res.body, { status: 'error', database: 'unavailable' });
  });

  it('returns JSON 404 for unknown routes', async () => {
    const res = await h.request(h.app).get('/nope').expect(404);
    assert.equal(res.body.error, 'Not found');
  });
});
