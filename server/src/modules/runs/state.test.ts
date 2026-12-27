import { describe, expect, it } from 'vitest';
import type { TaskDefinition } from '../../contract.ts';
import {
  claimTask,
  createRun,
  expireLeases,
  finishTask,
  renewLease,
  type RunState,
} from './state.ts';

const LEASE_MS = 1_000;
const trigger = { triggeredBy: 'Test', input: '{}', idempotencyKey: null };
const at = (ms: number) => new Date(1_000_000 + ms);

/** Builds a run from { taskId: dependencies }. */
function runOf(graph: Record<string, string[]>, overrides: Partial<TaskDefinition> = {}): RunState {
  const tasks = Object.entries(graph).map(
    ([id, dependsOn]) =>
      ({
        id,
        name: id,
        dependsOn,
        type: 'simulate',
        config: { durationMs: 0, failAttempts: 0 },
        maxAttempts: 1,
        timeoutMs: 1_000,
        ...overrides,
      }) as TaskDefinition,
  );
  return createRun('run', { _id: 'pipeline', workspaceId: 'workspace', name: 'Pipeline', tasks }, trigger, at(0));
}

const statuses = (run: RunState) => Object.fromEntries(run.tasks.map((t) => [t.id, t.status]));
const find = (run: RunState, id: string) => run.tasks.find((t) => t.id === id)!;

function claim(run: RunState, taskId: string, { owner = `${taskId}-owner`, ms = 0 } = {}): boolean {
  const { attempt } = find(run, taskId);
  return claimTask(run, { taskId, attempt, owner, leaseMs: LEASE_MS }, at(ms));
}

function finish(run: RunState, taskId: string, error?: string, ms = 10, retryable = true): boolean {
  const result = error
    ? { ok: false as const, error, retryable }
    : { ok: true as const, output: 'ok', result: '{}' };
  return finishTask(run, { taskId, owner: `${taskId}-owner`, result }, at(ms));
}

describe('ordering', () => {
  it('queues only tasks without dependencies at first', () => {
    const run = runOf({ a: [], b: ['a'], c: [] });
    expect(statuses(run)).toEqual({ a: 'queued', b: 'pending', c: 'queued' });
    expect(run.status).toBe('queued');
  });

  it('queues both branches of a diamond together and joins only when both succeed', () => {
    const run = runOf({ a: [], b: ['a'], c: ['a'], d: ['b', 'c'] });
    claim(run, 'a');
    finish(run, 'a');
    expect(statuses(run)).toEqual({ a: 'succeeded', b: 'queued', c: 'queued', d: 'pending' });

    claim(run, 'b');
    claim(run, 'c');
    finish(run, 'b');
    expect(find(run, 'd').status).toBe('pending');
    finish(run, 'c');
    expect(find(run, 'd').status).toBe('queued');

    claim(run, 'd');
    finish(run, 'd', undefined, 50);
    expect(run).toMatchObject({ status: 'succeeded', finishedAt: at(50) });
  });
});

describe('failure', () => {
  it('skips everything downstream, says why, and lets independent branches finish', () => {
    const run = runOf({ end: ['mid'], mid: ['bad'], bad: [], other: [], after: ['other'] });
    claim(run, 'bad');
    claim(run, 'other');
    finish(run, 'bad', 'boom');

    expect(statuses(run)).toEqual({
      bad: 'failed',
      mid: 'skipped',
      end: 'skipped',
      other: 'running',
      after: 'pending',
    });
    expect(find(run, 'mid').error).toBe('Skipped because "bad" failed');
    expect(find(run, 'end').error).toBe('Skipped because "mid" was skipped');
    expect(run.status).toBe('running');

    finish(run, 'other');
    claim(run, 'after');
    finish(run, 'after');
    expect(run.status).toBe('failed');
  });

  it('skips a join as soon as one side fails', () => {
    const run = runOf({ a: [], b: [], join: ['a', 'b'] });
    claim(run, 'a');
    claim(run, 'b');
    finish(run, 'a', 'boom');
    expect(find(run, 'join').status).toBe('skipped');
    expect(run.status).toBe('running');
    finish(run, 'b');
    expect(run.status).toBe('failed');
  });

  it('retries with exponential backoff, then fails, keeping every attempt', () => {
    const run = runOf({ a: [], b: ['a'] }, { maxAttempts: 3 });

    claim(run, 'a');
    finish(run, 'a', 'first', 0);
    expect(find(run, 'a')).toMatchObject({ status: 'queued', attempt: 2, error: 'first', availableAt: at(1_000) });
    expect(find(run, 'b').status).toBe('pending');

    claim(run, 'a');
    finish(run, 'a', 'second', 0);
    expect(find(run, 'a').availableAt).toEqual(at(2_000));

    claim(run, 'a');
    finish(run, 'a', 'third', 0);
    expect(find(run, 'a').status).toBe('failed');
    expect(find(run, 'a').attempts.map((a) => a.error)).toEqual(['first', 'second', 'third']);
    expect(run.status).toBe('failed');
  });

  it('does not retry a failure that cannot pass', () => {
    const run = runOf({ a: [] }, { maxAttempts: 3 });
    claim(run, 'a');
    finish(run, 'a', 'Card declined', 10, false);
    expect(find(run, 'a')).toMatchObject({ status: 'failed', attempt: 1 });
  });

  it('clears the error when a retry succeeds', () => {
    const run = runOf({ a: [] }, { maxAttempts: 2 });
    claim(run, 'a');
    finish(run, 'a', 'flaky');
    claim(run, 'a');
    finish(run, 'a');
    expect(find(run, 'a')).toMatchObject({ status: 'succeeded', error: null });
    expect(run.status).toBe('succeeded');
  });
});

describe('ownership', () => {
  it('lets only one worker claim an attempt', () => {
    const run = runOf({ a: [] });
    expect(claim(run, 'a', { owner: 'first' })).toBe(true);
    expect(claim(run, 'a', { owner: 'second' })).toBe(false);
    expect(find(run, 'a').lease?.owner).toBe('first');
  });

  it('refuses a claim for an attempt that is no longer current', () => {
    const run = runOf({ a: [] }, { maxAttempts: 2 });
    claim(run, 'a');
    finish(run, 'a', 'boom');
    const stale = { taskId: 'a', attempt: 1, owner: 'late', leaseMs: LEASE_MS };
    expect(claimTask(run, stale, at(20))).toBe(false);
  });

  it('expires a lease only when it was not renewed', () => {
    const run = runOf({ a: [], b: ['a'] });
    claim(run, 'a', { ms: 0 });
    renewLease(run, { taskId: 'a', owner: 'a-owner', leaseMs: LEASE_MS }, at(900));
    expect(expireLeases(run, at(1_500))).toBe(false);
    expect(expireLeases(run, at(1_900))).toBe(true);
    expect(statuses(run)).toEqual({ a: 'failed', b: 'skipped' });
    expect(find(run, 'a').error).toMatch(/stopped responding/);
    expect(run.status).toBe('failed');
  });

  it('ignores a result from a worker that lost its lease', () => {
    const run = runOf({ a: [] }, { maxAttempts: 2 });
    claim(run, 'a');
    expireLeases(run, at(LEASE_MS));
    claim(run, 'a', { owner: 'new-owner', ms: 3_000 });

    expect(finish(run, 'a')).toBe(false);
    expect(renewLease(run, { taskId: 'a', owner: 'a-owner', leaseMs: LEASE_MS }, at(3_100))).toBe(false);
    expect(find(run, 'a')).toMatchObject({ status: 'running', attempt: 2, lease: { owner: 'new-owner' } });
  });
});
