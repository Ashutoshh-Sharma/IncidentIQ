const { z } = require('zod');
const { environmentSchema } = require('./common');

const runSimulationSchema = z.object({
  scenarioId: z.string().trim().min(1, 'scenarioId is required').max(80),
  environment: z
    .preprocess(
      (val) => (typeof val === 'string' ? val.trim().toLowerCase() : val),
      environmentSchema
    )
    .optional()
    .default('sandbox')
});

const resetSimulationSchema = z
  .object({
    runId: z
      .string()
      .trim()
      .regex(/^sim-[A-Za-z0-9_-]{4,64}$/, 'Invalid simulation runId format')
      .optional(),
    environment: z
      .preprocess(
        (val) => (typeof val === 'string' ? val.trim().toLowerCase() : val),
        environmentSchema
      )
      .optional()
  })
  .optional()
  .default({});

module.exports = {
  runSimulationSchema,
  resetSimulationSchema
};
