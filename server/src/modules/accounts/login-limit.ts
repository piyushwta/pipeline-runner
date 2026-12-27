import type { Redis } from 'ioredis';
import { HttpError } from '../../platform/http.ts';
import { logger } from '../../platform/logger.ts';

const WINDOW_SECONDS = 15 * 60;
const MAX_ATTEMPTS = 10;

/** Slows down password guessing. The count lives in Redis, so all API processes share it. */
export function createLoginLimit(redis: Redis) {
  return {
    async check(key: string): Promise<void> {
      let attempts = 0;
      try {
        const results = await redis
          .multi()
          .set(`login:${key}`, 0, 'EX', WINDOW_SECONDS, 'NX')
          .incr(`login:${key}`)
          .exec();
        attempts = Number(results?.[1]?.[1] ?? 0);
      } catch (error) {
        // People can still log in while Redis is down.
        logger.warn({ err: error }, 'Could not check the login limit');
      }
      if (attempts > MAX_ATTEMPTS) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes');
    },

    /** Call after a successful login, so that only failures add up. */
    async clear(key: string): Promise<void> {
      await redis.del(`login:${key}`).catch(() => {});
    },
  };
}
