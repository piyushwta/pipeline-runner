import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunDto } from '../../src/contract.ts';
import { createApp } from '../../src/app.ts';
import { EventStream } from '../../src/modules/events/event-stream.ts';
import { createHarness, simulate, type Harness } from './harness.ts';

describe('API', () => {
  let h: Harness;
  let server: Server;
  const events = new EventStream();

  beforeAll(async () => {
    h = await createHarness();
    h.startWorker();
    server = createServer(createApp({ engine: h.engine, events }));
    await new Promise<void>((resolve) => server.listen(0, resolve));
  });
  afterAll(async () => {
    events.close();
    server.close();
    await h.close();
  });

  it('creates a pipeline, runs it, and shows the outcome everywhere', async () => {
    const created = await request(server)
      .post('/api/pipelines')
      .send({ name: 'Release', tasks: [simulate('build'), simulate('test', ['build'], { failAttempts: 1 })] })
      .expect(201);
    const { id } = created.body;

    let list = await request(server).get('/api/pipelines').expect(200);
    expect(list.body).toMatchObject([{ id, name: 'Release', taskCount: 2, latestRun: null }]);

    const started = await request(server).post(`/api/pipelines/${id}/runs`).expect(202);
    await h.waitForRun(started.body.id);

    const run: RunDto = (await request(server).get(`/api/runs/${started.body.id}`).expect(200)).body;
    expect(run.status).toBe('failed');
    expect(run.tasks[1]).toMatchObject({ status: 'failed', error: 'Simulated failure on attempt 1' });
    expect(run.tasks[1]!.startedAt).toEqual(expect.any(String));
    expect(run.tasks[0]).not.toHaveProperty('lease');

    list = await request(server).get('/api/pipelines').expect(200);
    expect(list.body[0].latestRun).toMatchObject({
      id: run.id,
      status: 'failed',
      taskCounts: { succeeded: 1, failed: 1 },
    });
    const history = await request(server).get(`/api/pipelines/${id}/runs`).expect(200);
    expect(history.body).toHaveLength(1);
  });

  it('explains why a pipeline is invalid', async () => {
    const tasks = [simulate('a', ['b']), simulate('b', ['a'])];
    const res = await request(server).post('/api/pipelines').send({ name: 'Loop', tasks }).expect(400);
    expect(res.body.details).toEqual([{ path: 'tasks', message: 'Circular dependency: a → b → a' }]);
  });

  it('returns JSON errors for malformed bodies and unknown ids', async () => {
    await request(server)
      .post('/api/pipelines')
      .set('Content-Type', 'application/json')
      .send('{')
      .expect(400)
      .expect('Content-Type', /json/);
    await request(server).get('/api/runs/nope').expect(404, { error: 'Run not found' });
    await request(server).post('/api/pipelines/nope/runs').expect(404, { error: 'Pipeline not found' });
  });

  it('streams run changes to connected browsers', async () => {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/api/events`);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    await reader.read();
    events.broadcast({ runId: 'r1', pipelineId: 'p1' });
    const { value } = await reader.read();
    expect(value).toBe('event: run-changed\ndata: {"runId":"r1","pipelineId":"p1"}\n\n');
    await reader.cancel();
  });
});
