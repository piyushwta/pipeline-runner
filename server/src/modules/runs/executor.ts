import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { logger } from '../../platform/logger.ts';
import type { TaskJob } from './queue.ts';
import type { Engine } from './engine.ts';
import { runHandler } from '../tasks/handlers.ts';
import type { TaskResult } from './state.ts';

/** Runs one attempt from claim to recorded result. */
export async function executeTask(engine: Engine, job: TaskJob): Promise<void> {
  const owner = randomUUID();
  const log = logger.child(job);

  const task = await engine.claim(job, owner);
  if (!task) {
    log.debug('Ignored a stale or duplicate job');
    return;
  }

  const finished = new AbortController();
  const leaseLost = new AbortController();
  void keepLease(engine, job, owner, finished.signal, leaseLost);
  const timeout = AbortSignal.timeout(task.timeoutMs);
  const signal = AbortSignal.any([timeout, leaseLost.signal]);

  let result: TaskResult;
  try {
    // The race ends the attempt on time even if a handler ignores its signal.
    const output = await Promise.race([runHandler(task, job.attempt, signal), rejectOnAbort(signal)]);
    result = { ok: true, output };
  } catch (error) {
    result = {
      ok: false,
      error: timeout.aborted ? `Timed out after ${task.timeoutMs} ms` : describeError(error),
    };
  }

  // The lease is still being renewed here, so a database outage has a chance to pass.
  const recorded = await recordResult(engine, job, owner, result, leaseLost.signal);
  finished.abort();
  if (!recorded) log.warn('Lost the lease, so the result was dropped');
  else log.info({ result }, 'Task attempt finished');
}

/** Retries until the result is saved. Giving up early would report finished work as failed. */
async function recordResult(
  engine: Engine,
  { runId, taskId }: TaskJob,
  owner: string,
  result: TaskResult,
  leaseLost: AbortSignal,
): Promise<boolean> {
  while (!leaseLost.aborted) {
    try {
      return await engine.finish(runId, taskId, owner, result);
    } catch (error) {
      logger.warn({ err: error, runId, taskId }, 'Could not save the result, trying again');
      await sleep(Math.min(1_000, engine.leaseMs / 10));
    }
  }
  return false;
}

/** Renews the lease until the attempt finishes, and aborts it if the lease is lost. */
async function keepLease(
  engine: Engine,
  { runId, taskId }: TaskJob,
  owner: string,
  finished: AbortSignal,
  leaseLost: AbortController,
): Promise<void> {
  let renewedAt = Date.now();
  while (!finished.aborted) {
    await sleep(engine.leaseMs / 3, undefined, { signal: finished }).catch(() => {});
    if (finished.aborted) return;
    try {
      const attemptedAt = Date.now();
      if (!(await engine.renew(runId, taskId, owner))) return leaseLost.abort();
      renewedAt = attemptedAt;
    } catch (error) {
      logger.warn({ err: error, runId, taskId }, 'Could not renew lease');
      if (Date.now() - renewedAt >= engine.leaseMs) return leaseLost.abort();
    }
  }
}

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

/** fetch reports "fetch failed" and hides the useful part in `cause`. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (!(error.cause instanceof Error)) return error.message;
  const detail = error.cause.message || (error.cause as NodeJS.ErrnoException).code;
  return detail ? `${error.message}: ${detail}` : error.message;
}
