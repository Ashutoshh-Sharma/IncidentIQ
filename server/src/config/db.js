const mongoose = require('mongoose');

const READY_STATE_LABELS = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting'
};

/**
 * Connect Mongoose to the configured MongoDB URI and ensure indexes are synchronized.
 */
async function connectDatabase(uri, options = {}) {
  if (!uri) {
    throw new Error('Cannot connect to MongoDB: connection URI is missing');
  }

  mongoose.set('strictQuery', true);

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: options.serverSelectionTimeoutMS ?? 5000,
    autoIndex: options.autoIndex ?? true
  });

  return mongoose.connection;
}

/**
 * Gracefully close the active Mongoose connection.
 */
async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

/**
 * Return current Mongoose connection readiness for health checks.
 */
function getDatabaseStatus() {
  const readyState = mongoose.connection.readyState;
  return {
    readyState,
    state: READY_STATE_LABELS[readyState] || 'unknown',
    isReady: readyState === 1
  };
}

module.exports = {
  connectDatabase,
  disconnectDatabase,
  getDatabaseStatus
};
