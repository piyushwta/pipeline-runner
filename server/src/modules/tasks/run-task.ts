import { setTimeout as sleep } from 'node:timers/promises';
import type { EmailConfig, HttpConfig, SimulateConfig, TaskDefinition } from '../../contract.ts';
import { PermanentError } from './errors.ts';
import type { HttpClient } from './http-client.ts';
import type { Mailer } from './mailer.ts';
import { renderJson, renderText, type TemplateData } from './template.ts';

/** What tasks need from the outside world. Tests pass fakes. */
export interface TaskServices {
  http: HttpClient;
  mailer: Mailer;
}

export interface TaskContext {
  attempt: number;
  data: TemplateData;
  /** The same for every attempt of one task in one run. */
  idempotencyKey: string;
  signal: AbortSignal;
}

export interface TaskOutput {
  summary: string;
  /** Available to later tasks as {{tasks.<id>...}}. */
  result: unknown;
}

const MAX_RESULT_BYTES = 64_000;

/**
 * Does the work of one attempt, and throws if it fails. To add a task type,
 * extend TaskDefinition, its validation in pipeline-input.ts, and this switch.
 */
export async function runTask(
  task: TaskDefinition,
  context: TaskContext,
  services: TaskServices,
): Promise<TaskOutput> {
  switch (task.type) {
    case 'http':
      return callApi(task.config, context, services.http);
    case 'email':
      return sendEmail(task.config, context, services.mailer);
    case 'simulate':
      return simulate(task.config, context);
  }
}

async function callApi(
  { method, url: urlTemplate, body }: HttpConfig,
  { data, idempotencyKey, signal }: TaskContext,
  http: HttpClient,
): Promise<TaskOutput> {
  const url = renderText(urlTemplate, data, encodeURIComponent);
  const response = await http(url, {
    method,
    signal,
    headers: {
      accept: 'application/json',
      // Lets the other side recognise a retry, so a customer is not charged twice.
      'idempotency-key': idempotencyKey,
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body ? renderJson(body, data) : undefined,
  });

  const text = await readLimited(response.body);
  const result = parseJson(text);
  const summary = `${method} ${url} returned ${response.status}`;
  if (response.ok) return { summary, result };

  const reason = (result as { error?: unknown } | null)?.error;
  const message = typeof reason === 'string' ? `${reason} (${summary})` : summary;
  // 408 and 429 ask for another try, and 5xx may pass. Anything else will not change.
  const mayPass = response.status >= 500 || response.status === 408 || response.status === 429;
  throw mayPass ? new Error(message) : new PermanentError(message);
}

async function sendEmail(config: EmailConfig, { data }: TaskContext, mailer: Mailer): Promise<TaskOutput> {
  const to = renderText(config.to, data).trim();
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(to)) throw new PermanentError(`"${to}" is not an email address`);
  const subject = renderText(config.subject, data).replace(/\s+/g, ' ');
  await mailer.send({ to, subject, text: renderText(config.text, data) });
  return { summary: `Emailed ${to}: ${subject}`, result: { to, subject } };
}

async function simulate(
  { durationMs, failAttempts }: SimulateConfig,
  { attempt, signal }: TaskContext,
): Promise<TaskOutput> {
  await sleep(durationMs, undefined, { signal });
  if (attempt <= failAttempts) throw new Error(`Simulated failure on attempt ${attempt}`);
  return { summary: `Waited ${durationMs} ms`, result: { durationMs } };
}

async function readLimited(body: AsyncIterable<Uint8Array> | null): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_RESULT_BYTES) throw new PermanentError(`The response is larger than ${MAX_RESULT_BYTES} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Returns plain text unchanged if it is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
