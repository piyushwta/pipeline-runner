import { z } from 'zod';
import { findReferences } from '../tasks/template.ts';
import { findAncestors, findCycle } from './graph.ts';

export const MAX_TASKS = 50;

const MAX_TIMEOUT_MS = 600_000;
const MAX_INPUT_LENGTH = 64_000;

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

/** The event data that starts a run: a JSON object of limited size. */
export const eventData = z
  .record(z.string(), z.unknown(), 'The event data must be a JSON object')
  .refine((data) => JSON.stringify(data).length <= MAX_INPUT_LENGTH, 'The event data is too large');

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
      body: z
        .string()
        .trim()
        .max(10_000)
        .refine((body) => body === '' || isJson(body), 'The body is not valid JSON')
        .default(''),
    }),
  }),
  z.strictObject({
    ...taskBase,
    type: z.literal('email'),
    config: z.strictObject({
      to: z.string().trim().min(1, 'Enter who the email goes to').max(300),
      subject: z.string().trim().min(1, 'Enter a subject').max(300),
      text: z.string().min(1, 'Enter a message').max(10_000),
    }),
  }),
]);

export const pipelineInput = z
  .strictObject({
    name: z.string().trim().min(1, 'Pipeline name is required').max(100),
    sampleInput: z
      .string()
      .max(MAX_INPUT_LENGTH)
      .refine((text) => isJson(text) && eventData.safeParse(JSON.parse(text)).success, 'The sample event must be a JSON object')
      .default('{}'),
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
    const names = new Map(tasks.map(({ id, name }) => [id, name]));
    const cycle = findCycle(tasks);
    if (cycle) {
      ctx.addIssue({
        code: 'custom',
        path: ['tasks'],
        message: `Circular dependency: ${cycle.map((id) => names.get(id)).join(' → ')}`,
      });
      return;
    }

    // A result only exists for certain if the task that makes it had to finish first.
    tasks.forEach(({ id, type, config }, index) => {
      if (type === 'simulate') return;
      const ancestors = findAncestors(tasks, id);
      for (const [field, text] of Object.entries(config)) {
        for (const { path, valid, taskId } of findReferences(text)) {
          let message: string | null = null;
          if (!valid) message = `{{${path}}} must start with "input." or "tasks.<task id>."`;
          else if (taskId && !names.has(taskId)) message = `{{${path}}} refers to an unknown task "${taskId}"`;
          else if (taskId && !ancestors.has(taskId)) {
            message = `{{${path}}} needs this task to depend on "${names.get(taskId)}"`;
          }
          if (message) ctx.addIssue({ code: 'custom', path: ['tasks', index, 'config', field], message });
        }
      }
    });
  });

export type PipelineInput = z.output<typeof pipelineInput>;
