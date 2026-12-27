import mongoose, { Schema } from 'mongoose';
import { schemaOptions } from '../../platform/db.ts';
import { taskDefinition } from '../pipelines/pipeline-model.ts';
import type { RunState } from './state.ts';

const attempt = new Schema(
  { number: Number, startedAt: Date, finishedAt: Date, error: String },
  { _id: false },
);
const lease = new Schema({ owner: String, expiresAt: Date }, { _id: false });

/**
 * A run holds a copy of its tasks and their state in one document. MongoDB
 * updates a single document atomically, so a task's result and everything that
 * follows from it are saved together, without transactions or a replica set.
 */
const runSchema = new Schema(
  {
    _id: { type: String, required: true },
    workspaceId: { type: String, required: true },
    pipelineId: { type: String, required: true },
    pipelineName: { type: String, required: true },
    triggeredBy: { type: String, required: true },
    input: { type: String, required: true },
    idempotencyKey: String,
    status: { type: String, required: true },
    tasks: [
      new Schema(
        {
          ...taskDefinition,
          status: { type: String, required: true },
          attempt: { type: Number, required: true },
          availableAt: Date,
          startedAt: Date,
          finishedAt: Date,
          error: String,
          output: String,
          result: String,
          lease,
          attempts: [attempt],
        },
        { _id: false, id: false, minimize: false },
      ),
    ],
    createdAt: { type: Date, required: true },
    startedAt: Date,
    finishedAt: Date,
    version: { type: Number, required: true },
  },
  schemaOptions,
);
runSchema.index({ pipelineId: 1, createdAt: -1 });
runSchema.index({ status: 1 });
runSchema.index(
  { pipelineId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

export const Runs = mongoose.model<RunState>('Run', runSchema as unknown as Schema<RunState>);
