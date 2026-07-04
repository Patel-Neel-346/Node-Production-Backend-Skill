import { z } from 'zod';

/**
 * Fail-fast environment validation. Import this at the very top of your
 * entrypoint (before anything else reads process.env) so a missing or
 * malformed env var crashes on boot with a clear message — not three
 * services deep at 2am when someone finally hits the code path that
 * needed it. See references/api-design-express.md's `config/` folder note.
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),

    DATABASE_URL: z.string().url(),
    DB_POOL_MAX: z.coerce.number().int().positive().default(10),

    REDIS_URL: z.string().url().default('redis://localhost:6379'),

    // Comma-separated list, parsed below. Optional so local dev can default to '*'.
    ALLOWED_ORIGINS: z.string().optional(),

    // Only required in production — keeps local dev/test from needing every
    // secret wired up just to boot. See references/auth-authz.md.
    JWT_SECRET: z.string().min(32).optional(),

    // Optional infra — only required if the service actually uses them.
    KAFKA_BROKERS: z.string().optional(),
    RABBITMQ_URL: z.string().url().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && !env.JWT_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET is required when NODE_ENV=production',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    // Fail loud at boot. This should never be the difference between "the
    // server is running" and "the server is running but silently broken."
    console.error('❌ Invalid environment configuration:');
    console.error(parsed.error.flatten().fieldErrors);
    process.exit(1);
  }

  return parsed.data;
}

export const env = loadEnv();

/** Pre-parsed, ready-to-use — avoids re-splitting ALLOWED_ORIGINS wherever it's needed. */
export const allowedOrigins = env.ALLOWED_ORIGINS?.split(',') ?? undefined;
