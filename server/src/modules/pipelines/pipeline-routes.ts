import { Router, type Response } from 'express';
import type { PipelineDto, PipelineListItemDto } from '../../contract.ts';
import { parseInput } from '../../platform/http.ts';
import { currentUser } from '../accounts/session.ts';
import { Runs } from '../runs/run-model.ts';
import { SUMMARY_FIELDS, toRunSummaryDto, type RunSummaryRecord } from '../runs/serialize.ts';
import { pipelineInput } from './pipeline-input.ts';
import { Pipelines, type PipelineRecord } from './pipeline-model.ts';
import { createPipeline, findPipeline } from './pipeline-store.ts';

const PIPELINE_LIMIT = 200;

export function pipelineRoutes(): Router {
  const router = Router();

  router.get('/pipelines', async (_req, res: Response<PipelineListItemDto[]>) => {
    const { workspaceId } = currentUser(res);
    const pipelines = await Pipelines.aggregate<PipelineRecord & { latestRun: RunSummaryRecord[] }>([
      { $match: { workspaceId } },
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
      pipelines.map(({ _id, name, sampleInput, tasks, createdAt, latestRun: [run] }) => ({
        id: _id,
        name,
        taskCount: tasks.length,
        sampleInput,
        createdAt: createdAt.toISOString(),
        latestRun: run ? toRunSummaryDto(run) : null,
      })),
    );
  });

  router.post('/pipelines', async (req, res: Response<PipelineDto>) => {
    const input = parseInput(pipelineInput, req.body, 'The pipeline is not valid');
    const pipeline = await createPipeline(currentUser(res).workspaceId, input);
    res.status(201).json(toPipelineDto(pipeline));
  });

  router.get('/pipelines/:id', async (req, res: Response<PipelineDto>) => {
    res.json(toPipelineDto(await findPipeline(req.params.id, currentUser(res).workspaceId)));
  });

  return router;
}

function toPipelineDto({ _id, name, sampleInput, webhookToken, tasks, createdAt }: PipelineRecord): PipelineDto {
  return {
    id: _id,
    name,
    sampleInput,
    webhookPath: `/api/hooks/${webhookToken}`,
    tasks,
    createdAt: createdAt.toISOString(),
  };
}
