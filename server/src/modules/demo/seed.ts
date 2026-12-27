import { randomBytes } from 'node:crypto';
import { newId } from '../../platform/db.ts';
import { Users, Workspaces } from '../accounts/account-models.ts';
import { hashPassword } from '../accounts/password.ts';
import { createPipeline } from '../pipelines/pipeline-store.ts';
import { foodOrderPipeline, newCustomerPipeline } from './demo-pipelines.ts';

const DEMO_EMAIL = 'demo@quickbite.example';

/** Gives a workspace two pipelines that work right away. */
export async function addDemoPipelines(workspaceId: string, shopUrl: string, webhookToken?: string): Promise<void> {
  await createPipeline(workspaceId, newCustomerPipeline());
  await createPipeline(workspaceId, foodOrderPipeline(shopUrl), webhookToken);
}

/** Creates the QuickBite workspace on first start. Returns the id of its user. */
export async function seedDemoWorkspace(demo: { shopUrl: string; webhookToken: string }): Promise<string> {
  const existing = await Users.findOne({ email: DEMO_EMAIL }).lean();
  if (existing) return existing._id;

  const workspaceId = newId();
  const userId = newId();
  await Workspaces.create({ _id: workspaceId, name: 'QuickBite', createdAt: new Date() });
  await addDemoPipelines(workspaceId, demo.shopUrl, demo.webhookToken);
  // Last, so a crash half way leaves no user and the next start tries again.
  await Users.create({
    _id: userId,
    workspaceId,
    role: 'owner',
    name: 'Demo owner',
    email: DEMO_EMAIL,
    // Nobody knows this password. The demo button is the only way in.
    passwordHash: await hashPassword(randomBytes(32).toString('hex')),
    createdAt: new Date(),
  });
  return userId;
}
