const { ZodError } = require('zod');
const mongoose = require('mongoose');

class AppError extends Error {
  constructor(statusCode, code, message, details = []) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function formatZodIssues(zodError) {
  return zodError.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : 'body',
    issue: issue.message
  }));
}

function notFoundHandler(req, res, next) {
  next(
    new AppError(404, 'RESOURCE_NOT_FOUND', `Route ${req.method} ${req.originalUrl} not found`)
  );
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const requestId = req.requestId || 'req-unknown';

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        details: err.details || [],
        requestId
      }
    });
  }

  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    return res.status(413).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds configured size limit',
        details: [],
        requestId
      }
    });
  }

  if (
    err instanceof SyntaxError &&
    err.status === 400 &&
    (err.type === 'entity.parse.failed' || 'body' in err)
  ) {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Malformed JSON request body',
        details: [{ field: 'body', issue: err.message }],
        requestId
      }
    });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: formatZodIssues(err),
        requestId
      }
    });
  }

  if (err instanceof mongoose.Error.CastError) {
    return res.status(400).json({
      error: {
        code: 'INVALID_ID',
        message: `Invalid identifier for field "${err.path}"`,
        details: [{ field: err.path, issue: 'Must be a valid ObjectId' }],
        requestId
      }
    });
  }

  if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((e) => ({
      field: e.path,
      issue: e.message
    }));
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Database schema validation failed',
        details,
        requestId
      }
    });
  }

  if (process.env.NODE_ENV !== 'test') {
    console.error(`[${requestId}] Unhandled error:`, err);
  }

  return res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected internal error occurred',
      details: [],
      requestId
    }
  });
}

module.exports = {
  AppError,
  formatZodIssues,
  notFoundHandler,
  errorHandler
};
