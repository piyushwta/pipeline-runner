import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { executeTask } from '../../src/modules/runs/executor.ts';
import { createHarness, LEASE_MS, simulate, statusesOf, taskOf, type Harness } from './harness.ts';

const RECONCILE = { requeueAfterMs: 0 };

describe('with a live worker', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
    h.startWorker();
  });
  afterAll(() => h.close());

  it('runs a diamond in order, with the branches overlapping', async () => {
    const pipeline = await h.createPipeline([
      simulate('a'),
      simulate('b', ['a'], { durationMs: 300 }),
      simulate('c', ['a'], { durationMs: 300 }),
      simulate('d', ['b', 'c']),
    ]);
    const { _id } = await h.engine.startRun(pipeline);
    const run = await h.waitForRun(_id);

    expect(run.status).toBe('succeeded');
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => taskOf(run, id));
    expect(b!.startedAt! >= a!.finishedAt!).toBe(true);
    expect(b!.startedAt! < c!.finishedAt! && c!.startedAt! < b!.finishedAt!).toBe(true);
    expect(d!.startedAt! >= b!.finishedAt! && d!.startedAt! >= c!.finishedAt!).toBe(true);
  });

  it('contains a failure to its own branch', async () => {
    const pipeline = await h.createPipeline([
      simulate('bad', [], { failAttempts: 1 }),
      simulate('after-bad', ['bad']),
      simulate('good', [], { durationMs: 100 }),
      simulate('after-good', ['good']),
    ]);
    const { _id } = await h.engine.startRun(pipeline);
    const run = await h.waitForRun(_id);
    expect(run.status).toBe('failed');
    expect(statusesOf(run)).toEqual({
      bad: 'failed',
      'after-bad': 'skipped',
      good: 'succeeded',
      'after-good': 'succeeded',
    });
    expect(taskOf(run, 'bad').error).toBe('Simulated failure on attempt 1');
  });

  it('retries a flaky task and carries on', async () => {
    const pipeline = await h.createPipeline([
      simulate('flaky', [], { failAttempts: 1, maxAttempts: 2 }),
      simulate('next', ['flaky']),
    ]);
    const { _id } = await h.engine.startRun(pipeline);
    const run = await h.waitForRun(_id);
    expect(run.status).toBe('succeeded');
    expect(taskOf(run, 'flaky').attempts).toHaveLength(2);
  });

  it('fails a task that exceeds its timeout', async () => {
    const pipeline = await h.createPipeline([simulate('slow', [], { durationMs: 5_000, timeoutMs: 100 })]);
    const { _id } = await h.engine.startRun(pipeline);
    const run = await h.waitForRun(_id);
    expect(taskOf(run, 'slow').error).toBe('Timed out after 100 ms');
  });

  it('keeps the lease of a task that runs longer than one lease', async () => {
    const pipeline = await h.createPipeline([simulate('long', [], { durationMs: LEASE_MS * 2 })]);
    const { _id } = await h.engine.startRun(pipeline);
    await sleep(LEASE_MS * 1.5);
    await h.engine.reconcile(RECONCILE);
    const run = await h.waitForRun(_id);
    expect(taskOf(run, 'long')).toMatchObject({ status: 'succeeded', attempt: 1 });
  });

  it('reports HTTP errors and refused connections', async () => {
    const server = createServer((_, res) => res.writeHead(503).end());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const http = (id: string, url: string) => ({ id, name: id, type: 'http', config: { url } });
    const pipeline = await h.createPipeline([
      http('unavailable', `http://127.0.0.1:${port}/`),
      http('refused', 'http://127.0.0.1:1/'),
    ]);
    const { _id } = await h.engine.startRun(pipeline);
    const run = await h.waitForRun(_id);
    server.close();
    expect(taskOf(run, 'unavailable').error).toMatch(/returned 503/);
    expect(taskOf(run, 'refused').error).toMatch(/^fetch failed: .+/);
  });

  it('loses no update when 30 parallel tasks finish at once', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `t${i}`);
    const pipeline = await h.createPipeline([...ids.map((id) => simulate(id)), simulate('join', ids)]);
    const { _id } = await h.engine.startRun(pipeline);
    const run = await h.waitForRun(_id);
    expect(run.status).toBe('succeeded');
    expect(run.tasks.every((task) => task.attempts.length === 1)).toBe(true);
  });
});

describe('recovery', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  it('gives an attempt to exactly one of many racing workers', async () => {
    const pipeline = await h.createPipeline([simulate('a')]);
    const { _id } = await h.engine.startRun(pipeline);
    const job = { runId: _id, taskId: 'a', attempt: 1 };
    const claims = await Promise.all(Array.from({ length: 20 }, (_, i) => h.engine.claim(job, `worker-${i}`)));
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it('retries a task whose worker crashed, and ignores the dead worker if it returns', async () => {
    const pipeline = await h.createPipeline([simulate('a', [], { maxAttempts: 2 })]);
    const { _id } = await h.engine.startRun(pipeline);
    await h.engine.claim({ runId: _id, taskId: 'a', attempt: 1 }, 'crashed');
    await sleep(LEASE_MS + 50);
    await h.engine.reconcile(RECONCILE);

    expect(await h.engine.finish(_id, 'a', 'crashed', { ok: true, output: 'late' })).toBe(false);

    await executeTask(h.engine, { runId: _id, taskId: 'a', attempt: 2 });
    const run = await h.waitForRun(_id);
    expect(run.status).toBe('succeeded');
    expect(taskOf(run, 'a').attempts.map((a) => a.error)).toEqual([
      'The worker running this task stopped responding',
      null,
    ]);
  });

  it('does not leave a run stuck when the worker crashed on the last attempt', async () => {
    const pipeline = await h.createPipeline([simulate('a'), simulate('b', ['a'])]);
    const { _id } = await h.engine.startRun(pipeline);
    await h.engine.claim({ runId: _id, taskId: 'a', attempt: 1 }, 'crashed');
    await sleep(LEASE_MS + 50);
    await h.engine.reconcile(RECONCILE);
    const run = await h.waitForRun(_id);
    expect(run.status).toBe('failed');
    expect(statusesOf(run)).toEqual({ a: 'failed', b: 'skipped' });
  });

  it('keeps a result that could not be saved at first', async () => {
    const engine = h.createEngine();
    const finish = engine.finish.bind(engine);
    let failures = 3;
    engine.finish = async (...args) => {
      if (failures-- > 0) throw new Error('MongoDB is unreachable');
      return finish(...args);
    };
    const pipeline = await h.createPipeline([simulate('a')]);
    const { _id } = await engine.startRun(pipeline);
    await executeTask(engine, { runId: _id, taskId: 'a', attempt: 1 });
    const run = await h.waitForRun(_id);
    expect(taskOf(run, 'a')).toMatchObject({ status: 'succeeded', attempt: 1 });
  });

  it('runs a pipeline that was queued while Redis was down', async () => {
    const offline = h.createEngine({ enqueue: () => Promise.reject(new Error('Redis is down')) });
    const pipeline = await h.createPipeline([simulate('a'), simulate('b', ['a'])]);
    const { _id } = await offline.startRun(pipeline);
    h.startWorker();
    await sleep(200);
    expect((await h.waitForRun(_id, () => true)).status).toBe('queued');

    await h.engine.reconcile(RECONCILE);
    expect((await h.waitForRun(_id)).status).toBe('succeeded');
  });
});
