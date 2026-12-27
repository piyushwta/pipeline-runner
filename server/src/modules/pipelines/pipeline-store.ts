import { randomBytes } from 'node:crypto';
import { newId } from '../../platform/db.ts';
import { notFound } from '../../platform/http.ts';
import type { PipelineInput } from './pipeline-input.ts';
import { Pipelines, type PipelineRecord } from './pipeline-model.ts';

export const newWebhookToken = (): string => randomBytes(24).toString('base64url');

export async function createPipeline(
  workspaceId: string,
  input: PipelineInput,
  webhookToken = newWebhookToken(),
): Promise<PipelineRecord> {
  const pipeline = { _id: newId(), workspaceId, webhookToken, createdAt: new Date(), ...input };
  await Pipelines.create(pipeline);
  return pipeline;
}

/** Another workspace's pipeline is reported as missing, so ids reveal nothing. */
export async function findPipeline(id: string, workspaceId: string): Promise<PipelineRecord> {
  const pipeline = await Pipelines.findOne({ _id: id, workspaceId }).lean<PipelineRecord>();
  if (!pipeline) throw notFound('Pipeline');
  return pipeline;
}
