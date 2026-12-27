import { setTimeout as sleep } from 'node:timers/promises';
import type { TaskDefinition } from '../../contract.ts';

/**
 * Does the work of one attempt. Throws on failure, otherwise returns a short
 * summary for the UI. To add a task type, extend TaskDefinition, its
 * validation, and this switch.
 */
export async function runHandler(task: TaskDefinition, attempt: number, signal: AbortSignal): Promise<string> {
  switch (task.type) {
    case 'simulate': {
      await sleep(task.config.durationMs, undefined, { signal });
      if (attempt <= task.config.failAttempts) throw new Error(`Simulated failure on attempt ${attempt}`);
      return `Simulated work for ${task.config.durationMs} ms`;
    }
    case 'http': {
      const { method, url } = task.config;
      const response = await fetch(url, { method, signal });
      await response.body?.cancel();
      const summary = `${method} ${url} returned ${response.status} ${response.statusText}`.trim();
      if (!response.ok) throw new Error(summary);
      return summary;
    }
  }
}
