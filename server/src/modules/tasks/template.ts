/**
 * Placeholders let a task use the event data and the results of earlier tasks:
 *
 *   {{input.customer.email}}      a field of the event that started the run
 *   {{tasks.payment.paymentId}}   a field returned by the task with id "payment"
 */
import { PermanentError } from './errors.ts';

export interface TemplateData {
  input: unknown;
  tasks: Record<string, unknown>;
}

const PLACEHOLDER = /\{\{\s*(.*?)\s*\}\}/g;
const ONLY_PLACEHOLDER = /^\{\{\s*([^{}]*?)\s*\}\}$/;
const VALID_PATH = /^(input|tasks\.[\w-]+)(\.[\w-]+)*$/;

/** Lists the placeholders in a text, so mistakes are caught when the pipeline is saved. */
export function findReferences(template: string): { path: string; valid: boolean; taskId: string | null }[] {
  return [...template.matchAll(PLACEHOLDER)].map(([, path = '']) => {
    const valid = VALID_PATH.test(path);
    return { path, valid, taskId: valid && path.startsWith('tasks.') ? path.split('.')[1]! : null };
  });
}

export function renderText(
  template: string,
  data: TemplateData,
  escape: (value: string) => string = (value) => value,
): string {
  return template.replace(PLACEHOLDER, (_, path: string) => {
    const value = lookUp(path, data);
    return escape(typeof value === 'object' ? JSON.stringify(value) : String(value));
  });
}

/**
 * Fills placeholders inside JSON text. Values are inserted after parsing, so a
 * quote in a customer's name cannot break or change the JSON. A string that is
 * only a placeholder keeps the value's type, so "{{input.total}}" can become 499.
 */
export function renderJson(template: string, data: TemplateData): string {
  function fill(node: unknown): unknown {
    if (typeof node === 'string') {
      const path = ONLY_PLACEHOLDER.exec(node)?.[1];
      return path === undefined ? renderText(node, data) : lookUp(path, data);
    }
    if (Array.isArray(node)) return node.map(fill);
    if (node !== null && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, fill(value)]));
    }
    return node;
  }
  return JSON.stringify(fill(JSON.parse(template)));
}

function lookUp(path: string, data: TemplateData): unknown {
  let value: unknown = data;
  for (const key of path.split('.')) {
    const exists = value !== null && typeof value === 'object' && Object.hasOwn(value, key);
    value = exists ? (value as Record<string, unknown>)[key] : undefined;
  }
  if (value === undefined || value === null) throw new PermanentError(`There is no value for {{${path}}}`);
  return value;
}
