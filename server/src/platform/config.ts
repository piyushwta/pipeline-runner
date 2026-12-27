import { z } from 'zod';

const env = z
  .object({
    PORT: z.coerce.number().int().default(3000),
    MONGO_URL: z.string().default('mongodb://localhost:27017/pipeline-runner'),
    REDIS_URL: z.string().default('redis://localhost:6379'),
    LOG_LEVEL: z.string().default('info'),
    /** Tasks one worker process runs at the same time. */
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).default(10),
    /** How long a worker may be silent before its tasks are given up on. */
    LEASE_MS: z.coerce.number().int().min(300).default(15_000),
    RECONCILE_INTERVAL_MS: z.coerce.number().int().min(100).default(5_000),
    /** Send cookies over HTTPS only. Turn on wherever the app has a real domain. */
    COOKIE_SECURE: z.stringbool().default(false),
    /** Reverse proxies in front of the API. Needed to see real client addresses. */
    TRUSTED_PROXIES: z.coerce.number().int().min(0).default(0),
    SMTP_HOST: z.string().default('localhost'),
    SMTP_PORT: z.coerce.number().int().default(1025),
    SMTP_USER: z.string().default(''),
    SMTP_PASS: z.string().default(''),
    MAIL_FROM: z.string().default('Pipeline Runner <no-reply@pipeline-runner.example>'),
    /** Internal hosts that HTTP tasks may call, separated by commas. All others are blocked. */
    HTTP_ALLOWED_PRIVATE_HOSTS: z.string().default(''),
    /** Adds the QuickBite demo workspace, which opens without a password. */
    DEMO_MODE: z.stringbool().default(false),
    DEMO_WEBHOOK_TOKEN: z.string().min(1).default('quickbite-demo-orders'),
    /** The demo shop as the worker reaches it, and as a browser does. */
    DEMO_SHOP_URL: z.string().default('http://localhost:4000'),
    DEMO_SHOP_PUBLIC_URL: z.string().default('http://localhost:4000'),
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
  cookieSecure: env.COOKIE_SECURE,
  trustedProxies: env.TRUSTED_PROXIES,
  smtp: {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: env.MAIL_FROM,
  },
  allowedPrivateHosts: env.HTTP_ALLOWED_PRIVATE_HOSTS.split(',').map((host) => host.trim()).filter(Boolean),
  demo: env.DEMO_MODE
    ? {
        webhookToken: env.DEMO_WEBHOOK_TOKEN,
        shopUrl: env.DEMO_SHOP_URL,
        publicShopUrl: env.DEMO_SHOP_PUBLIC_URL,
      }
    : null,
};
