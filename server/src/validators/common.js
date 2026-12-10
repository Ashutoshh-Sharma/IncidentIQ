const { z } = require('zod');
const {
  ENVIRONMENTS,
  INCIDENT_STATUSES,
  INCIDENT_SEVERITIES,
  EVENT_CATEGORIES,
  EVENT_SEVERITIES,
  MAX_ATTRIBUTES_BYTES,
  MAX_RAW_PAYLOAD_BYTES
} = require('../models');

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const SERVICE_SLUG_REGEX = /^[a-z0-9][a-z0-9-_]{1,63}$/;
const CORRELATION_TOKEN_REGEX = /^[A-Za-z0-9._:-]{3,128}$/;

const objectIdSchema = z.string().trim().regex(OBJECT_ID_REGEX, 'Must be a valid 24-char ObjectId');

const objectIdParamSchema = z.object({
  id: objectIdSchema
});

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1, 'page must be >= 1').default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, 'limit must be >= 1')
    .max(100, 'limit must not exceed 100')
    .default(20)
});

const timelinePaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1, 'page must be >= 1').default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, 'limit must be >= 1')
    .max(500, 'limit must not exceed 500')
    .default(200)
});

const environmentSchema = z.enum(ENVIRONMENTS);
const incidentStatusSchema = z.enum(INCIDENT_STATUSES);
const incidentSeveritySchema = z.enum(INCIDENT_SEVERITIES);
const eventCategorySchema = z.enum(EVENT_CATEGORIES);
const eventSeveritySchema = z.enum(EVENT_SEVERITIES);

const serviceSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(SERVICE_SLUG_REGEX, 'Service must be a lowercase slug (2-64 chars: a-z, 0-9, -, _)');

const correlationTokenSchema = z
  .string()
  .trim()
  .regex(
    CORRELATION_TOKEN_REGEX,
    'Token must be 3-128 chars matching [A-Za-z0-9._:-] with no whitespace'
  );

const noteBodySchema = z.string().trim().min(1, 'Note body cannot be empty').max(2000);
const actorSchema = z.string().trim().min(1).max(80).default('oncall-engineer');

function boundedRecordSchema(maxBytes) {
  return z
    .record(z.string(), z.unknown())
    .refine(
      (obj) => Buffer.byteLength(JSON.stringify(obj), 'utf8') <= maxBytes,
      `Serialized JSON must not exceed ${maxBytes} bytes`
    );
}

const attributesSchema = boundedRecordSchema(MAX_ATTRIBUTES_BYTES);
const rawPayloadSchema = boundedRecordSchema(MAX_RAW_PAYLOAD_BYTES);

module.exports = {
  OBJECT_ID_REGEX,
  SERVICE_SLUG_REGEX,
  CORRELATION_TOKEN_REGEX,
  objectIdSchema,
  objectIdParamSchema,
  paginationQuerySchema,
  timelinePaginationQuerySchema,
  environmentSchema,
  incidentStatusSchema,
  incidentSeveritySchema,
  eventCategorySchema,
  eventSeveritySchema,
  serviceSlugSchema,
  correlationTokenSchema,
  noteBodySchema,
  actorSchema,
  boundedRecordSchema,
  attributesSchema,
  rawPayloadSchema
};
