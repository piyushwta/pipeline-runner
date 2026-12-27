import type { Request, Response } from 'express';
import { currentUser } from '../accounts/session.ts';
import type { WorkspaceEvent } from './events.ts';

const KEEP_ALIVE_MS = 20_000;
/** Browsers reconnect by themselves, which checks their login again. */
const MAX_STREAM_MS = 10 * 60_000;

/** Forwards run changes to the connected browsers of the workspace they belong to. */
export class EventStream {
  readonly #clients = new Map<Response, string>();
  readonly #keepAlive = setInterval(() => {
    for (const client of this.#clients.keys()) client.write(': keep-alive\n\n');
  }, KEEP_ALIVE_MS).unref();

  readonly connect = (_req: Request, res: Response): void => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    this.#clients.set(res, currentUser(res).workspaceId);
    const expiry = setTimeout(() => res.end(), MAX_STREAM_MS).unref();
    res.on('close', () => {
      clearTimeout(expiry);
      this.#clients.delete(res);
    });
  };

  broadcast({ workspaceId, runId, pipelineId }: WorkspaceEvent): void {
    const message = `event: run-changed\ndata: ${JSON.stringify({ runId, pipelineId })}\n\n`;
    for (const [client, clientWorkspaceId] of this.#clients) {
      if (clientWorkspaceId === workspaceId) client.write(message);
    }
  }

  /** Open streams would otherwise keep the HTTP server from closing. */
  close(): void {
    clearInterval(this.#keepAlive);
    for (const client of this.#clients.keys()) client.end();
  }
}
