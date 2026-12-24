const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('./config');
const db = require('./db');
const { unauthorized } = require('./errors');

const hashPassword = (password) => bcrypt.hash(password, config.bcryptRounds);
const verifyPassword = (password, hash) => bcrypt.compare(password, hash);

function signToken(user) {
  return jwt.sign({ sub: String(user.id) }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.jwtExpiresIn,
  });
}

/** Express middleware: requires `Authorization: Bearer <jwt>` and sets req.user. */
async function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthorized();

  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw unauthorized('Invalid or expired token');
  }

  const id = Number(payload.sub);
  if (!Number.isSafeInteger(id)) throw unauthorized('Invalid or expired token');

  // Make sure the user still exists (e.g. was not deleted after the token was issued).
  const { rows } = await db.query('SELECT id, email, name, created_at FROM users WHERE id = $1', [id]);
  if (rows.length === 0) throw unauthorized('Invalid or expired token');

  req.user = rows[0];
  next();
}

module.exports = { hashPassword, verifyPassword, signToken, requireAuth };
