import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useCreatePipeline } from '../api.ts';
import { TaskGraph } from '../components/TaskGraph.tsx';
import { ErrorBox } from '../components/ui.tsx';
import { dependsOnTask, newDraft, toTaskDefinitions, type TaskDraft } from '../task-draft.ts';

const MAX_TASKS = 50;

export function NewPipelinePage() {
  const [name, setName] = useState('');
  const [tasks, setTasks] = useState<TaskDraft[]>(() => [newDraft()]);
  const create = useCreatePipeline();
  const navigate = useNavigate();

  const update = (key: string, change: Partial<TaskDraft>) =>
    setTasks((all) => all.map((task) => (task.key === key ? { ...task, ...change } : task)));

  const remove = (key: string) =>
    setTasks((all) =>
      all
        .filter((task) => task.key !== key)
        .map((task) => ({ ...task, dependsOn: task.dependsOn.filter((id) => id !== key) })),
    );

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate(
      { name, tasks: toTaskDefinitions(tasks) },
      { onSuccess: ({ id }) => navigate(`/pipelines/${id}`) },
    );
  }

  return (
    <form onSubmit={submit}>
      <Link to="/">← Pipelines</Link>
      <div className="page-head">
        <h1>New pipeline</h1>
      </div>
      <label className="pipeline-name">
        Pipeline name
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} autoFocus />
      </label>

      <h2>Tasks</h2>
      {tasks.map((task, index) => (
        <TaskFields
          key={task.key}
          task={task}
          label={`Task ${index + 1}`}
          others={tasks.filter(({ key }) => key !== task.key)}
          isBlocked={(other) => dependsOnTask(tasks, other, task.key)}
          onChange={(change) => update(task.key, change)}
          onRemove={tasks.length > 1 ? () => remove(task.key) : undefined}
        />
      ))}
      <button
        type="button"
        disabled={tasks.length >= MAX_TASKS}
        onClick={() => setTasks((all) => [...all, newDraft()])}
      >
        Add task
      </button>

      <h2>Preview</h2>
      <TaskGraph tasks={tasks.map(({ key, name, dependsOn }) => ({ id: key, name, dependsOn }))} />

      {create.error && <ErrorBox error={create.error} />}
      <button className="primary" disabled={create.isPending}>
        Create pipeline
      </button>
    </form>
  );
}

interface TaskFieldsProps {
  task: TaskDraft;
  label: string;
  others: TaskDraft[];
  /** True if depending on this task would create a cycle. */
  isBlocked: (key: string) => boolean;
  onChange: (change: Partial<TaskDraft>) => void;
  onRemove?: () => void;
}

function TaskFields({ task, label, others, isBlocked, onChange, onRemove }: TaskFieldsProps) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="fields">
        <label className="wide">
          Name
          <input value={task.name} onChange={(e) => onChange({ name: e.target.value })} required maxLength={100} />
        </label>
        <label>
          Type
          <select value={task.type} onChange={(e) => onChange({ type: e.target.value as TaskDraft['type'] })}>
            <option value="simulate">Simulated work</option>
            <option value="http">HTTP request</option>
          </select>
        </label>

        {task.type === 'simulate' ? (
          <>
            <label>
              Takes (seconds)
              <input
                type="number"
                min={0}
                max={600}
                step="any"
                required
                value={task.durationSeconds}
                onChange={(e) => onChange({ durationSeconds: e.target.value })}
              />
            </label>
            <label>
              Outcome
              <select
                value={task.outcome}
                onChange={(e) => {
                  const outcome = e.target.value as TaskDraft['outcome'];
                  // Failing once and then succeeding needs a second attempt.
                  const needsRetry = outcome === 'flaky' && Number(task.maxAttempts) < 2;
                  onChange(needsRetry ? { outcome, maxAttempts: '2' } : { outcome });
                }}
              >
                <option value="succeed">Succeeds</option>
                <option value="flaky">Fails once, then succeeds</option>
                <option value="fail">Always fails</option>
              </select>
            </label>
          </>
        ) : (
          <>
            <label>
              Method
              <select value={task.method} onChange={(e) => onChange({ method: e.target.value as TaskDraft['method'] })}>
                <option>GET</option>
                <option>POST</option>
              </select>
            </label>
            <label className="wide">
              URL
              <input type="url" value={task.url} onChange={(e) => onChange({ url: e.target.value })} required />
            </label>
          </>
        )}

        <label>
          Max attempts
          <input
            type="number"
            min={1}
            max={5}
            required
            value={task.maxAttempts}
            onChange={(e) => onChange({ maxAttempts: e.target.value })}
          />
        </label>
        <label>
          Timeout (seconds)
          <input
            type="number"
            min={0.1}
            max={task.type === 'http' ? 240 : 600}
            step="any"
            required
            value={task.timeoutSeconds}
            onChange={(e) => onChange({ timeoutSeconds: e.target.value })}
          />
        </label>
      </div>

      {others.length > 0 && (
        <div className="dependencies" role="group" aria-label={`${label} depends on`}>
          <span>Depends on</span>
          {others.map(({ key, name }) => {
            const blocked = isBlocked(key);
            return (
              <label key={key} className="chip" title={blocked ? 'This would create a circular dependency' : undefined}>
                <input
                  type="checkbox"
                  checked={task.dependsOn.includes(key)}
                  disabled={blocked}
                  onChange={(e) =>
                    onChange({
                      dependsOn: e.target.checked
                        ? [...task.dependsOn, key]
                        : task.dependsOn.filter((id) => id !== key),
                    })
                  }
                />
                {name || 'Untitled task'}
              </label>
            );
          })}
        </div>
      )}
      {onRemove && (
        <button type="button" className="link" onClick={onRemove}>
          Remove {label.toLowerCase()}
        </button>
      )}
    </fieldset>
  );
}
