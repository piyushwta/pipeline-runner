import { setTimeout as sleep } from 'node:timers/promises';
import { isDuplicateKey, newId } from '../../platform/db.ts';
import { logger } from '../../platform/logger.ts';
import type { WorkspaceEvent } from '../events/events.ts';
import type { PipelineRecord } from '../pipelines/pipeline-model.ts';
import type { TaskJob, TaskQueue } from './queue.ts';
import { Runs } from './run-model.ts';
import {
  claimTask,
  createRun,
  expireLeases,
  finishTask,
  renewLease,
  type RunState,
  type RunTrigger,
  type TaskResult,
  type TaskState,
} from './state.ts';

const MAX_WRITE_ATTEMPTS = 100;

interface EngineDeps {
  queue: TaskQueue;
  publish: (event: WorkspaceEvent) => Promise<void>;
  leaseMs: number;
}

/**
 * Applies state machine steps to stored runs.
 *
 * MongoDB is the source of truth. The queue and the change events are sent
 * after the write and may be lost. `reconcile` repairs the queue, and the UI
 * also polls slowly while a run is active.
 */
export class Engine {
  readonly #deps: EngineDeps;

  constructor(deps: EngineDeps) {
    this.#deps = deps;
  }

  get leaseMs(): number {
    return this.#deps.leaseMs;
  }

  /** Returns the existing run if this idempotency key already started one. */
  async startRun(pipeline: PipelineRecord, trigger: RunTrigger): Promise<RunState> {
    const run = createRun(newId(), pipeline, trigger, new Date());
    try {
      await Runs.create(run);
    } catch (error) {
      const { idempotencyKey } = trigger;
      const existing =
        isDuplicateKey(error) && idempotencyKey !== null
          ? await Runs.findOne({ pipelineId: pipeline._id, idempotencyKey }).lean<RunState>()
          : null;
      if (existing) return existing;
      throw error;
    }
    await this.#announce(run, run.tasks.filter(isQueued));
    return run;
  }

  /** Returns the run with the task claimed, or null if this job is stale or a duplicate. */
  async claim(job: TaskJob, owner: string): Promise<RunState | null> {
    return this.#transition(job.runId, (draft, now) =>
      claimTask(draft, { ...job, owner, leaseMs: this.leaseMs }, now),
    );
  }

  /** Returns false if the lease was lost, in which case the worker must stop. */
  async renew(runId: string, taskId: string, owner: string): Promise<boolean> {
    const run = await this.#transition(
      runId,
      (draft, now) => renewLease(draft, { taskId, owner, leaseMs: this.leaseMs }, now),
      { announce: false },
    );
    return run !== null;
  }

  /** Returns false if the lease was lost, in which case the result is dropped. */
  async finish(runId: string, taskId: string, owner: string, result: TaskResult): Promise<boolean> {
    const run = await this.#transition(runId, (draft, now) => finishTask(draft, { taskId, owner, result }, now));
    return run !== null;
  }

  /**
   * Repairs what a crash or a Redis outage left behind: fails attempts whose
   * worker vanished, and queues tasks whose job never reached Redis. Any
   * number of workers can do this at once.
   */
  async reconcile({ requeueAfterMs }: { requeueAfterMs: number }): Promise<void> {
    const active = Runs.find({ status: { $in: ['queued', 'running'] } }, { _id: 1 }).lean().cursor();
    for await (const { _id } of active) {
      try {
        await this.#transition(_id, expireLeases);
        const run = await Runs.findById(_id).lean<RunState>();
        const overdue = Date.now() - requeueAfterMs;
        const lost = run?.tasks.filter((task) => isQueued(task) && task.availableAt!.getTime() <= overdue);
        if (run && lost?.length) await this.#deps.queue.enqueue(toJobs(run, lost));
      } catch (error) {
        logger.error({ err: error, runId: _id }, 'Could not reconcile run');
      }
    }
  }

  /**
   * Load, change, save if nobody else saved in between, otherwise start over.
   * Returns null if the run is gone or `step` declined to change it.
   */
  async #transition(
    runId: string,
    step: (run: RunState, now: Date) => boolean,
    { announce = true } = {},
  ): Promise<RunState | null> {
    for (let i = 0; i < MAX_WRITE_ATTEMPTS; i++) {
      const run = await Runs.findById(runId).lean<RunState>();
      if (!run) return null;

      const alreadyQueued = new Set(run.tasks.filter(isQueued).map(attemptKey));
      if (!step(run, new Date())) return null;

      const { version } = run;
      run.version += 1;
      const { matchedCount } = await Runs.replaceOne({ _id: runId, version }, run);
      if (matchedCount === 1) {
        if (announce) {
          const newlyQueued = run.tasks.filter((task) => isQueued(task) && !alreadyQueued.has(attemptKey(task)));
          await this.#announce(run, newlyQueued);
        }
        return run;
      }
      await sleep(Math.random() * 20);
    }
    throw new Error(`Run ${runId} is too contended to update`);
  }

  /** Never throws: the write already happened, and `reconcile` covers a lost job. */
  async #announce(run: RunState, newlyQueued: TaskState[]): Promise<void> {
    const results = await Promise.allSettled([
      this.#deps.queue.enqueue(toJobs(run, newlyQueued)),
      this.#deps.publish({ workspaceId: run.workspaceId, runId: run._id, pipelineId: run.pipelineId }),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') {
        logger.warn({ err: result.reason, runId: run._id }, 'Could not announce run change');
      }
    }
  }
}

const isQueued = (task: TaskState): boolean => task.status === 'queued';
const attemptKey = (task: TaskState): string => `${task.id}:${task.attempt}`;

function toJobs(run: RunState, tasks: TaskState[]) {
  return tasks.map((task) => ({
    runId: run._id,
    taskId: task.id,
    attempt: task.attempt,
    delayMs: Math.max(0, task.availableAt!.getTime() - Date.now()),
  }));
}
