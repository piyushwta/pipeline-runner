import { Link } from 'react-router';
import type { PipelineListItemDto } from '../../../server/src/contract.ts';
import { isActive, usePipelines, useStartRun } from '../api.ts';
import { ErrorBox, Loaded, StatusBadge } from '../components/ui.tsx';
import { formatDateTime, formatDuration, useNow } from '../time.ts';

export function PipelineListPage() {
  const pipelines = usePipelines();
  const now = useNow(pipelines.data?.some(({ latestRun }) => isActive(latestRun?.status)) ?? false);

  return (
    <>
      <div className="page-head">
        <h1>Pipelines</h1>
        <Link className="button primary" to="/pipelines/new">
          New pipeline
        </Link>
      </div>
      <Loaded query={pipelines}>
        {(items) =>
          items.length === 0 ? (
            <p className="empty">No pipelines yet. Create one to get started.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Pipeline</th>
                    <th>Status</th>
                    <th>Tasks succeeded</th>
                    <th>Last run</th>
                    <th>Duration</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <PipelineRow key={item.id} item={item} now={now} />
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </Loaded>
    </>
  );
}

function PipelineRow({ item: { id, name, taskCount, latestRun }, now }: { item: PipelineListItemDto; now: number }) {
  const start = useStartRun();
  return (
    <tr>
      <td>
        <Link to={`/pipelines/${id}`}>{name}</Link>
      </td>
      <td>
        {latestRun ? (
          <Link className="plain" to={`/runs/${latestRun.id}`}>
            <StatusBadge status={latestRun.status} />
          </Link>
        ) : (
          <StatusBadge status="never run" />
        )}
      </td>
      <td>
        {latestRun ? `${latestRun.taskCounts.succeeded} of ${taskCount}` : `0 of ${taskCount}`}
      </td>
      <td>{latestRun ? formatDateTime(latestRun.createdAt) : '–'}</td>
      <td>{latestRun ? formatDuration(latestRun.startedAt, latestRun.finishedAt, now) : '–'}</td>
      <td className="actions">
        <button onClick={() => start.mutate(id)} disabled={start.isPending} aria-label={`Run ${name}`}>
          Run
        </button>
        {start.error && <ErrorBox error={start.error} />}
      </td>
    </tr>
  );
}
