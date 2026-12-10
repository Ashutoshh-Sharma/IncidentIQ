const { MongoMemoryServer } = require('mongodb-memory-server');
const { connectDatabase, disconnectDatabase } = require('../src/config/db');
const { Incident, Event } = require('../src/models');

let mongoServer;

async function setupTestDb() {
  mongoServer = await MongoMemoryServer.create();
  const uri = mongoServer.getUri();
  await connectDatabase(uri, { autoIndex: true });
  await Promise.all([Incident.syncIndexes(), Event.syncIndexes()]);
  return uri;
}

async function clearTestDb() {
  await Promise.all([Event.deleteMany({}), Incident.deleteMany({})]);
}

async function teardownTestDb() {
  await disconnectDatabase();
  if (mongoServer) {
    await mongoServer.stop();
    mongoServer = null;
  }
}

module.exports = {
  setupTestDb,
  clearTestDb,
  teardownTestDb
};
