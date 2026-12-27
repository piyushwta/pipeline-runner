import type { PipelineDto, RunDto, RunSummaryDto, TaskStatus } from './contract.ts';
import type { PipelineRecord } from './db.ts';
import type { RunState } from './engine/state.ts';

const iso = (date: Date | null | undefined): string | null => date?.toISOString() ?? null;

export function toPipelineDto({ _id, name, tasks, createdAt }: PipelineRecord): PipelineDto {
  return { id: _id, name, tasks, createdAt: createdAt.toISOString() };
}

/** The part of a run that list views need, so they can skip loading the rest. */
export type RunSummaryRecord = Pick<
  RunState,
  '_id' | 'pipelineId' | 'status' | 'createdAt' | 'startedAt' | 'finishedAt'
> & { tasks: { status: TaskStatus }[] };

export function toRunSummaryDto(run: RunSummaryRecord): RunSummaryDto {
  const taskCounts = { pending: 0, queued: 0, running: 0, succeeded: 0, failed: 0, skipped: 0 };
  for (const { status } of run.tasks) taskCounts[status] += 1;
  return {
    id: run._id,
    pipelineId: run.pipelineId,
    status: run.status,
    createdAt: run.createdAt.toISOString(),
    startedAt: iso(run.startedAt),
    finishedAt: iso(run.finishedAt),
    taskCounts,
  };
}

export function toRunDto(run: RunState): RunDto {
  return {
    id: run._id,
    pipelineId: run.pipelineId,
    pipelineName: run.pipelineName,
    status: run.status,
    createdAt: run.createdAt.toISOString(),
    startedAt: iso(run.startedAt),
    finishedAt: iso(run.finishedAt),
    tasks: run.tasks.map(({ lease: _lease, ...task }) => ({
      ...task,
      availableAt: iso(task.availableAt),
      startedAt: iso(task.startedAt),
      finishedAt: iso(task.finishedAt),
      error: task.error ?? null,
      output: task.output ?? null,
      attempts: task.attempts.map((attempt) => ({
        number: attempt.number,
        startedAt: attempt.startedAt.toISOString(),
        finishedAt: attempt.finishedAt.toISOString(),
        error: attempt.error ?? null,
      })),
    })),
  };
}
