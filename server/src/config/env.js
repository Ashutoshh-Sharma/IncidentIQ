const path = require('path');
const dotenv = require('dotenv');
const { z } = require('zod');

// Load from server/.env first, then repository root .env (without overriding existing process.env)
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    MONGODB_URI: z
      .string()
      .trim()
      .refine(
        (val) => val.startsWith('mongodb://') || val.startsWith('mongodb+srv://'),
        'MONGODB_URI must start with mongodb:// or mongodb+srv://'
      )
      .optional(),
    USE_IN_MEMORY_DB: z
      .preprocess((val) => {
        if (typeof val === 'boolean') return val;
        if (typeof val === 'string') return val.trim().toLowerCase() === 'true';
        return false;
      }, z.boolean())
      .default(false),
    CORS_ORIGIN: z.string().trim().min(1).default('http://localhost:5173'),
    JSON_BODY_LIMIT: z.string().trim().min(1).default('1mb')
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && data.USE_IN_MEMORY_DB) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['USE_IN_MEMORY_DB'],
        message: 'USE_IN_MEMORY_DB cannot be enabled in production'
      });
    }
    if (data.NODE_ENV !== 'test' && !data.MONGODB_URI && !data.USE_IN_MEMORY_DB) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MONGODB_URI'],
        message: 'MONGODB_URI is required when NODE_ENV is not "test"'
      });
    }
  });

function loadEnv(rawEnv = process.env) {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}

module.exports = {
  loadEnv,
  envSchema
};
