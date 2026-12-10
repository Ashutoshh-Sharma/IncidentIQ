const crypto = require('crypto');

const HEADER_NAME = 'x-request-id';

function requestIdMiddleware(req, res, next) {
  const incoming = req.get(HEADER_NAME);
  const sanitized =
    typeof incoming === 'string' && incoming.trim().length > 0 && incoming.trim().length <= 64
      ? incoming.trim()
      : `req-${crypto.randomBytes(6).toString('hex')}`;

  req.requestId = sanitized;
  res.setHeader('X-Request-Id', sanitized);
  next();
}

module.exports = requestIdMiddleware;
