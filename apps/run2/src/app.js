const express = require('express');
const { pool } = require('./db');
const { notFound, errorHandler } = require('./errors');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', database: 'ok' });
    } catch {
      res.status(503).json({ status: 'error', database: 'unreachable' });
    }
  });

  app.use('/auth', require('./routes/auth'));
  app.use('/projects', require('./routes/projects'));

  app.use((req, res, next) => next(notFound('Route not found')));
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
