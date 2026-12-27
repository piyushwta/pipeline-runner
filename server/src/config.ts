import { z } from 'zod';

const env = z
  .object({
    PORT: z.coerce.number().int().default(3000),
    MONGO_URL: z.string().default('mongodb://localhost:27017/pipelines'),
    REDIS_URL: z.string().default('redis://localhost:6379'),
    LOG_LEVEL: z.string().default('info'),
    /** Tasks one worker process runs at the same time. */
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).default(10),
    /** How long a worker may be silent before its tasks are given up on. */
    LEASE_MS: z.coerce.number().int().min(300).default(15_000),
    RECONCILE_INTERVAL_MS: z.coerce.number().int().min(100).default(5_000),
    SEED_DEMO: z.stringbool().default(false),
  })
  .parse(process.env);

export const config = {
  port: env.PORT,
  mongoUrl: env.MONGO_URL,
  redisUrl: env.REDIS_URL,
  logLevel: env.LOG_LEVEL,
  workerConcurrency: env.WORKER_CONCURRENCY,
  leaseMs: env.LEASE_MS,
  reconcileIntervalMs: env.RECONCILE_INTERVAL_MS,
  seedDemo: env.SEED_DEMO,
};
