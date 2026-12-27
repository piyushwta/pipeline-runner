import { Router, type Response } from 'express';
import type { RunDto, RunSummaryDto } from '../../contract.ts';
import { notFound } from '../../platform/http.ts';
import { Pipelines, type PipelineRecord } from '../pipelines/pipeline-model.ts';
import type { Engine } from './engine.ts';
import { Runs } from './run-model.ts';
import { SUMMARY_FIELDS, toRunDto, toRunSummaryDto, type RunSummaryRecord } from './serialize.ts';
import type { RunState } from './state.ts';

const RUN_LIMIT = 50;

export function runRoutes(engine: Engine): Router {
  const router = Router();

  router.get('/pipelines/:id/runs', async (req, res: Response<RunSummaryDto[]>) => {
    const runs = await Runs.find({ pipelineId: req.params.id }, SUMMARY_FIELDS)
      .sort({ createdAt: -1 })
      .limit(RUN_LIMIT)
      .lean<RunSummaryRecord[]>();
    res.json(runs.map(toRunSummaryDto));
  });

  // 202: the run is accepted and saved, but a worker does the work later.
  router.post('/pipelines/:id/runs', async (req, res: Response<RunDto>) => {
    const pipeline = await Pipelines.findById(req.params.id).lean<PipelineRecord>();
    if (!pipeline) throw notFound('Pipeline');
    res.status(202).json(toRunDto(await engine.startRun(pipeline)));
  });

  router.get('/runs/:id', async (req, res: Response<RunDto>) => {
    const run = await Runs.findById(req.params.id).lean<RunState>();
    if (!run) throw notFound('Run');
    res.json(toRunDto(run));
  });

  return router;
}
