import { Redis } from 'ioredis';
import { logger } from './logger.ts';

/**
 * Connection for publishing. It fails fast while Redis is down, because
 * nothing sent through it is essential: the reconciler queues lost jobs again.
 */
export async function createProducerConnection(url: string): Promise<Redis> {
  const redis = new Redis(url, { enableOfflineQueue: false, maxRetriesPerRequest: 1, lazyConnect: true });
  redis.on('error', (error) => logger.warn({ err: error }, 'Redis producer connection error'));
  await redis.connect();
  return redis;
}

/** Connection for blocking reads and subscriptions. It waits for Redis to come back. */
export function createConsumerConnection(url: string): Redis {
  const redis = new Redis(url, { maxRetriesPerRequest: null });
  redis.on('error', (error) => logger.warn({ err: error }, 'Redis consumer connection error'));
  return redis;
}
