import { Response, type RequestInit } from 'undici';
import { describe, expect, it } from 'vitest';
import type { TaskDefinition } from '../../contract.ts';
import { PermanentError } from './errors.ts';
import type { Email } from './mailer.ts';
import { runTask, type TaskContext } from './run-task.ts';

const context: TaskContext = {
  attempt: 1,
  data: { input: { orderId: 'QB/1', total: 499, email: 'asha@example.com', path: '..' }, tasks: {} },
  idempotencyKey: 'run1-pay',
  signal: new AbortController().signal,
};
const base = { id: 'pay', name: 'Pay', dependsOn: [], maxAttempts: 1, timeoutMs: 1_000 };

function run(task: Partial<TaskDefinition>, response = new Response('{}')) {
  const requests: { url: string; init: RequestInit }[] = [];
  const emails: Email[] = [];
  const output = runTask({ ...base, ...task } as TaskDefinition, context, {
    http: async (url, init) => {
      requests.push({ url, init });
      return response;
    },
    mailer: { send: async (email) => void emails.push(email) },
  });
  return { output, requests, emails };
}

const http = (config = {}) => ({
  type: 'http' as const,
  config: { method: 'POST' as const, url: 'https://pay.example/orders/{{input.orderId}}', body: '', ...config },
});

describe('HTTP task', () => {
  it('sends the filled-in request with an idempotency key and returns the JSON response', async () => {
    const { output, requests } = run(
      http({ body: '{"amount":"{{input.total}}"}' }),
      new Response('{"paymentId":"pay_9"}', { status: 201 }),
    );
    expect(await output).toEqual({
      summary: 'POST https://pay.example/orders/QB%2F1 returned 201',
      result: { paymentId: 'pay_9' },
    });
    expect(requests[0]!.init).toMatchObject({ body: '{"amount":499}', headers: { 'idempotency-key': 'run1-pay' } });
  });

  it.each([
    [402, true],
    [302, true],
    [429, false],
    [503, false],
  ])('treats status %i as permanent: %s', async (status, permanent) => {
    const { output } = run(http(), new Response('{"error":"Card declined"}', { status }));
    const error = await output.catch((e) => e);
    expect(error.message).toMatch(new RegExp(`^Card declined .*${status}`));
    expect(error instanceof PermanentError).toBe(permanent);
  });

  it('still succeeds when the answer is too big to keep', async () => {
    const { output } = run(http(), new Response('x'.repeat(70_000)));
    expect(await output).toMatchObject({ summary: expect.stringMatching(/too much data/), result: null });
  });

  it('says where a redirect points instead of following it', async () => {
    const { output } = run(http(), new Response(null, { status: 301, headers: { location: 'https://new.example/' } }));
    await expect(output).rejects.toThrow('use the final URL: https://new.example/');
  });

  it('does not let event data climb out of the path', async () => {
    const { output, requests } = run(http({ url: 'https://pay.example/orders/{{input.path}}/refund' }));
    await expect(output).rejects.toThrow('cannot be part of a URL');
    expect(requests).toEqual([]);
  });
});

describe('email task', () => {
  const email = (to: string) => ({
    type: 'email' as const,
    config: { to, subject: 'Order {{input.orderId}}', text: 'Total {{input.total}}' },
  });

  it('sends the filled-in email', async () => {
    const { output, emails } = run(email('{{input.email}}'));
    await output;
    expect(emails).toEqual([{ to: 'asha@example.com', subject: 'Order QB/1', text: 'Total 499', idempotencyKey: 'run1-pay' }]);
  });

  it('sends to one address only', async () => {
    const { output, emails } = run(email('{{input.email}}, everyone@example.com'));
    await expect(output).rejects.toThrow('is not an email address');
    expect(emails).toEqual([]);
  });
});
