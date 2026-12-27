import type { ApiError } from '../../../server/src/contract.ts';

export class RequestError extends Error {
  readonly status: number;
  readonly details: { path: string; message: string }[];

  constructor(status: number, { error, details = [] }: ApiError) {
    super(error);
    this.status = status;
    this.details = details;
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, init);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const fallback = { error: `The server returned ${response.status}` };
    throw new RequestError(response.status, (body as ApiError | null) ?? fallback);
  }
  return body as T;
}

/** `body` is JSON text. */
export const postText = <T>(path: string, body: string) =>
  request<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });

export const post = <T>(path: string, body: unknown = {}) => postText<T>(path, JSON.stringify(body));
