import { config } from './platform/config.ts';
import { createHttpClient } from './modules/tasks/http-client.ts';
import { createSmtpMailer } from './modules/tasks/mailer.ts';
import { connectDb, disconnectDb } from './platform/db.ts';
import { Engine } from './modules/runs/engine.ts';
import { executeTask } from './modules/runs/executor.ts';
import { publishRunChanged } from './modules/events/events.ts';
import { logger } from './platform/logger.ts';
import { createTaskQueue, createTaskWorker } from './modules/runs/queue.ts';
import { createConsumerConnection, createProducerConnection } from './platform/redis.ts';

await connectDb(config.mongoUrl);
const producer = await createProducerConnection(config.redisUrl);
const consumer = createConsumerConnection(config.redisUrl);

const engine = new Engine({
  queue: createTaskQueue(producer),
  publish: (event) => publishRunChanged(producer, event),
  leaseMs: config.leaseMs,
});
const services = { http: createHttpClient(config.allowedPrivateHosts), mailer: createSmtpMailer(config.smtp) };
const worker = createTaskWorker(consumer, config.workerConcurrency, (job) => executeTask(engine, services, job));

let stopping = false;
let timer: NodeJS.Timeout;
async function reconcileForever(): Promise<void> {
  try {
    await engine.reconcile({ requeueAfterMs: config.reconcileIntervalMs });
  } catch (error) {
    logger.error({ err: error }, 'Reconcile failed');
  }
  if (!stopping) timer = setTimeout(reconcileForever, config.reconcileIntervalMs);
}
void reconcileForever();
logger.info({ concurrency: config.workerConcurrency }, 'Worker ready');

// Let running tasks finish. If they outlast the container's grace period, the
// kill looks like a crash and their leases expire.
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info('Worker stopping');
  clearTimeout(timer);
  await worker.close();
  await disconnectDb();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
