import { Link, useNavigate, useParams } from 'react-router';
import type { TaskRunDto } from '../../../../server/src/contract.ts';
import { formatDateTime, formatDuration, formatTime, useNow } from '../../shared/time.ts';
import { ErrorBox, JsonBlock, Loaded, StatusBadge } from '../../shared/ui.tsx';
import { TaskGraph } from '../pipelines/TaskGraph.tsx';
import { isActive, useRun, useStartRun } from './runs-api.ts';

export function RunPage() {
  const run = useRun(useParams().id!);
  const start = useStartRun();
  const navigate = useNavigate();
  const now = useNow(isActive(run.data?.status));

  return (
    <Loaded query={run}>
      {({ pipelineId, pipelineName, triggeredBy, input, status, createdAt, startedAt, finishedAt, tasks }) => (
        <>
          <Link to={`/pipelines/${pipelineId}`}>← {pipelineName}</Link>
          <div className="page-head">
            <h1>
              Run <StatusBadge status={status} />
            </h1>
            <button
              disabled={start.isPending}
              onClick={() => start.mutate({ pipelineId, input }, { onSuccess: ({ id }) => navigate(`/runs/${id}`) })}
            >
              Run again
            </button>
          </div>
          {start.error && <ErrorBox error={start.error} />}
          <p className="muted">
            Started by {triggeredBy} · Queued {formatDateTime(createdAt)} · Duration {formatDuration(startedAt, finishedAt, now)}
          </p>
          <TaskGraph tasks={tasks} />

          <h2>Tasks</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Status</th>
                  <th>Started</th>
                  <th>Duration</th>
                  <th>Attempt</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <tr key={task.id}>
                    <td>{task.name}</td>
                    <td>
                      <StatusBadge status={task.status} />
                    </td>
                    <td>{formatTime(task.startedAt)}</td>
                    <td>{formatDuration(task.startedAt, task.finishedAt, now)}</td>
                    <td>{task.attempt === 0 ? '–' : `${task.attempt} of ${task.maxAttempts}`}</td>
                    <td className="details">
                      <TaskDetails task={task} now={now} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2>Event data</h2>
          <JsonBlock json={input} />
        </>
      )}
    </Loaded>
  );
}

function TaskDetails({ task, now }: { task: TaskRunDto; now: number }) {
  const retryInMs = task.status === 'queued' && task.attempt > 1 ? Date.parse(task.availableAt!) - now : 0;
  return (
    <>
      {task.error && <div className={task.status === 'skipped' ? 'muted' : 'error-text'}>{task.error}</div>}
      {task.output && <div className="muted">{task.output}</div>}
      {retryInMs > 0 && <div className="muted">Retrying in {Math.ceil(retryInMs / 1_000)} s</div>}
      {task.result && (
        <details>
          <summary>Result</summary>
          <JsonBlock json={task.result} />
        </details>
      )}
      {task.attempts.length > 1 && (
        <details>
          <summary>All attempts</summary>
          <ol>
            {task.attempts.map(({ number, startedAt, finishedAt, error }) => (
              <li key={number}>
                {formatTime(startedAt)}, {formatDuration(startedAt, finishedAt, now)}: {error ?? 'succeeded'}
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  );
}
