const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const requestIdMiddleware = require('./middleware/requestId');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const apiRoutes = require('./routes');

function createApp(config = {}) {
  const app = express();

  const corsOrigin = config.CORS_ORIGIN || 'http://localhost:5173';
  const jsonBodyLimit = config.JSON_BODY_LIMIT || '1mb';

  app.use(helmet());
  app.use(cors({ origin: corsOrigin }));
  app.use(requestIdMiddleware);
  app.use(express.json({ limit: jsonBodyLimit }));

  app.use('/api', apiRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
