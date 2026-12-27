import type { TaskDefinition } from '../../server/src/contract.ts';

/** A task as the form holds it. Numbers stay strings so a field can be empty while typing. */
export interface TaskDraft {
  /** Stable while editing. `dependsOn` refers to these, so renaming a task keeps its links. */
  key: string;
  name: string;
  dependsOn: string[];
  type: TaskDefinition['type'];
  durationSeconds: string;
  outcome: 'succeed' | 'flaky' | 'fail';
  method: 'GET' | 'POST';
  url: string;
  maxAttempts: string;
  timeoutSeconds: string;
}

let nextKey = 1;

export const newDraft = (): TaskDraft => ({
  key: `draft-${nextKey++}`,
  name: '',
  dependsOn: [],
  type: 'simulate',
  durationSeconds: '2',
  outcome: 'succeed',
  method: 'GET',
  url: '',
  maxAttempts: '1',
  timeoutSeconds: '30',
});

/** Whether `from` depends on `target`, directly or through other tasks. */
export function dependsOnTask(tasks: TaskDraft[], from: string, target: string): boolean {
  const dependencies = new Map(tasks.map(({ key, dependsOn }) => [key, dependsOn]));
  // Adding to a Set while iterating it also visits the additions, each only once.
  const reached = new Set(dependencies.get(from));
  for (const key of reached) {
    for (const next of dependencies.get(key) ?? []) reached.add(next);
  }
  return reached.has(target);
}

const FAIL_ATTEMPTS = { succeed: 0, flaky: 1, fail: 5 };
const toMs = (seconds: string) => Math.round(Number(seconds) * 1_000);

export function toTaskDefinitions(drafts: TaskDraft[]): TaskDefinition[] {
  const ids = readableIds(drafts);
  return drafts.map((draft) => {
    const base = {
      id: ids.get(draft.key)!,
      name: draft.name,
      dependsOn: draft.dependsOn.map((key) => ids.get(key)!),
      maxAttempts: Number(draft.maxAttempts),
      timeoutMs: toMs(draft.timeoutSeconds),
    };
    return draft.type === 'http'
      ? { ...base, type: 'http', config: { method: draft.method, url: draft.url } }
      : {
          ...base,
          type: 'simulate',
          config: { durationMs: toMs(draft.durationSeconds), failAttempts: FAIL_ATTEMPTS[draft.outcome] },
        };
  });
}

/** Derives ids such as "unit-tests" from names, numbering repeats. */
function readableIds(drafts: TaskDraft[]): Map<string, string> {
  const used = new Set<string>();
  return new Map(
    drafts.map(({ key, name }) => {
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'task';
      let id = slug;
      for (let n = 2; used.has(id); n++) id = `${slug}-${n}`;
      used.add(id);
      return [key, id];
    }),
  );
}
