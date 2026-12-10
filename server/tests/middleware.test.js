const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const requestIdMiddleware = require('../src/middleware/requestId');
const validate = require('../src/middleware/validate');
const { AppError, notFoundHandler, errorHandler } = require('../src/middleware/errorHandler');
const {
  objectIdParamSchema,
  paginationQuerySchema,
  environmentSchema
} = require('../src/validators/common');

function buildTestApp() {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json({ limit: '1kb' }));

  app.get(
    '/test/items/:id',
    validate({ params: objectIdParamSchema, query: paginationQuerySchema }),
    (req, res) => {
      res.json({ id: req.params.id, pagination: req.query });
    }
  );

  app.post(
    '/test/env',
    validate({ body: require('zod').object({ environment: environmentSchema }) }),
    (req, res) => {
      res.status(201).json(req.body);
    }
  );

  app.get('/test/cast-error', (req, res, next) => {
    next(new mongoose.Error.CastError('ObjectId', 'bad-id', 'incidentId'));
  });

  app.get('/test/unhandled', (req, res, next) => {
    next(new Error('Sensitive internal stack detail'));
  });

  app.get('/test/conflict', (req, res, next) => {
    next(new AppError(409, 'INVALID_STATE_TRANSITION', 'Cannot skip reopen step'));
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('Middleware: Request ID, Zod Validation & Centralized Error Handling', () => {
  const app = buildTestApp();

  test('propagates caller X-Request-Id or generates one when missing', async () => {
    const customRes = await request(app)
      .get('/test/items/507f1f77bcf86cd799439011')
      .set('X-Request-Id', 'trace-custom-42');
    expect(customRes.status).toBe(200);
    expect(customRes.headers['x-request-id']).toBe('trace-custom-42');

    const autoRes = await request(app).get('/test/items/507f1f77bcf86cd799439011');
    expect(autoRes.status).toBe(200);
    expect(autoRes.headers['x-request-id']).toMatch(/^req-/);
    expect(autoRes.body.pagination).toEqual({ page: 1, limit: 20 });
  });

  test('enforces ObjectId and pagination bounds with structured 400 error envelope', async () => {
    const res = await request(app).get('/test/items/not-an-objectid?page=0&limit=500');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.requestId).toBeDefined();
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'params.id' }),
        expect.objectContaining({ field: 'query.page' }),
        expect.objectContaining({ field: 'query.limit' })
      ])
    );
  });

  test('returns 400 VALIDATION_ERROR on malformed JSON body', async () => {
    const res = await request(app)
      .post('/test/env')
      .set('Content-Type', 'application/json')
      .send('{"environment": ');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toMatch(/Malformed JSON/i);
  });

  test('returns 413 PAYLOAD_TOO_LARGE when request body exceeds configured limit', async () => {
    const res = await request(app)
      .post('/test/env')
      .send({ environment: 'production', filler: 'a'.repeat(2048) });

    expect(res.status).toBe(413);
    expect(res.body.error).toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      requestId: expect.any(String)
    });
  });

  test('returns 404 RESOURCE_NOT_FOUND for unknown endpoints', async () => {
    const res = await request(app).get('/api/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
  });

  test('maps Mongoose CastError to 400 INVALID_ID and sanitizes 500 errors', async () => {
    const castRes = await request(app).get('/test/cast-error');
    expect(castRes.status).toBe(400);
    expect(castRes.body.error.code).toBe('INVALID_ID');

    const errRes = await request(app).get('/test/unhandled');
    expect(errRes.status).toBe(500);
    expect(errRes.body.error.code).toBe('INTERNAL_ERROR');
    expect(errRes.body.error.message).not.toContain('Sensitive internal stack detail');

    const conflictRes = await request(app).get('/test/conflict');
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe('INVALID_STATE_TRANSITION');
  });
});
