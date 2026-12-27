import { Router, type Response } from 'express';
import type { RunDto, RunSummaryDto } from '../../contract.ts';
import { notFound, parseInput } from '../../platform/http.ts';
import { currentUser } from '../accounts/session.ts';
import { eventData } from '../pipelines/pipeline-input.ts';
import { findPipeline } from '../pipelines/pipeline-store.ts';
import type { Engine } from './engine.ts';
import { Runs } from './run-model.ts';
import { SUMMARY_FIELDS, toRunDto, toRunSummaryDto, type RunSummaryRecord } from './serialize.ts';
import type { RunState } from './state.ts';

const RUN_LIMIT = 50;

export function runRoutes(engine: Engine): Router {
  const router = Router();

  router.get('/pipelines/:id/runs', async (req, res: Response<RunSummaryDto[]>) => {
    const runs = await Runs.find({ pipelineId: req.params.id, workspaceId: currentUser(res).workspaceId }, SUMMARY_FIELDS)
      .sort({ createdAt: -1 })
      .limit(RUN_LIMIT)
      .lean<RunSummaryRecord[]>();
    res.json(runs.map(toRunSummaryDto));
  });

  // 202: the run is accepted and saved, but a worker does the work later.
  router.post('/pipelines/:id/runs', async (req, res: Response<RunDto>) => {
    const user = currentUser(res);
    const pipeline = await findPipeline(req.params.id, user.workspaceId);
    const input = parseInput(eventData, req.body, 'The event data is not valid');
    const run = await engine.startRun(pipeline, {
      triggeredBy: user.name,
      input: JSON.stringify(input),
      idempotencyKey: null,
    });
    res.status(202).json(toRunDto(run));
  });

  router.get('/runs/:id', async (req, res: Response<RunDto>) => {
    const run = await Runs.findOne({ _id: req.params.id, workspaceId: currentUser(res).workspaceId }).lean<RunState>();
    if (!run) throw notFound('Run');
    res.json(toRunDto(run));
  });

  return router;
}
