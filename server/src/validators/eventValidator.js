const { z } = require('zod');
const {
  OBJECT_ID_REGEX,
  SERVICE_SLUG_REGEX,
  CORRELATION_TOKEN_REGEX,
  paginationQuerySchema,
  environmentSchema,
  eventCategorySchema,
  eventSeveritySchema,
  attributesSchema,
  rawPayloadSchema
} = require('./common');
const { MAX_RAW_PAYLOAD_BYTES } = require('../models');

const SEVERITY_ALIAS_MAP = {
  fatal: 'critical',
  crit: 'critical',
  critical: 'critical',
  err: 'high',
  error: 'high',
  high: 'high',
  warn: 'medium',
  warning: 'medium',
  medium: 'medium',
  notice: 'low',
  low: 'low',
  info: 'info',
  debug: 'info'
};

const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_BATCH_SIZE = 200;

function normalizeNullableString(val) {
  if (val === undefined || val === null) return null;
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  return trimmed.length === 0 ? null : trimmed;
}

const optionalTokenField = z.preprocess(
  normalizeNullableString,
  z
    .string()
    .regex(
      CORRELATION_TOKEN_REGEX,
      'Token must be 3-128 chars matching [A-Za-z0-9._:-] with no whitespace'
    )
    .nullable()
    .optional()
    .default(null)
);

const optionalBoundedId = z.preprocess(
  normalizeNullableString,
  z.string().min(1).max(128).nullable().optional().default(null)
);

const optionalIncidentIdField = z.preprocess(
  normalizeNullableString,
  z
    .string()
    .regex(OBJECT_ID_REGEX, 'incidentId must be a valid 24-char ObjectId')
    .nullable()
    .optional()
    .default(null)
);

const severityFieldSchema = z.preprocess(
  (val) => (typeof val === 'string' ? val.trim().toLowerCase() : val),
  z
    .string()
    .refine((val) => Boolean(SEVERITY_ALIAS_MAP[val]), 'Unsupported severity value')
);

const timestampFieldSchema = z
  .union([z.string(), z.date()])
  .refine((val) => {
    const d = val instanceof Date ? val : new Date(val);
    return !Number.isNaN(d.getTime());
  }, 'Must be a valid ISO-8601 timestamp')
  .refine((val) => {
    const d = val instanceof Date ? val : new Date(val);
    return Number.isNaN(d.getTime()) || d.getTime() <= Date.now() + MAX_FUTURE_SKEW_MS;
  }, 'Timestamp cannot be more than 5 minutes in the future');

const rawEventInputSchema = z
  .object({
    externalEventId: optionalBoundedId,
    incidentId: optionalIncidentIdField,
    source: z
      .string({
        error: (issue) => (issue.input === undefined ? 'source is required' : undefined)
      })
      .trim()
      .min(2, 'source must be 2-64 chars')
      .max(64, 'source must be 2-64 chars'),
    service: z
      .string({
        error: (issue) => (issue.input === undefined ? 'service is required' : undefined)
      })
      .trim()
      .toLowerCase()
      .regex(SERVICE_SLUG_REGEX, 'service must be a lowercase slug (2-64 chars: a-z, 0-9, -, _)'),
    environment: z.preprocess(
      (val) => (typeof val === 'string' ? val.trim().toLowerCase() : val),
      environmentSchema
    ),
    category: z.preprocess(
      (val) => (typeof val === 'string' ? val.trim().toLowerCase().replace(/[\s-]+/g, '_') : val),
      eventCategorySchema
    ),
    severity: severityFieldSchema.optional(),
    level: severityFieldSchema.optional(),
    eventType: z
      .string({
        error: (issue) => (issue.input === undefined ? 'eventType is required' : undefined)
      })
      .trim()
      .toLowerCase()
      .transform((val) => val.replace(/[\s-]+/g, '_'))
      .refine(
        (val) => /^[a-z0-9_.:-]{2,80}$/.test(val),
        'eventType must be 2-80 chars matching [a-z0-9_.:-]'
      ),
    message: z
      .string({
        error: (issue) => (issue.input === undefined ? 'message is required' : undefined)
      })
      .trim()
      .min(1, 'message cannot be empty')
      .max(1000, 'message must not exceed 1000 chars'),
    occurredAt: timestampFieldSchema.optional(),
    timestamp: timestampFieldSchema.optional(),
    traceId: optionalTokenField,
    correlationKey: optionalTokenField,
    deploymentId: optionalBoundedId,
    simulationRunId: optionalBoundedId,
    attributes: attributesSchema.optional(),
    metadata: attributesSchema.optional()
  })
  .superRefine((data, ctx) => {
    if (!data.severity && !data.level) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['severity'],
        message: 'severity (or level alias) is required'
      });
    }

    if (!data.occurredAt && !data.timestamp) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['occurredAt'],
        message: 'occurredAt (or timestamp alias) is required'
      });
    }

    const rawSize = Buffer.byteLength(JSON.stringify(data), 'utf8');
    if (rawSize > MAX_RAW_PAYLOAD_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rawPayload'],
        message: `Raw event payload must not exceed ${MAX_RAW_PAYLOAD_BYTES} bytes`
      });
    }
  });

const batchEventEnvelopeSchema = z.object({
  events: z
    .array(z.unknown(), {
      error: (issue) => (issue.input === undefined ? 'events array is required' : undefined)
    })
    .min(1, 'Batch must contain at least 1 event')
    .max(MAX_BATCH_SIZE, `Batch cannot exceed ${MAX_BATCH_SIZE} events`)
});

const optionalDateQueryField = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(new Date(val).getTime()), 'Must be a valid ISO-8601 date');

const eventListQuerySchema = paginationQuerySchema
  .extend({
    incidentId: z
      .string()
      .trim()
      .refine(
        (val) => val === 'null' || OBJECT_ID_REGEX.test(val),
        'incidentId must be a valid 24-char ObjectId or "null"'
      )
      .optional(),
    service: z
      .string()
      .trim()
      .toLowerCase()
      .regex(SERVICE_SLUG_REGEX, 'service must be a lowercase slug (2-64 chars)')
      .optional(),
    environment: z
      .preprocess(
        (val) => (typeof val === 'string' ? val.trim().toLowerCase() : val),
        environmentSchema
      )
      .optional(),
    category: z
      .preprocess(
        (val) => (typeof val === 'string' ? val.trim().toLowerCase().replace(/[\s-]+/g, '_') : val),
        eventCategorySchema
      )
      .optional(),
    severity: z
      .preprocess(
        (val) => (typeof val === 'string' ? val.trim().toLowerCase() : val),
        eventSeveritySchema
      )
      .optional(),
    eventType: z
      .string()
      .trim()
      .toLowerCase()
      .transform((val) => val.replace(/[\s-]+/g, '_'))
      .refine((val) => /^[a-z0-9_.:-]{2,80}$/.test(val), 'Invalid eventType')
      .optional(),
    from: optionalDateQueryField.optional(),
    to: optionalDateQueryField.optional(),
    sortBy: z.enum(['occurredAt', 'lastSeenAt', 'severity']).default('occurredAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc')
  })
  .superRefine((data, ctx) => {
    if (data.from && data.to) {
      if (new Date(data.from).getTime() > new Date(data.to).getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['from'],
          message: '"from" timestamp must be earlier than or equal to "to" timestamp'
        });
      }
    }
  });

module.exports = {
  SEVERITY_ALIAS_MAP,
  MAX_FUTURE_SKEW_MS,
  MAX_BATCH_SIZE,
  rawEventInputSchema,
  batchEventEnvelopeSchema,
  eventListQuerySchema,
  rawPayloadSchema
};
