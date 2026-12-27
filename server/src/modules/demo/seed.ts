import { randomBytes } from 'node:crypto';
import { Sessions, Users, Workspaces } from '../accounts/account-models.ts';
import { hashPassword } from '../accounts/password.ts';
import { Pipelines } from '../pipelines/pipeline-model.ts';
import { createPipeline, newWebhookToken } from '../pipelines/pipeline-store.ts';
import { foodOrderPipeline, newCustomerPipeline } from './demo-pipelines.ts';

/** Fixed, so an interrupted first start can be repeated. */
const DEMO_ID = 'quickbite-demo';

/** Gives a workspace two pipelines that work right away. */
export async function addDemoPipelines(workspaceId: string, shopUrl: string, webhookToken?: string): Promise<void> {
  await createPipeline(workspaceId, newCustomerPipeline());
  await createPipeline(workspaceId, foodOrderPipeline(shopUrl), webhookToken);
}

/** Creates the QuickBite workspace on first start. Returns the id of its user. */
export async function seedDemoWorkspace(demo: { shopUrl: string; webhookToken: string }): Promise<string> {
  if (await Users.exists({ _id: DEMO_ID })) {
    // The shop uses the token from the settings, so follow it if it changed.
    const name = foodOrderPipeline(demo.shopUrl).name;
    await Pipelines.updateOne({ workspaceId: DEMO_ID, name }, { webhookToken: demo.webhookToken });
    return DEMO_ID;
  }

  await Pipelines.deleteMany({ workspaceId: DEMO_ID });
  await Workspaces.deleteOne({ _id: DEMO_ID });
  await Workspaces.create({ _id: DEMO_ID, name: 'QuickBite', createdAt: new Date() });
  await addDemoPipelines(DEMO_ID, demo.shopUrl, demo.webhookToken);
  // Last, because the user marks the demo as complete.
  await Users.create({
    _id: DEMO_ID,
    workspaceId: DEMO_ID,
    role: 'owner',
    name: 'Demo owner',
    email: 'demo@quickbite.example',
    // Nobody knows this password. The demo button is the only way in.
    passwordHash: await hashPassword(randomBytes(32).toString('hex')),
    createdAt: new Date(),
  });
  return DEMO_ID;
}

/** Closes a demo left over from earlier. Its webhook token is public knowledge. */
export async function closeDemoWorkspace(): Promise<void> {
  await Sessions.deleteMany({ userId: DEMO_ID });
  for (const { _id } of await Pipelines.find({ workspaceId: DEMO_ID }, { _id: 1 }).lean()) {
    await Pipelines.updateOne({ _id }, { webhookToken: newWebhookToken() });
  }
}
