import express, { type ErrorRequestHandler, type Express, type Response } from 'express';
import mongoose from 'mongoose';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ApiError, PipelineDto, PipelineListItemDto, RunDto, RunSummaryDto } from '../contract.ts';
import { newId, Pipelines, Runs, type PipelineRecord } from '../db.ts';
import type { Engine } from '../engine/engine.ts';
import type { RunState } from '../engine/state.ts';
import { logger } from '../logger.ts';
import { toPipelineDto, toRunDto, toRunSummaryDto, type RunSummaryRecord } from '../serialize.ts';
import { pipelineInput } from '../validation.ts';
import type { EventStream } from './event-stream.ts';

const PIPELINE_LIMIT = 200;
const RUN_LIMIT = 50;
const SUMMARY_FIELDS = {
  pipelineId: 1,
  status: 1,
  createdAt: 1,
  startedAt: 1,
  finishedAt: 1,
  'tasks.status': 1,
} as const;

interface AppDeps {
  engine: Engine;
  events: EventStream;
  /** Folder with the built web app. Left out in development, where Vite serves it. */
  webRoot?: string;
}

export function createApp({ engine, events, webRoot }: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    const ok = mongoose.connection.readyState === mongoose.ConnectionStates.connected;
    res.status(ok ? 200 : 503).json({ ok });
  });

  app.get('/api/events', events.connect);

  app.get('/api/pipelines', async (_req, res: Response<PipelineListItemDto[]>) => {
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

  app.post('/api/pipelines', async (req, res: Response<PipelineDto | ApiError>) => {
    const parsed = pipelineInput.safeParse(req.body);
    if (!parsed.success) {
      const details = parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message }));
      res.status(400).json({ error: 'The pipeline is not valid', details });
      return;
    }
    const pipeline: PipelineRecord = { _id: newId(), createdAt: new Date(), ...parsed.data };
    await Pipelines.create(pipeline);
    res.status(201).json(toPipelineDto(pipeline));
  });

  app.get('/api/pipelines/:id', async (req, res: Response<PipelineDto | ApiError>) => {
    const pipeline = await Pipelines.findById(req.params.id).lean<PipelineRecord>();
    if (!pipeline) return notFound(res, 'Pipeline');
    res.json(toPipelineDto(pipeline));
  });

  app.get('/api/pipelines/:id/runs', async (req, res: Response<RunSummaryDto[]>) => {
    const runs = await Runs.find({ pipelineId: req.params.id }, SUMMARY_FIELDS)
      .sort({ createdAt: -1 })
      .limit(RUN_LIMIT)
      .lean<RunSummaryRecord[]>();
    res.json(runs.map(toRunSummaryDto));
  });

  // 202: the run is accepted and saved, but a worker does the work later.
  app.post('/api/pipelines/:id/runs', async (req, res: Response<RunDto | ApiError>) => {
    const pipeline = await Pipelines.findById(req.params.id).lean<PipelineRecord>();
    if (!pipeline) return notFound(res, 'Pipeline');
    res.status(202).json(toRunDto(await engine.startRun(pipeline)));
  });

  app.get('/api/runs/:id', async (req, res: Response<RunDto | ApiError>) => {
    const run = await Runs.findById(req.params.id).lean<RunState>();
    if (!run) return notFound(res, 'Run');
    res.json(toRunDto(run));
  });

  app.use('/api', (_req, res) => notFound(res, 'Endpoint'));

  if (webRoot && existsSync(webRoot)) {
    app.use(express.static(webRoot));
    app.get('/{*path}', (_req, res) => res.sendFile(join(webRoot, 'index.html')));
  }

  app.use(handleError);
  return app;
}

function notFound(res: Response<ApiError>, what: string): void {
  res.status(404).json({ error: `${what} not found` });
}

const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  // Body parser errors carry a 4xx status, and `expose` marks them safe to show.
  if (error?.expose && error.status < 500) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  logger.error({ err: error }, 'Request failed');
  res.status(500).json({ error: 'Something went wrong on the server' });
};
