import { z } from 'zod';
import { findCycle } from './engine/graph.ts';

export const MAX_TASKS = 50;

const MAX_TIMEOUT_MS = 600_000;
/** Node's fetch gives up by itself after 300 s without response headers. */
const MAX_HTTP_TIMEOUT_MS = 240_000;

const taskBase = {
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'Use lowercase letters, digits, "-" or "_" (max 64)'),
  name: z.string().trim().min(1, 'Task name is required').max(100),
  dependsOn: z.array(z.string()).max(MAX_TASKS).default([]),
  maxAttempts: z.number().int().min(1).max(5).default(1),
  timeoutMs: z.number().int().min(100).max(MAX_TIMEOUT_MS).default(30_000),
};

const task = z.discriminatedUnion('type', [
  z.strictObject({
    ...taskBase,
    type: z.literal('simulate'),
    config: z.strictObject({
      durationMs: z.number().int().min(0).max(600_000).default(1_000),
      failAttempts: z.number().int().min(0).max(5).default(0),
    }),
  }),
  z.strictObject({
    ...taskBase,
    timeoutMs: taskBase.timeoutMs.unwrap().max(MAX_HTTP_TIMEOUT_MS).default(30_000),
    type: z.literal('http'),
    config: z.strictObject({
      method: z.enum(['GET', 'POST']).default('GET'),
      url: z
        .url({ protocol: /^https?$/, error: 'Enter a valid http(s) URL', abort: true })
        .max(2_000)
        // fetch refuses these, and its error message would expose the password.
        .refine((url) => !new URL(url).username && !new URL(url).password, {
          error: 'Remove the username and password from the URL',
        }),
    }),
  }),
]);

export const pipelineInput = z
  .strictObject({
    name: z.string().trim().min(1, 'Pipeline name is required').max(100),
    tasks: z.array(task).min(1, 'Add at least one task').max(MAX_TASKS),
  })
  .superRefine(({ tasks }, ctx) => {
    const ids = new Set<string>();
    tasks.forEach(({ id }, index) => {
      if (ids.has(id)) {
        ctx.addIssue({ code: 'custom', path: ['tasks', index, 'id'], message: `Duplicate task id "${id}"` });
      }
      ids.add(id);
    });

    let referencesAreValid = true;
    tasks.forEach(({ dependsOn }, index) => {
      const path = ['tasks', index, 'dependsOn'];
      for (const dependency of dependsOn) {
        if (!ids.has(dependency)) {
          referencesAreValid = false;
          ctx.addIssue({ code: 'custom', path, message: `Depends on unknown task "${dependency}"` });
        }
      }
      if (new Set(dependsOn).size !== dependsOn.length) {
        ctx.addIssue({ code: 'custom', path, message: 'Lists the same dependency twice' });
      }
    });

    if (!referencesAreValid || ids.size !== tasks.length) return;
    const cycle = findCycle(tasks);
    if (cycle) {
      const names = new Map(tasks.map(({ id, name }) => [id, name]));
      ctx.addIssue({
        code: 'custom',
        path: ['tasks'],
        message: `Circular dependency: ${cycle.map((id) => names.get(id)).join(' → ')}`,
      });
    }
  });

export type PipelineInput = z.output<typeof pipelineInput>;
