const request = require('supertest');
const { createApp } = require('../src/app');
const { connectDatabase, disconnectDatabase } = require('../src/config/db');
const { loadEnv } = require('../src/config/env');
const { setupTestDb, teardownTestDb } = require('./setup');

describe('Health Endpoint & Environment Config', () => {
  let mongoUri;
  const app = createApp({ CORS_ORIGIN: 'http://localhost:5173', JSON_BODY_LIMIT: '1mb' });

  beforeAll(async () => {
    mongoUri = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  test('GET /api/health returns 200 ok when MongoDB is connected', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toMatch(/^req-/);
    expect(res.body).toMatchObject({
      status: 'ok',
      db: 'connected'
    });
    expect(typeof res.body.uptimeSec).toBe('number');
  });

  test('GET /api/health returns 503 degraded when MongoDB is disconnected', async () => {
    await disconnectDatabase();
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      status: 'degraded',
      db: 'disconnected'
    });

    // Reconnect for clean teardown
    await connectDatabase(mongoUri);
  });

  test('loadEnv requires MONGODB_URI outside test env and validates URI prefix', () => {
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(/MONGODB_URI/);
    expect(() =>
      loadEnv({ NODE_ENV: 'development', MONGODB_URI: 'postgres://localhost/db' })
    ).toThrow(/MONGODB_URI/);

    const valid = loadEnv({
      NODE_ENV: 'development',
      PORT: '5001',
      MONGODB_URI: 'mongodb://127.0.0.1:27017/incidentiq'
    });
    expect(valid.PORT).toBe(5001);
    expect(valid.JSON_BODY_LIMIT).toBe('1mb');
  });
});
