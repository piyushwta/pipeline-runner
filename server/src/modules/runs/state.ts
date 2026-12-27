/**
 * The run state machine. Every function here is pure apart from mutating the
 * run it is given: no database, no queue, no clock. The engine loads a run,
 * applies one of these, and saves the result atomically (see engine.ts).
 *
 *   pending ──> queued ──> running ──> succeeded
 *      │           ^          ├──────> failed
 *      │           └──retry───┘
 *      └──> skipped  (something it depends on failed or was skipped)
 */
import type { RunStatus, TaskDefinition, TaskStatus } from '../../contract.ts';

export interface Attempt {
  number: number;
  startedAt: Date;
  finishedAt: Date;
  error: string | null;
}

/** Proof that one worker owns one attempt. It expires unless renewed. */
export interface Lease {
  owner: string;
  expiresAt: Date;
}

export type TaskState = TaskDefinition & {
  status: TaskStatus;
  attempt: number;
  availableAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  error: string | null;
  output: string | null;
  result: string | null;
  lease: Lease | null;
  attempts: Attempt[];
};

export interface RunState {
  _id: string;
  workspaceId: string;
  pipelineId: string;
  pipelineName: string;
  triggeredBy: string;
  input: string;
  /** Two events with the same key start one run. */
  idempotencyKey: string | null;
  status: RunStatus;
  tasks: TaskState[];
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  /** Incremented on every write. Used for optimistic concurrency. */
  version: number;
}

const MAX_MESSAGE_LENGTH = 2_000;
const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 30_000;

export function retryDelayMs(failedAttempt: number): number {
  return Math.min(RETRY_BASE_MS * 2 ** (failedAttempt - 1), RETRY_MAX_MS);
}

export interface RunTrigger {
  triggeredBy: string;
  input: string;
  idempotencyKey: string | null;
}

export function createRun(
  id: string,
  pipeline: { _id: string; workspaceId: string; name: string; tasks: TaskDefinition[] },
  trigger: RunTrigger,
  now: Date,
): RunState {
  const run: RunState = {
    _id: id,
    workspaceId: pipeline.workspaceId,
    pipelineId: pipeline._id,
    pipelineName: pipeline.name,
    ...trigger,
    status: 'queued',
    tasks: pipeline.tasks.map((task) => ({
      ...task,
      status: 'pending',
      attempt: 0,
      availableAt: null,
      startedAt: null,
      finishedAt: null,
      error: null,
      output: null,
      result: null,
      lease: null,
      attempts: [],
    })),
    createdAt: now,
    startedAt: null,
    finishedAt: null,
    version: 0,
  };
  settle(run, now);
  return run;
}

/** Takes ownership of a queued attempt. False means it is not there to take. */
export function claimTask(
  run: RunState,
  claim: { taskId: string; attempt: number; owner: string; leaseMs: number },
  now: Date,
): boolean {
  const task = run.tasks.find(({ id }) => id === claim.taskId);
  if (!task || task.status !== 'queued' || task.attempt !== claim.attempt) return false;

  task.status = 'running';
  task.startedAt = now;
  task.finishedAt = null;
  task.lease = { owner: claim.owner, expiresAt: new Date(now.getTime() + claim.leaseMs) };
  run.status = 'running';
  run.startedAt ??= now;
  return true;
}

export function renewLease(
  run: RunState,
  { taskId, owner, leaseMs }: { taskId: string; owner: string; leaseMs: number },
  now: Date,
): boolean {
  const task = findOwned(run, taskId, owner);
  if (!task) return false;
  task.lease = { owner, expiresAt: new Date(now.getTime() + leaseMs) };
  return true;
}

export type TaskResult =
  | { ok: true; output: string; result: string }
  | { ok: false; error: string; retryable: boolean };

/**
 * Records how an attempt ended and works out what follows from it. Only the
 * lease owner may do this, so a worker that was presumed dead cannot come back
 * and overwrite a newer attempt.
 */
export function finishTask(
  run: RunState,
  { taskId, owner, result }: { taskId: string; owner: string; result: TaskResult },
  now: Date,
): boolean {
  const task = findOwned(run, taskId, owner);
  if (!task) return false;
  endAttempt(task, result, now);
  settle(run, now);
  return true;
}

/** Fails attempts whose worker stopped renewing its lease. */
export function expireLeases(run: RunState, now: Date): boolean {
  const expired = run.tasks.filter(
    (task) => task.status === 'running' && task.lease !== null && task.lease.expiresAt <= now,
  );
  if (expired.length === 0) return false;
  for (const task of expired) {
    const error = 'The worker running this task stopped responding';
    endAttempt(task, { ok: false, error, retryable: true }, now);
  }
  settle(run, now);
  return true;
}

function findOwned(run: RunState, taskId: string, owner: string): TaskState | undefined {
  return run.tasks.find(
    (task) => task.id === taskId && task.status === 'running' && task.lease?.owner === owner,
  );
}

function endAttempt(task: TaskState, result: TaskResult, now: Date): void {
  const error = result.ok ? null : result.error.slice(0, MAX_MESSAGE_LENGTH);
  task.attempts.push({
    number: task.attempt,
    startedAt: task.startedAt ?? now,
    finishedAt: now,
    error,
  });
  task.lease = null;
  task.error = error;
  task.finishedAt = now;

  if (result.ok) {
    task.status = 'succeeded';
    task.output = result.output.slice(0, MAX_MESSAGE_LENGTH);
    task.result = result.result;
  } else if (result.retryable && task.attempt < task.maxAttempts) {
    // The last error stays visible while the task waits to retry.
    queueTask(task, new Date(now.getTime() + retryDelayMs(task.attempt)));
  } else {
    task.status = 'failed';
  }
}

function queueTask(task: TaskState, availableAt: Date): void {
  task.status = 'queued';
  task.attempt += 1;
  task.availableAt = availableAt;
}

/**
 * Applies the consequences of finished tasks: queues what is now ready, skips
 * what can no longer run, and closes the run once nothing is left to do.
 */
function settle(run: RunState, now: Date): void {
  const byId = new Map(run.tasks.map((task) => [task.id, task]));

  // A skip can cause further skips, so repeat until a pass changes nothing.
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of run.tasks) {
      if (task.status !== 'pending') continue;
      const dependencies = task.dependsOn.map((id) => byId.get(id)!);
      const blocker = dependencies.find(({ status }) => status === 'failed' || status === 'skipped');
      if (blocker) {
        task.status = 'skipped';
        task.error = `Skipped because "${blocker.name}" ${blocker.status === 'failed' ? 'failed' : 'was skipped'}`;
        changed = true;
      } else if (dependencies.every(({ status }) => status === 'succeeded')) {
        queueTask(task, now);
        changed = true;
      }
    }
  }

  const isDone = run.tasks.every(({ status }) => ['succeeded', 'failed', 'skipped'].includes(status));
  if (isDone) {
    run.status = run.tasks.some(({ status }) => status === 'failed') ? 'failed' : 'succeeded';
    run.finishedAt = now;
  }
}
