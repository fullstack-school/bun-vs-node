const express = require('express');
const db = require('./db');
const { HttpError } = require('./errors');
const authRoutes = require('./routes/auth');
const projectRoutes = require('./routes/projects');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', async (req, res) => {
    try {
      await db.query('SELECT 1');
      res.json({ status: 'ok', database: 'ok' });
    } catch {
      res.status(503).json({ status: 'error', database: 'unavailable' });
    }
  });

  app.use('/auth', authRoutes);
  app.use('/projects', projectRoutes);

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) {
      const body = { error: err.message };
      if (err.details) body.details = err.details;
      return res.status(err.status).json(body);
    }
    // Errors from body-parser (malformed JSON, payload too large, ...).
    if (err.type && err.status >= 400 && err.status < 500) {
      const message = err.type === 'entity.parse.failed' ? 'Malformed JSON body' : err.message;
      return res.status(err.status).json({ error: message });
    }
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

module.exports = { createApp };
