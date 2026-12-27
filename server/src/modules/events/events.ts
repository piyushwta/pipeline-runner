import type { Redis } from 'ioredis';
import type { RunChangedEvent } from '../../contract.ts';

const CHANNEL = 'run-changed';

export async function publishRunChanged(redis: Redis, event: RunChangedEvent): Promise<void> {
  await redis.publish(CHANNEL, JSON.stringify(event));
}

export async function subscribeToRunChanges(
  redis: Redis,
  listener: (event: RunChangedEvent) => void,
): Promise<void> {
  redis.on('message', (channel, message) => {
    if (channel === CHANNEL) listener(JSON.parse(message) as RunChangedEvent);
  });
  await redis.subscribe(CHANNEL);
}
