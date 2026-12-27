import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { logger } from '../../platform/logger.ts';

export const TASK_QUEUE = 'tasks';

/** A pointer to work. The run document decides whether it is still valid. */
export interface TaskJob {
  runId: string;
  taskId: string;
  attempt: number;
}

export interface TaskQueue {
  enqueue(jobs: (TaskJob & { delayMs: number })[]): Promise<void>;
}

export function createTaskQueue(connection: Redis, name = TASK_QUEUE): TaskQueue & { close(): Promise<void> } {
  const queue = new Queue<TaskJob>(name, { connection });
  queue.on('error', (error) => logger.warn({ err: error }, 'Task queue error'));
  return {
    async enqueue(jobs) {
      if (jobs.length === 0) return;
      await queue.addBulk(
        jobs.map(({ delayMs, ...data }) => ({
          name: 'run-task',
          data,
          opts: {
            // BullMQ ignores an id it already holds, so enqueueing twice is safe.
            jobId: `${data.runId}-${data.taskId}-${data.attempt}`,
            delay: delayMs,
            // Retries belong to the engine, which records them in the run.
            attempts: 1,
            // A removed job frees its id, so the reconciler can add it again.
            removeOnComplete: true,
            removeOnFail: true,
          },
        })),
      );
    },
    close: () => queue.close(),
  };
}

export function createTaskWorker(
  connection: Redis,
  concurrency: number,
  handle: (job: TaskJob) => Promise<void>,
  name = TASK_QUEUE,
): Worker<TaskJob> {
  const worker = new Worker<TaskJob>(name, (job) => handle(job.data), { connection, concurrency });
  worker.on('error', (error) => logger.warn({ err: error }, 'Worker error'));
  worker.on('failed', (job, error) => logger.error({ err: error, job: job?.data }, 'Task job crashed'));
  return worker;
}
