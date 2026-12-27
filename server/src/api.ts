import { fileURLToPath } from 'node:url';
import { config } from './config.ts';
import { connectDb, disconnectDb } from './db.ts';
import { Engine } from './engine/engine.ts';
import { publishRunChanged, subscribeToRunChanges } from './events.ts';
import { createApp } from './http/app.ts';
import { EventStream } from './http/event-stream.ts';
import { logger } from './logger.ts';
import { createTaskQueue } from './queue.ts';
import { createConsumerConnection, createProducerConnection } from './redis.ts';
import { seedDemoPipelines } from './seed.ts';

await connectDb(config.mongoUrl);
if (config.seedDemo) await seedDemoPipelines();

const producer = await createProducerConnection(config.redisUrl);
const subscriber = createConsumerConnection(config.redisUrl);
const events = new EventStream();
await subscribeToRunChanges(subscriber, (event) => events.broadcast(event));

const engine = new Engine({
  queue: createTaskQueue(producer),
  publish: (event) => publishRunChanged(producer, event),
  leaseMs: config.leaseMs,
});
const webRoot = fileURLToPath(new URL('../../web/dist', import.meta.url));
const server = createApp({ engine, events, webRoot }).listen(config.port, (error) => {
  if (error) throw error;
  logger.info(`Listening on http://localhost:${config.port}`);
});

function shutdown(): void {
  logger.info('API stopping');
  events.close();
  server.close(async () => {
    await disconnectDb();
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
