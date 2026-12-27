import { fileURLToPath } from 'node:url';
import { config } from './platform/config.ts';
import { connectDb, disconnectDb } from './platform/db.ts';
import { Engine } from './modules/runs/engine.ts';
import { publishRunChanged, subscribeToRunChanges } from './modules/events/events.ts';
import { createApp } from './app.ts';
import { EventStream } from './modules/events/event-stream.ts';
import { logger } from './platform/logger.ts';
import { createTaskQueue } from './modules/runs/queue.ts';
import { createConsumerConnection, createProducerConnection } from './platform/redis.ts';
import { addDemoPipelines, closeDemoWorkspace, seedDemoWorkspace } from './modules/demo/seed.ts';

await connectDb(config.mongoUrl);
const { demo } = config;
const demoUserId = demo && (await seedDemoWorkspace(demo));
if (!demo) await closeDemoWorkspace();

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
const app = createApp({
  engine,
  events,
  redis: producer,
  cookieSecure: config.cookieSecure,
  trustedProxies: config.trustedProxies,
  demo: demo && demoUserId ? { userId: demoUserId, shopUrl: demo.publicShopUrl } : null,
  onWorkspaceCreated: async (workspaceId) => {
    if (!demo) return;
    // The account works without the examples, so do not fail the sign-up over them.
    await addDemoPipelines(workspaceId, demo.shopUrl).catch((error: unknown) =>
      logger.error({ err: error, workspaceId }, 'Could not add the example pipelines'),
    );
  },
  webRoot,
});
const server = app.listen(config.port, (error) => {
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
