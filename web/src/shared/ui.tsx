import type { ReactNode } from 'react';
import type { RunStatus, TaskStatus } from '../../../server/src/contract.ts';
import { RequestError } from './request.ts';

export function StatusBadge({ status }: { status: RunStatus | TaskStatus | 'never run' }) {
  return <span className={`badge ${status.replace(' ', '-')}`}>{status}</span>;
}

/** Shows JSON text with line breaks, or as it is if it cannot be parsed. */
export function JsonBlock({ json }: { json: string }) {
  let text = json;
  try {
    text = JSON.stringify(JSON.parse(json), null, 2);
  } catch {}
  return <pre>{text}</pre>;
}

export function ErrorBox({ error }: { error: Error }) {
  const details = error instanceof RequestError ? error.details : [];
  return (
    <div className="error-box" role="alert">
      <strong>{error.message}</strong>
      {details.length > 0 && (
        <ul>
          {details.map(({ path, message }) => (
            <li key={path + message}>
              {describePath(path)}
              {message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Turns "tasks.0.config.url" into "Task 1: ". */
function describePath(path: string): string {
  const index = /^tasks\.(\d+)/.exec(path)?.[1];
  return index === undefined ? '' : `Task ${Number(index) + 1}: `;
}

interface Loadable<T> {
  data: T | undefined;
  error: Error | null;
}

/** Keeps showing loaded data if a later refetch fails. */
export function Loaded<T>({ query, children }: { query: Loadable<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data);
  if (query.error) return <ErrorBox error={query.error} />;
  return <p className="muted">Loading…</p>;
}
