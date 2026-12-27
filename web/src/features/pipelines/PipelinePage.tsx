import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { PipelineDto } from '../../../../server/src/contract.ts';
import { formatDateTime, formatDuration, useNow } from '../../shared/time.ts';
import { ErrorBox, Loaded, StatusBadge } from '../../shared/ui.tsx';
import { isActive, useRuns, useStartRun } from '../runs/runs-api.ts';
import { usePipeline } from './pipelines-api.ts';
import { TaskGraph } from './TaskGraph.tsx';

export function PipelinePage() {
  const id = useParams().id!;
  const pipeline = usePipeline(id);
  const runs = useRuns(id);
  const now = useNow(runs.data?.some((run) => isActive(run.status)) ?? false);

  return (
    <Loaded query={pipeline}>
      {(data) => (
        <>
          <Link to="/">← Pipelines</Link>
          <div className="page-head">
            <h1>{data.name}</h1>
          </div>
          <TaskGraph tasks={data.tasks} />
          <StartRun pipeline={data} />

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

function StartRun({ pipeline }: { pipeline: PipelineDto }) {
  const [input, setInput] = useState(pipeline.sampleInput);
  const start = useStartRun();
  const navigate = useNavigate();
  const webhookUrl = window.location.origin + pipeline.webhookPath;

  return (
    <div className="columns">
      <section>
        <h2>Run it now</h2>
        <label>
          Event data (JSON)
          <textarea rows={12} spellCheck={false} value={input} onChange={(e) => setInput(e.target.value)} />
        </label>
        {start.error && <ErrorBox error={start.error} />}
        <button
          className="primary"
          disabled={start.isPending}
          onClick={() =>
            start.mutate({ pipelineId: pipeline.id, input }, { onSuccess: ({ id }) => navigate(`/runs/${id}`) })
          }
        >
          Run pipeline
        </button>
      </section>
      <section>
        <h2>Run it from another system</h2>
        <p className="muted">
          Your website or app sends the event data to this address whenever the event happens. Keep the address
          secret, because anyone who has it can start this pipeline.
        </p>
        <label>
          Webhook URL
          <input readOnly value={webhookUrl} onFocus={(e) => e.target.select()} />
        </label>
        <p className="muted">
          Send an <code>Idempotency-Key</code> header, such as the order number. An event that is delivered twice
          then runs once.
        </p>
      </section>
    </div>
  );
}
