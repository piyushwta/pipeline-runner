import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import type { WorkspaceEvent } from '../../src/modules/events/events.ts';
import { pipelineInput } from '../../src/modules/pipelines/pipeline-input.ts';
import type { PipelineRecord } from '../../src/modules/pipelines/pipeline-model.ts';
import { createPipeline } from '../../src/modules/pipelines/pipeline-store.ts';
import { Engine } from '../../src/modules/runs/engine.ts';
import { executeTask } from '../../src/modules/runs/executor.ts';
import { createTaskQueue, createTaskWorker, type TaskQueue } from '../../src/modules/runs/queue.ts';
import { Runs } from '../../src/modules/runs/run-model.ts';
import type { RunState, RunTrigger } from '../../src/modules/runs/state.ts';
import { createHttpClient } from '../../src/modules/tasks/http-client.ts';
import type { Email } from '../../src/modules/tasks/mailer.ts';
import { connectDb } from '../../src/platform/db.ts';
import { createConsumerConnection, createProducerConnection } from '../../src/platform/redis.ts';

const MONGO_URL = process.env.TEST_MONGO_URL ?? 'mongodb://localhost:27017';
const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379';
export const LEASE_MS = 600;

/** A real engine on real MongoDB and Redis, isolated by database and queue name. */
export async function createHarness() {
  const name = `test-${randomUUID()}`;
  await connectDb(`${MONGO_URL}/${name}`);
  const producer = await createProducerConnection(REDIS_URL);
  const queue = createTaskQueue(producer, name);
  const events: WorkspaceEvent[] = [];
  const emails: Email[] = [];
  const services = {
    http: createHttpClient(['127.0.0.1']),
    mailer: { send: async (email: Email) => void emails.push(email) },
  };
  const cleanups: (() => Promise<unknown>)[] = [];

  function createEngine(overrides: Partial<TaskQueue> = {}): Engine {
    return new Engine({
      queue: { ...queue, ...overrides },
      publish: async (event) => void events.push(event),
      leaseMs: LEASE_MS,
    });
  }
  const engine = createEngine();

  return {
    engine,
    events,
    emails,
    services,
    redis: producer,
    createEngine,

    startWorker(concurrency = 10): void {
      const connection = createConsumerConnection(REDIS_URL);
      const worker = createTaskWorker(connection, concurrency, (job) => executeTask(engine, services, job), name);
      cleanups.push(async () => {
        await worker.close();
        connection.disconnect();
      });
    },

    async createPipeline(tasks: object[]): Promise<PipelineRecord> {
      const input = pipelineInput.parse({ name: 'Test', tasks });
      return createPipeline('workspace', input);
    },

    startRun(pipeline: PipelineRecord, trigger: Partial<RunTrigger> = {}, using = engine): Promise<RunState> {
      return using.startRun(pipeline, { triggeredBy: 'Test', input: '{}', idempotencyKey: null, ...trigger });
    },

    async waitForRun(id: string, until = (run: RunState) => run.finishedAt !== null): Promise<RunState> {
      const deadline = Date.now() + 8_000;
      while (Date.now() < deadline) {
        const run = await Runs.findById(id).lean<RunState>();
        if (run && until(run)) return run;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`Timed out: ${JSON.stringify(await Runs.findById(id).lean())}`);
    },

    async close(): Promise<void> {
      for (const cleanup of cleanups) await cleanup();
      await queue.close();
      const keys = await producer.keys(`bull:${name}:*`);
      if (keys.length > 0) await producer.del(...keys);
      producer.disconnect();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    },
  };
}

export type Harness = Awaited<ReturnType<typeof createHarness>>;

export function simulate(id: string, dependsOn: string[] = [], options: Record<string, unknown> = {}) {
  const { durationMs = 0, failAttempts = 0, ...rest } = options;
  return { id, name: id, dependsOn, type: 'simulate', config: { durationMs, failAttempts }, ...rest };
}

export const taskOf = (run: RunState, id: string) => run.tasks.find((task) => task.id === id)!;
export const statusesOf = (run: RunState) => Object.fromEntries(run.tasks.map((t) => [t.id, t.status]));
