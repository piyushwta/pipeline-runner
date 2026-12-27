import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { z } from 'zod';
import type { ApiError } from '../contract.ts';
import { logger } from './logger.ts';

/** An error whose message is meant for the person using the API. */
export class HttpError extends Error {
  readonly status: number;
  readonly details: ApiError['details'];

  constructor(status: number, message: string, details?: ApiError['details']) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const notFound = (what: string) => new HttpError(404, `${what} not found`);

/** Returns the parsed input, or answers 400 with one message per problem. */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown, message: string): z.output<T> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const details = parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
  throw new HttpError(400, message, details);
}

export const unknownEndpoint: RequestHandler = () => {
  throw notFound('Endpoint');
};

export const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message, details: error.details });
  } else if (error?.expose && error.status < 500) {
    // Body parser errors carry a 4xx status, and `expose` marks them safe to show.
    res.status(error.status).json({ error: error.message });
  } else {
    logger.error({ err: error }, 'Request failed');
    res.status(500).json({ error: 'Something went wrong on the server' });
  }
};
