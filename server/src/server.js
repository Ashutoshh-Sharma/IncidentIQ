const { loadEnv } = require('./config/env');
const { connectDatabase, disconnectDatabase } = require('./config/db');
const { Incident, Event } = require('./models');
const { createApp } = require('./app');

async function startServer() {
  const env = loadEnv();
  let memoryServer = null;
  let mongoUri = env.MONGODB_URI;

  if (env.USE_IN_MEMORY_DB && env.NODE_ENV === 'development') {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create();
    mongoUri = memoryServer.getUri();
    console.log('Started development in-memory MongoDB instance (USE_IN_MEMORY_DB=true)');
  }

  await connectDatabase(mongoUri);
  await Promise.all([Incident.syncIndexes(), Event.syncIndexes()]);

  const app = createApp(env);
  const server = app.listen(env.PORT, () => {
    console.log(`IncidentIQ server listening on port ${env.PORT} (${env.NODE_ENV})`);
  });

  const shutdown = async (signal) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close(async () => {
      await disconnectDatabase();
      if (memoryServer) {
        await memoryServer.stop();
      }
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  return { app, server };
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start IncidentIQ server:', err.message);
    process.exit(1);
  });
}

module.exports = { startServer };
