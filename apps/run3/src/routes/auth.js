const express = require('express');
const db = require('../db');
const v = require('../validation');
const { hashPassword, verifyPassword, signToken, requireAuth } = require('../auth');
const { badRequest, unauthorized, conflict } = require('../errors');

const router = express.Router();

const MIN_PASSWORD = 8;
const MAX_PASSWORD = 72; // bcrypt ignores bytes beyond 72

function publicUser(row) {
  return { id: row.id, email: row.email, name: row.name, createdAt: row.created_at };
}

router.post('/signup', async (req, res) => {
  const body = v.requireBody(req.body);
  const email = v.email(body);
  const name = v.string(body, 'name', { required: true, max: 100 });
  const password = v.string(body, 'password', { required: true, trim: false, max: MAX_PASSWORD });
  if (password.length < MIN_PASSWORD) {
    throw badRequest(`password must be at least ${MIN_PASSWORD} characters`);
  }
  if (Buffer.byteLength(password) > MAX_PASSWORD) {
    throw badRequest(`password must be at most ${MAX_PASSWORD} bytes`);
  }

  const passwordHash = await hashPassword(password);
  let user;
  try {
    const { rows } = await db.query(
      `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
       RETURNING id, email, name, created_at`,
      [email, name, passwordHash],
    );
    user = rows[0];
  } catch (err) {
    if (err.code === '23505') throw conflict('Email is already registered');
    throw err;
  }

  res.status(201).json({ user: publicUser(user), token: signToken(user) });
});

router.post('/login', async (req, res) => {
  const body = v.requireBody(req.body);
  const email = v.string(body, 'email', { required: true, max: 254 }).toLowerCase();
  const password = v.string(body, 'password', { required: true, trim: false, max: 1024 });

  const { rows } = await db.query(
    'SELECT id, email, name, password_hash, created_at FROM users WHERE lower(email) = $1',
    [email],
  );
  const user = rows[0];
  const ok = user && (await verifyPassword(password, user.password_hash));
  if (!ok) throw unauthorized('Invalid email or password');

  res.json({ user: publicUser(user), token: signToken(user) });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

module.exports = { router, publicUser };
