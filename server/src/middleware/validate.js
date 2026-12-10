const { AppError, formatZodIssues } = require('./errorHandler');

/**
 * Validate request segments (params, query, body) against provided Zod schemas.
 * Attaches parsed values back to req on success, or forwards structured AppError(400).
 */
function validate(schemas = {}) {
  return (req, res, next) => {
    const details = [];
    const targets = ['params', 'query', 'body'];

    for (const target of targets) {
      const schema = schemas[target];
      if (!schema) continue;

      const parsed = schema.safeParse(req[target]);
      if (!parsed.success) {
        for (const issue of formatZodIssues(parsed.error)) {
          details.push({
            field: target === 'body' ? issue.field : `${target}.${issue.field}`,
            issue: issue.issue
          });
        }
      } else {
        if (target === 'body') {
          req.originalBody = req.body;
        }
        req[target] = parsed.data;
      }
    }

    if (details.length > 0) {
      return next(new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', details));
    }

    return next();
  };
}

module.exports = validate;
