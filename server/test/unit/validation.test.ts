import { describe, expect, it } from 'vitest';
import { pipelineInput } from '../../src/validation.ts';

const task = (id: string, dependsOn: string[] = []) => ({
  id,
  name: id.toUpperCase(),
  type: 'simulate',
  config: {},
  dependsOn,
});

function errorsFor(input: unknown): string[] {
  const result = pipelineInput.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('pipeline validation', () => {
  it('accepts a diamond and fills in defaults', () => {
    const parsed = pipelineInput.parse({
      name: '  Release ',
      tasks: [task('a'), task('b', ['a']), task('c', ['a']), task('d', ['b', 'c'])],
    });
    expect(parsed.name).toBe('Release');
    expect(parsed.tasks[0]).toMatchObject({
      maxAttempts: 1,
      timeoutMs: 30_000,
      config: { durationMs: 1_000, failAttempts: 0 },
    });
  });

  it('rejects a cycle and names it in run order', () => {
    const tasks = [task('start'), task('a', ['start', 'c']), task('b', ['a']), task('c', ['b'])];
    expect(errorsFor({ name: 'x', tasks })).toEqual(['Circular dependency: A → B → C → A']);
  });

  it('rejects a task that depends on itself', () => {
    expect(errorsFor({ name: 'x', tasks: [task('a', ['a'])] })).toEqual(['Circular dependency: A → A']);
  });

  it('rejects unknown and repeated dependencies', () => {
    expect(errorsFor({ name: 'x', tasks: [task('a', ['ghost'])] })).toEqual([
      'Depends on unknown task "ghost"',
    ]);
    expect(errorsFor({ name: 'x', tasks: [task('a'), task('b', ['a', 'a'])] })).toEqual([
      'Lists the same dependency twice',
    ]);
  });

  it('rejects duplicate ids', () => {
    expect(errorsFor({ name: 'x', tasks: [task('a'), task('a')] })).toEqual(['Duplicate task id "a"']);
  });

  it('rejects an empty pipeline and a missing name', () => {
    expect(errorsFor({ name: ' ', tasks: [] })).toEqual([
      'Pipeline name is required',
      'Add at least one task',
    ]);
  });

  it.each([
    ['file:///etc/passwd', 'Enter a valid http(s) URL'],
    ['not a url', 'Enter a valid http(s) URL'],
    ['https://user:secret@example.com/', 'Remove the username and password from the URL'],
  ])('rejects the URL %s', (url, message) => {
    const http = { ...task('a'), type: 'http', config: { url } };
    expect(errorsFor({ name: 'x', tasks: [http] })).toEqual([message]);
  });

  it('caps HTTP timeouts below the limit built into fetch', () => {
    const http = { ...task('a'), type: 'http', config: { url: 'https://example.com' }, timeoutMs: 600_000 };
    expect(errorsFor({ name: 'x', tasks: [http] })).toHaveLength(1);
    expect(errorsFor({ name: 'x', tasks: [{ ...task('a'), timeoutMs: 600_000 }] })).toEqual([]);
  });
});
