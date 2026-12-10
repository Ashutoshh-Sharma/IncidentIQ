const { z } = require('zod');
const {
  paginationQuerySchema,
  timelinePaginationQuerySchema,
  environmentSchema,
  incidentStatusSchema,
  incidentSeveritySchema,
  eventCategorySchema,
  eventSeveritySchema,
  serviceSlugSchema,
  noteBodySchema,
  actorSchema
} = require('./common');
const { CAUSAL_ROLES } = require('../models');
const { RULE_IDS } = require('../services/rootCauseEngine');

const incidentListQuerySchema = paginationQuerySchema.extend({
  status: incidentStatusSchema.optional(),
  severity: incidentSeveritySchema.optional(),
  environment: environmentSchema.optional(),
  service: serviceSlugSchema.optional(),
  search: z.string().trim().min(1).max(120).optional(),
  sortBy: z.enum(['lastEventAt', 'startedAt', 'severity']).default('lastEventAt'),
  sortOrder: z.enum(['asc', 'desc']).optional()
});

const incidentTimelineQuerySchema = timelinePaginationQuerySchema.extend({
  service: serviceSlugSchema.optional(),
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
  causalRole: z.enum(CAUSAL_ROLES).optional()
});

const createIncidentNoteSchema = z.object({
  body: noteBodySchema,
  author: actorSchema.optional().default('oncall-engineer')
});

const updateIncidentStatusSchema = z.object({
  status: incidentStatusSchema,
  actor: actorSchema.optional().default('oncall-engineer'),
  reason: z.string().trim().max(500).optional().default('')
});

const rootCauseActionSchema = z
  .object({
    ruleId: z
      .enum(RULE_IDS, {
        errorMap: () => ({ message: `ruleId must be one of: ${RULE_IDS.join(', ')}` })
      })
      .optional(),
    action: z.enum(['confirm', 'dismiss', 'unconfirm']),
    actor: actorSchema.optional().default('oncall-engineer'),
    note: z.string().trim().max(2000).optional().default('')
  })
  .superRefine((data, ctx) => {
    if ((data.action === 'confirm' || data.action === 'dismiss') && !data.ruleId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ruleId'],
        message: `ruleId is required when action is "${data.action}"`
      });
    }
  });

module.exports = {
  incidentListQuerySchema,
  incidentTimelineQuerySchema,
  createIncidentNoteSchema,
  updateIncidentStatusSchema,
  rootCauseActionSchema
};
