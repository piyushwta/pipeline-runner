import { Router, type Response } from 'express';
import { notFound, parseInput } from '../../platform/http.ts';
import { eventData } from '../pipelines/pipeline-input.ts';
import { Pipelines, type PipelineRecord } from '../pipelines/pipeline-model.ts';
import type { Engine } from '../runs/engine.ts';

const MAX_KEY_LENGTH = 200;

/** How other systems start a pipeline. No login: the secret is in the URL. */
export function webhookRoutes(engine: Engine): Router {
  const router = Router();

  router.post('/hooks/:token', async (req, res: Response<{ runId: string }>) => {
    const pipeline = await Pipelines.findOne({ webhookToken: req.params.token }).lean<PipelineRecord>();
    if (!pipeline) throw notFound('Webhook');
    const input = parseInput(eventData, req.body, 'The event data is not valid');
    const run = await engine.startRun(pipeline, {
      triggeredBy: 'Webhook',
      input: JSON.stringify(input),
      // Senders retry when an answer gets lost. The key keeps that from starting a second run.
      idempotencyKey: req.get('idempotency-key')?.slice(0, MAX_KEY_LENGTH) || null,
    });
    res.status(202).json({ runId: run._id });
  });

  return router;
}
