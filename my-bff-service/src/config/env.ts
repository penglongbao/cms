import { z } from 'zod';

const boolFromString = z
  .string()
  .transform((value) => value.trim().toLowerCase())
  .pipe(z.enum(['true', 'false']))
  .transform((value) => value === 'true');

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  BFF_GLOBAL_PREFIX: z.string().trim().min(1).default('basic-api'),

  CORS_ORIGIN: z
    .string()
    .optional()
    .transform((value) => (value ?? '').trim())
    .transform((value) =>
      value
        ? value
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
        : [],
    ),
  CORS_CREDENTIALS: boolFromString.default('false'),

  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  STRAPI_BASE_URL: z.string().url().default('http://localhost:1337'),
  STRAPI_ARTICLES_PATH: z.string().trim().min(1).default('/api/articles'),

  // Optional: point to local Strapi project folder to provide better self-test hints in monorepos.
  STRAPI_PROJECT_PATH: z
    .string()
    .optional()
    .transform((value) => (value ?? '').trim())
    .transform((value) => (value ? value : undefined)),
});

export type AppEnv = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>) {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment variables:\n${message}`);
  }
  return parsed.data;
}
