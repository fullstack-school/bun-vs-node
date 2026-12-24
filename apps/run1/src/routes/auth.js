const express = require('express');
const db = require('../db');
const { hashPassword, verifyPassword, signToken, requireAuth } = require('../auth');
const { Validator, requireBody } = require('../validation');
const { conflict, unauthorized } = require('../errors');
const serialize = require('../serializers');

const router = express.Router();

router.post('/signup', async (req, res) => {
  const body = requireBody(req.body);
  const v = new Validator();
  const email = v.email('email', body.email);
  const name = v.string('name', body.name, { required: true, max: 100 });
  const password = v.string('password', body.password, { required: true, min: 8, max: 72, trim: false });
  v.done();

  const passwordHash = await hashPassword(password);
  let rows;
  try {
    ({ rows } = await db.query(
      `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
       RETURNING id, email, name, created_at`,
      [email, name, passwordHash],
    ));
  } catch (err) {
    if (err.code === '23505') throw conflict('An account with this email already exists');
    throw err;
  }

  const user = rows[0];
  res.status(201).json({ user: serialize.user(user), token: signToken(user) });
});

router.post('/login', async (req, res) => {
  const body = requireBody(req.body);
  const v = new Validator();
  const email = v.string('email', body.email, { required: true, max: 254 });
  const password = v.string('password', body.password, { required: true, max: 1000, trim: false });
  v.done();

  const { rows } = await db.query(
    'SELECT id, email, name, password_hash, created_at FROM users WHERE lower(email) = lower($1)',
    [email],
  );
  const user = rows[0];
  // Same response for unknown email and wrong password to avoid account enumeration.
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    throw unauthorized('Invalid email or password');
  }

  res.json({ user: serialize.user(user), token: signToken(user) });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: serialize.user(req.user) });
});

module.exports = router;
