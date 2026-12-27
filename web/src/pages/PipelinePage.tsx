import { Link, useNavigate, useParams } from 'react-router';
import { isActive, usePipeline, useRuns, useStartRun } from '../api.ts';
import { TaskGraph } from '../components/TaskGraph.tsx';
import { ErrorBox, Loaded, StatusBadge } from '../components/ui.tsx';
import { formatDateTime, formatDuration, useNow } from '../time.ts';

export function PipelinePage() {
  const id = useParams().id!;
  const pipeline = usePipeline(id);
  const runs = useRuns(id);
  const start = useStartRun();
  const navigate = useNavigate();
  const now = useNow(runs.data?.some((run) => isActive(run.status)) ?? false);

  return (
    <Loaded query={pipeline}>
      {({ name, tasks }) => (
        <>
          <Link to="/">← Pipelines</Link>
          <div className="page-head">
            <h1>{name}</h1>
            <button
              className="primary"
              disabled={start.isPending}
              onClick={() => start.mutate(id, { onSuccess: (run) => navigate(`/runs/${run.id}`) })}
            >
              Run pipeline
            </button>
          </div>
          {start.error && <ErrorBox error={start.error} />}
          <TaskGraph tasks={tasks} />

          <h2>Runs</h2>
          <Loaded query={runs}>
            {(items) =>
              items.length === 0 ? (
                <p className="empty">This pipeline has not run yet.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Queued at</th>
                        <th>Status</th>
                        <th>Duration</th>
                        <th>Succeeded</th>
                        <th>Failed</th>
                        <th>Skipped</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((run) => (
                        <tr key={run.id}>
                          <td>
                            <Link to={`/runs/${run.id}`}>{formatDateTime(run.createdAt)}</Link>
                          </td>
                          <td>
                            <StatusBadge status={run.status} />
                          </td>
                          <td>{formatDuration(run.startedAt, run.finishedAt, now)}</td>
                          <td>{run.taskCounts.succeeded}</td>
                          <td>{run.taskCounts.failed}</td>
                          <td>{run.taskCounts.skipped}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            }
          </Loaded>
        </>
      )}
    </Loaded>
  );
}
