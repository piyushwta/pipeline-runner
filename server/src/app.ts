import express, { type Express } from 'express';
import mongoose from 'mongoose';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Redis } from 'ioredis';
import { accountRoutes } from './modules/accounts/account-routes.ts';
import { requireUser } from './modules/accounts/session.ts';
import type { EventStream } from './modules/events/event-stream.ts';
import { pipelineRoutes } from './modules/pipelines/pipeline-routes.ts';
import type { Engine } from './modules/runs/engine.ts';
import { runRoutes } from './modules/runs/run-routes.ts';
import { webhookRoutes } from './modules/webhooks/webhook-routes.ts';
import { handleError, unknownEndpoint } from './platform/http.ts';

interface AppDeps {
  engine: Engine;
  events: EventStream;
  redis: Redis;
  cookieSecure: boolean;
  trustedProxies?: number;
  demo?: { userId: string; shopUrl: string } | null;
  onWorkspaceCreated?: (workspaceId: string) => Promise<void>;
  /** Folder with the built web app. Left out in development, where Vite serves it. */
  webRoot?: string;
}

/** Puts the modules together. Each module owns its routes, rules and data. */
export function createApp({
  engine,
  events,
  redis,
  cookieSecure,
  trustedProxies = 0,
  demo = null,
  onWorkspaceCreated = async () => {},
  webRoot,
}: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustedProxies);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    const ok = mongoose.connection.readyState === mongoose.ConnectionStates.connected;
    res.status(ok ? 200 : 503).json({ ok });
  });

  // Open to anyone. Each of these checks what it needs itself.
  app.use('/api', accountRoutes({ redis, cookieSecure, demo, onWorkspaceCreated }), webhookRoutes(engine));
  // Everything below needs a login and only sees the user's own workspace.
  app.use('/api', requireUser);
  app.get('/api/events', events.connect);
  app.use('/api', pipelineRoutes(), runRoutes(engine), unknownEndpoint);

  if (webRoot && existsSync(webRoot)) {
    app.use(express.static(webRoot));
    app.get('/{*path}', (_req, res) => res.sendFile(join(webRoot, 'index.html')));
  }

  app.use(handleError);
  return app;
}
