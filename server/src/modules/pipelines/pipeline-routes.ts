import { Router, type Response } from 'express';
import type { PipelineDto, PipelineListItemDto } from '../../contract.ts';
import { newId } from '../../platform/db.ts';
import { notFound, parseInput } from '../../platform/http.ts';
import { Runs } from '../runs/run-model.ts';
import { SUMMARY_FIELDS, toRunSummaryDto, type RunSummaryRecord } from '../runs/serialize.ts';
import { pipelineInput } from './pipeline-input.ts';
import { Pipelines, type PipelineRecord } from './pipeline-model.ts';

const PIPELINE_LIMIT = 200;

export function pipelineRoutes(): Router {
  const router = Router();

  router.get('/pipelines', async (_req, res: Response<PipelineListItemDto[]>) => {
    const pipelines = await Pipelines.aggregate<PipelineRecord & { latestRun: RunSummaryRecord[] }>([
      { $sort: { createdAt: -1 } },
      { $limit: PIPELINE_LIMIT },
      {
        $lookup: {
          from: Runs.collection.name,
          localField: '_id',
          foreignField: 'pipelineId',
          pipeline: [{ $sort: { createdAt: -1 } }, { $limit: 1 }, { $project: SUMMARY_FIELDS }],
          as: 'latestRun',
        },
      },
    ]);
    res.json(
      pipelines.map(({ _id, name, tasks, createdAt, latestRun: [run] }) => ({
        id: _id,
        name,
        taskCount: tasks.length,
        createdAt: createdAt.toISOString(),
        latestRun: run ? toRunSummaryDto(run) : null,
      })),
    );
  });

  router.post('/pipelines', async (req, res: Response<PipelineDto>) => {
    const input = parseInput(pipelineInput, req.body, 'The pipeline is not valid');
    const pipeline: PipelineRecord = { _id: newId(), createdAt: new Date(), ...input };
    await Pipelines.create(pipeline);
    res.status(201).json(toPipelineDto(pipeline));
  });

  router.get('/pipelines/:id', async (req, res: Response<PipelineDto>) => {
    const pipeline = await Pipelines.findById(req.params.id).lean<PipelineRecord>();
    if (!pipeline) throw notFound('Pipeline');
    res.json(toPipelineDto(pipeline));
  });

  return router;
}

function toPipelineDto({ _id, name, tasks, createdAt }: PipelineRecord): PipelineDto {
  return { id: _id, name, tasks, createdAt: createdAt.toISOString() };
}
