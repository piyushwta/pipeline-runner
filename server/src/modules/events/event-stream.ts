import type { Request, Response } from 'express';
import type { RunChangedEvent } from '../../contract.ts';

const KEEP_ALIVE_MS = 20_000;

/** Fans run changes out to every browser connected to this API process. */
export class EventStream {
  readonly #clients = new Set<Response>();
  readonly #keepAlive = setInterval(() => this.#write(': keep-alive\n\n'), KEEP_ALIVE_MS).unref();

  readonly connect = (_req: Request, res: Response): void => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    this.#clients.add(res);
    res.on('close', () => this.#clients.delete(res));
  };

  broadcast(event: RunChangedEvent): void {
    this.#write(`event: run-changed\ndata: ${JSON.stringify(event)}\n\n`);
  }

  /** Open streams would otherwise keep the HTTP server from closing. */
  close(): void {
    clearInterval(this.#keepAlive);
    for (const client of this.#clients) client.end();
  }

  #write(chunk: string): void {
    for (const client of this.#clients) client.write(chunk);
  }
}
