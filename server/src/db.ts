import mongoose, { Schema } from 'mongoose';
import type { TaskDefinition } from './contract.ts';
import type { RunState } from './engine/state.ts';

export interface PipelineRecord {
  _id: string;
  name: string;
  tasks: TaskDefinition[];
  createdAt: Date;
}

const options = { versionKey: false, minimize: false } as const;

const taskDefinition = {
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
  options,
);
pipelineSchema.index({ createdAt: -1 });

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
    pipelineId: { type: String, required: true },
    pipelineName: { type: String, required: true },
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
  options,
);
runSchema.index({ pipelineId: 1, createdAt: -1 });
runSchema.index({ status: 1 });

export const Pipelines = mongoose.model<PipelineRecord>(
  'Pipeline',
  pipelineSchema as unknown as Schema<PipelineRecord>,
);
export const Runs = mongoose.model<RunState>('Run', runSchema as unknown as Schema<RunState>);

export const newId = (): string => new mongoose.Types.ObjectId().toHexString();

export async function connectDb(url: string): Promise<void> {
  await mongoose.connect(url, { serverSelectionTimeoutMS: 10_000 });
  await Promise.all([Pipelines.init(), Runs.init()]);
}

export const disconnectDb = (): Promise<void> => mongoose.disconnect();
