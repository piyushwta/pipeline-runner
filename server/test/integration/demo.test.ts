import { afterAll, beforeAll, expect, it } from 'vitest';
import { Users } from '../../src/modules/accounts/account-models.ts';
import { closeDemoWorkspace, seedDemoWorkspace } from '../../src/modules/demo/seed.ts';
import { Pipelines } from '../../src/modules/pipelines/pipeline-model.ts';
import { createHarness, type Harness } from './harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(() => h.close());

const demo = { shopUrl: 'http://shop:4000', webhookToken: 'known-token' };
const reachable = () => Pipelines.countDocuments({ webhookToken: demo.webhookToken });

it('can seed again after an interrupted start, and only seeds once', async () => {
  await seedDemoWorkspace(demo);
  await Users.deleteMany({}); // as if the process died just before the last step
  await seedDemoWorkspace(demo);
  await seedDemoWorkspace(demo);
  expect(await Pipelines.countDocuments({})).toBe(2);
  expect(await reachable()).toBe(1);
});

it('closes the public webhook when the demo is turned off, and reopens it when turned on', async () => {
  await closeDemoWorkspace();
  expect(await reachable()).toBe(0);
  await seedDemoWorkspace(demo);
  expect(await reachable()).toBe(1);
});
