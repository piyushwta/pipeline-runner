import { Link } from 'react-router';
import type { PipelineListItemDto } from '../../../../server/src/contract.ts';
import { formatDateTime, formatDuration, useNow } from '../../shared/time.ts';
import { ErrorBox, Loaded, StatusBadge } from '../../shared/ui.tsx';
import { isActive, useStartRun } from '../runs/runs-api.ts';
import { usePipelines } from './pipelines-api.ts';

export function PipelineListPage({ demoShopUrl }: { demoShopUrl: string | null }) {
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
      {demoShopUrl && (
        <p className="tip">
          <span>
            Try it as a customer: place an order on the demo food website, then watch <strong>Food order placed</strong>{' '}
            run here.
          </span>
          <a href={demoShopUrl} target="_blank" rel="noopener">
            Open the demo shop
          </a>
        </p>
      )}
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

function PipelineRow({ item: { id, name, taskCount, sampleInput, latestRun }, now }: { item: PipelineListItemDto; now: number }) {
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
        <button
          onClick={() => start.mutate({ pipelineId: id, input: sampleInput })}
          disabled={start.isPending}
          aria-label={`Run ${name}`}
          title="Runs with the sample event"
        >
          Run
        </button>
        {start.error && <ErrorBox error={start.error} />}
      </td>
    </tr>
  );
}
