const { badRequest, notFound } = require('./errors');

const TASK_STATUSES = ['todo', 'in_progress', 'done'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function requireBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('Request body must be a JSON object');
  }
  return body;
}

function string(body, field, { required = false, max = 255, trim = true } = {}) {
  const value = body[field];
  if (value === undefined || value === null) {
    if (required) throw badRequest(`${field} is required`);
    return value;
  }
  if (typeof value !== 'string') throw badRequest(`${field} must be a string`);
  const result = trim ? value.trim() : value;
  if (required && result.length === 0) throw badRequest(`${field} is required`);
  if (result.length > max) throw badRequest(`${field} must be at most ${max} characters`);
  return result;
}

function email(body, field = 'email') {
  const value = string(body, field, { required: true, max: 254 });
  if (!EMAIL_RE.test(value)) throw badRequest(`${field} must be a valid email address`);
  return value.toLowerCase();
}

function date(body, field) {
  const value = body[field];
  if (value === undefined || value === null) return value;
  const m = typeof value === 'string' && DATE_RE.exec(value);
  if (!m) throw badRequest(`${field} must be a date in YYYY-MM-DD format`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const parsed = new Date(Date.UTC(y, mo - 1, d));
  if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() !== mo - 1 || parsed.getUTCDate() !== d) {
    throw badRequest(`${field} must be a valid calendar date`);
  }
  return value;
}

function status(body, field = 'status') {
  const value = body[field];
  if (value === undefined) return value;
  if (!TASK_STATUSES.includes(value)) {
    throw badRequest(`${field} must be one of: ${TASK_STATUSES.join(', ')}`);
  }
  return value;
}

function optionalId(body, field) {
  const value = body[field];
  if (value === undefined || value === null) return value;
  if (!Number.isSafeInteger(value) || value < 1) throw badRequest(`${field} must be a positive integer`);
  return value;
}

// Route params that aren't valid ids can't match any row, so treat them as not found.
function idParam(raw) {
  if (!/^[1-9]\d{0,9}$/.test(raw) || Number(raw) > 2147483647) throw notFound();
  return Number(raw);
}

function positiveIntQuery(query, field, { fallback, max }) {
  const raw = query[field];
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw) || Number(raw) < 1) {
    throw badRequest(`${field} must be a positive integer`);
  }
  const n = Number(raw);
  if (max !== undefined && n > max) throw badRequest(`${field} must be at most ${max}`);
  return n;
}

module.exports = {
  TASK_STATUSES,
  requireBody,
  string,
  email,
  date,
  status,
  optionalId,
  idParam,
  positiveIntQuery,
};
