import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ErrorBox } from '../../shared/ui.tsx';
import { useCreatePipeline } from './pipelines-api.ts';
import { ancestorsOf, newDraft, readableIds, toTaskDefinitions, type TaskDraft } from './task-draft.ts';
import { TaskGraph } from './TaskGraph.tsx';

const MAX_TASKS = 50;

export function NewPipelinePage() {
  const [name, setName] = useState('');
  const [tasks, setTasks] = useState<TaskDraft[]>(() => [newDraft()]);
  const [sampleInput, setSampleInput] = useState('{\n  "email": "asha@example.com"\n}');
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
      { name, sampleInput, tasks: toTaskDefinitions(tasks) },
      { onSuccess: ({ id }) => navigate(`/pipelines/${id}`) },
    );
  }

  const ids = readableIds(tasks);
  const ancestors = new Map(tasks.map(({ key }) => [key, ancestorsOf(tasks, key)]));
  const inputFields = topLevelFields(sampleInput).map((field) => `{{input.${field}}}`);

  return (
    <form onSubmit={submit}>
      <Link to="/">← Pipelines</Link>
      <div className="page-head">
        <h1>New pipeline</h1>
      </div>
      <label className="block">
        Pipeline name
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} autoFocus />
      </label>
      <label className="block">
        Sample event: the data that will arrive when this pipeline starts (JSON)
        <textarea rows={6} spellCheck={false} value={sampleInput} onChange={(e) => setSampleInput(e.target.value)} />
      </label>

      <h2>Tasks</h2>
      {tasks.map((task, index) => (
        <TaskFields
          key={task.key}
          task={task}
          label={`Task ${index + 1}`}
          others={tasks.filter(({ key }) => key !== task.key)}
          isBlocked={(other) => ancestors.get(other)!.has(task.key)}
          placeholders={[...inputFields, ...[...ancestors.get(task.key)!].map((key) => `{{tasks.${ids.get(key)}.…}}`)]}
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

/** Suggests placeholders. Typing half-finished JSON is normal, so errors only mean no suggestions. */
function topLevelFields(json: string): string[] {
  try {
    return Object.keys(JSON.parse(json) ?? {});
  } catch {
    return [];
  }
}

interface TaskFieldsProps {
  task: TaskDraft;
  label: string;
  others: TaskDraft[];
  /** True if depending on this task would create a cycle. */
  isBlocked: (key: string) => boolean;
  /** What this task's text fields can refer to. */
  placeholders: string[];
  onChange: (change: Partial<TaskDraft>) => void;
  onRemove?: () => void;
}

function TaskFields({ task, label, others, isBlocked, placeholders, onChange, onRemove }: TaskFieldsProps) {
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
            <option value="http">Call an API</option>
            <option value="email">Send an email</option>
            <option value="simulate">Wait (for testing)</option>
          </select>
        </label>

        {task.type === 'simulate' && (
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
        )}
        {task.type === 'http' && (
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
            {task.method === 'POST' && (
              <label className="full">
                Body (JSON)
                <textarea
                  rows={4}
                  spellCheck={false}
                  placeholder={'{ "orderId": "{{input.orderId}}" }'}
                  value={task.body}
                  onChange={(e) => onChange({ body: e.target.value })}
                />
              </label>
            )}
          </>
        )}
        {task.type === 'email' && (
          <>
            <label className="wide">
              To
              <input
                placeholder="{{input.email}}"
                value={task.to}
                onChange={(e) => onChange({ to: e.target.value })}
                required
              />
            </label>
            <label className="wide">
              Subject
              <input value={task.subject} onChange={(e) => onChange({ subject: e.target.value })} required />
            </label>
            <label className="full">
              Message
              <textarea rows={4} value={task.text} onChange={(e) => onChange({ text: e.target.value })} required />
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
            max={600}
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
      {task.type !== 'simulate' && placeholders.length > 0 && (
        <p className="placeholders">
          You can use{' '}
          {placeholders.map((placeholder) => (
            <code key={placeholder}>{placeholder}</code>
          ))}
        </p>
      )}
      {onRemove && (
        <button type="button" className="link" onClick={onRemove}>
          Remove {label.toLowerCase()}
        </button>
      )}
    </fieldset>
  );
}
