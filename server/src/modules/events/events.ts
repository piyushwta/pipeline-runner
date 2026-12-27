import type { Redis } from 'ioredis';
import type { RunChangedEvent } from '../../contract.ts';

/** What travels between processes. The workspace decides which browsers may hear about it. */
export interface WorkspaceEvent extends RunChangedEvent {
  workspaceId: string;
}

const CHANNEL = 'run-changed';

export async function publishRunChanged(redis: Redis, event: WorkspaceEvent): Promise<void> {
  await redis.publish(CHANNEL, JSON.stringify(event));
}

export async function subscribeToRunChanges(
  redis: Redis,
  listener: (event: WorkspaceEvent) => void,
): Promise<void> {
  redis.on('message', (channel, message) => {
    if (channel === CHANNEL) listener(JSON.parse(message) as WorkspaceEvent);
  });
  await redis.subscribe(CHANNEL);
}
