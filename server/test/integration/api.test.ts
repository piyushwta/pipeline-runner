import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.ts';
import type { RunDto } from '../../src/contract.ts';
import { Users } from '../../src/modules/accounts/account-models.ts';
import { EventStream } from '../../src/modules/events/event-stream.ts';
import { Runs } from '../../src/modules/runs/run-model.ts';
import { createHarness, simulate, type Harness } from './harness.ts';

describe('API', () => {
  let h: Harness;
  let server: Server;
  const events = new EventStream();

  beforeAll(async () => {
    h = await createHarness();
    h.startWorker();
    server = createServer(createApp({ engine: h.engine, events, redis: h.redis, cookieSecure: false }));
    await new Promise<void>((resolve) => server.listen(0, resolve));
  });
  afterAll(async () => {
    events.close();
    server.close();
    await h.close();
  });

  const person = (name: string) => ({ name, email: `${name}@example.com`, password: 'long-enough' });

  /** Signs up the owner of a new workspace and returns a client that stays logged in. */
  async function owner(name: string) {
    const agent = request.agent(server);
    await agent.post('/api/signup').send({ ...person(name), workspaceName: `${name} Foods` }).expect(201);
    return agent;
  }

  describe('accounts', () => {
    it('signs up, logs out and logs in again', async () => {
      const agent = await owner('asha');
      let session = await agent.get('/api/session').expect(200);
      expect(session.body).toMatchObject({
        user: { name: 'asha', role: 'owner', workspaceName: 'asha Foods' },
        demoShopUrl: null,
      });
      expect(session.body.user).not.toHaveProperty('passwordHash');

      await agent.delete('/api/session').expect(204);
      await agent.get('/api/pipelines').expect(401, { error: 'Log in to continue' });

      const { email, password } = person('asha');
      await agent.post('/api/session').send({ email, password: 'wrong' }).expect(401);
      const login = await agent.post('/api/session').send({ email: 'ASHA@example.com', password }).expect(200);
      expect(login.headers['set-cookie']![0]).toMatch(/HttpOnly; SameSite=Lax/);
      session = await agent.get('/api/session');
      expect(session.body.user.email).toBe(email);
    });

    it('rejects a second account with the same email, and weak passwords', async () => {
      await owner('dup');
      const again = { ...person('dup'), workspaceName: 'Other' };
      await request(server).post('/api/signup').send(again).expect(409);
      const weak = { ...person('weak'), password: 'short', workspaceName: 'Weak' };
      const res = await request(server).post('/api/signup').send(weak).expect(400);
      expect(res.body.details).toEqual([
        { path: 'password', message: 'Use at least 8 characters for the password' },
      ]);
    });

    it('limits password guessing', async () => {
      const email = `target-${randomUUID()}@example.com`; // Redis outlives the test run
      const guess = () => request(server).post('/api/session').send({ email, password: 'x' });
      for (let i = 0; i < 10; i++) await guess().expect(401);
      await guess().expect(429);
    });

    it('does not count successful logins as guesses', async () => {
      await owner('regular');
      const { email, password } = person('regular');
      for (let i = 0; i < 12; i++) await request(server).post('/api/session').send({ email, password }).expect(200);
    });

    it('lets an invited person join once, as a member', async () => {
      const boss = await owner('boss');
      const { token } = (await boss.post('/api/team/invites').expect(201)).body;
      await request(server).get(`/api/invites/${token}`).expect(200, { workspaceName: 'boss Foods' });

      const helper = request.agent(server);
      await helper.post('/api/signup').send({ ...person('helper'), inviteToken: token }).expect(201);
      const team = await boss.get('/api/team').expect(200);
      expect(team.body.map((m: { name: string; role: string }) => [m.name, m.role])).toEqual([
        ['boss', 'owner'],
        ['helper', 'member'],
      ]);
      await helper.post('/api/team/invites').expect(403);
      await request(server).post('/api/signup').send({ ...person('late'), inviteToken: token }).expect(400);
    });
  });

  it('creates a pipeline, runs it, and shows the outcome everywhere', async () => {
    const agent = await owner('release');
    const created = await agent
      .post('/api/pipelines')
      .send({ name: 'Release', tasks: [simulate('build'), simulate('test', ['build'], { failAttempts: 1 })] })
      .expect(201);
    const { id } = created.body;

    let list = await agent.get('/api/pipelines').expect(200);
    expect(list.body).toMatchObject([{ id, name: 'Release', taskCount: 2, latestRun: null }]);

    const started = await agent.post(`/api/pipelines/${id}/runs`).send({ orderId: 7 }).expect(202);
    await h.waitForRun(started.body.id);

    const run: RunDto = (await agent.get(`/api/runs/${started.body.id}`).expect(200)).body;
    expect(run).toMatchObject({ status: 'failed', triggeredBy: 'release', input: '{"orderId":7}' });
    expect(run.tasks[1]).toMatchObject({ status: 'failed', error: 'Simulated failure on attempt 1' });
    expect(run.tasks[1]!.startedAt).toEqual(expect.any(String));
    expect(run.tasks[0]).not.toHaveProperty('lease');

    list = await agent.get('/api/pipelines').expect(200);
    expect(list.body[0].latestRun).toMatchObject({
      id: run.id,
      status: 'failed',
      taskCounts: { succeeded: 1, failed: 1 },
    });
    const history = await agent.get(`/api/pipelines/${id}/runs`).expect(200);
    expect(history.body).toHaveLength(1);
  });

  it('keeps workspaces apart', async () => {
    const [mine, theirs] = [await owner('mine'), await owner('theirs')];
    const { id } = (await mine.post('/api/pipelines').send({ name: 'Secret', tasks: [simulate('a')] })).body;
    const run = (await mine.post(`/api/pipelines/${id}/runs`).send({}).expect(202)).body;

    await theirs.get('/api/pipelines').expect(200, []);
    await theirs.get(`/api/pipelines/${id}`).expect(404);
    await theirs.get(`/api/pipelines/${id}/runs`).expect(200, []);
    await theirs.post(`/api/pipelines/${id}/runs`).send({}).expect(404);
    await theirs.get(`/api/runs/${run.id}`).expect(404);
  });

  it('starts one run per webhook event, however often it is delivered', async () => {
    const agent = await owner('hooks');
    const pipeline = (await agent.post('/api/pipelines').send({ name: 'Orders', tasks: [simulate('a')] })).body;
    const send = (key: string) =>
      request(server).post(pipeline.webhookPath).set('Idempotency-Key', key).send({ orderId: key });

    const deliveries = await Promise.all([send('order-1'), send('order-1'), send('order-1')]);
    expect(deliveries.map(({ status }) => status)).toEqual([202, 202, 202]);
    expect(new Set(deliveries.map(({ body }) => body.runId)).size).toBe(1);
    await send('order-2').expect(202);
    expect(await Runs.countDocuments({ pipelineId: pipeline.id })).toBe(2);

    const run = await agent.get(`/api/runs/${deliveries[0]!.body.runId}`).expect(200);
    expect(run.body).toMatchObject({ triggeredBy: 'Webhook', input: '{"orderId":"order-1"}' });
    await request(server).post('/api/hooks/wrong').send({}).expect(404);
    await request(server).post(pipeline.webhookPath).send([1]).expect(400);
    await send('x'.repeat(201)).expect(400);
  });

  it('explains why a pipeline is invalid', async () => {
    const agent = await owner('loop');
    const tasks = [simulate('a', ['b']), simulate('b', ['a'])];
    const res = await agent.post('/api/pipelines').send({ name: 'Loop', tasks }).expect(400);
    expect(res.body.details).toEqual([{ path: 'tasks', message: 'Circular dependency: a → b → a' }]);
  });

  it('returns JSON errors for malformed bodies and unknown ids', async () => {
    const agent = await owner('errors');
    await agent
      .post('/api/pipelines')
      .set('Content-Type', 'application/json')
      .send('{')
      .expect(400)
      .expect('Content-Type', /json/);
    await agent.get('/api/runs/nope').expect(404, { error: 'Run not found' });
    await agent.get('/api/nope').expect(404, { error: 'Endpoint not found' });
  });

  it('streams run changes only to browsers of the same workspace', async () => {
    await owner('stream');
    const login = await request(server)
      .post('/api/session')
      .send({ email: 'stream@example.com', password: 'long-enough' })
      .expect(200);
    const { workspaceId } = (await Users.findOne({ email: 'stream@example.com' }))!;

    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/api/events`, {
      headers: { cookie: login.headers['set-cookie']![0]!.split(';')[0]! },
    });
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    await reader.read();
    events.broadcast({ workspaceId: 'someone-else', runId: 'r0', pipelineId: 'p0' });
    events.broadcast({ workspaceId, runId: 'r1', pipelineId: 'p1' });
    const { value } = await reader.read();
    expect(value).toBe('event: run-changed\ndata: {"runId":"r1","pipelineId":"p1"}\n\n');
    await reader.cancel();
    await request(server).get('/api/events').expect(401);
  });
});
