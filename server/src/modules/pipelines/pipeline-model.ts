import mongoose, { Schema } from 'mongoose';
import type { TaskDefinition } from '../../contract.ts';
import { schemaOptions } from '../../platform/db.ts';

export interface PipelineRecord {
  _id: string;
  name: string;
  tasks: TaskDefinition[];
  createdAt: Date;
}

export const taskDefinition = {
  id: { type: String, required: true },
  name: { type: String, required: true },
  type: { type: String, required: true },
  config: { type: Schema.Types.Mixed, required: true },
  dependsOn: { type: [String], required: true },
  maxAttempts: { type: Number, required: true },
  timeoutMs: { type: Number, required: true },
};

const pipelineSchema = new Schema(
  {
    _id: { type: String, required: true },
    name: { type: String, required: true },
    tasks: [new Schema(taskDefinition, { _id: false, id: false, minimize: false })],
    createdAt: { type: Date, required: true },
  },
  schemaOptions,
);
pipelineSchema.index({ createdAt: -1 });

export const Pipelines = mongoose.model<PipelineRecord>(
  'Pipeline',
  pipelineSchema as unknown as Schema<PipelineRecord>,
);
