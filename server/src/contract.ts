/**
 * The JSON shapes the API returns. The web app imports these types directly,
 * so a change here that breaks the UI fails its type check.
 */
export type TaskStatus = 'pending' | 'queued' | 'running' | 'succeeded' | 'failed' | 'skipped';
export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export interface SimulateConfig {
  durationMs: number;
  /** Fail this many attempts before succeeding. Set it to maxAttempts or more to always fail. */
  failAttempts: number;
}

export interface HttpConfig {
  method: 'GET' | 'POST';
  /** Text fields may hold placeholders such as {{input.orderId}} or {{tasks.payment.paymentId}}. */
  url: string;
  /** JSON to send, as text. Empty sends no body. */
  body: string;
}

export interface EmailConfig {
  to: string;
  subject: string;
  text: string;
}

interface TaskBase {
  id: string;
  name: string;
  dependsOn: string[];
  maxAttempts: number;
  timeoutMs: number;
}

export type TaskDefinition = TaskBase &
  (
    | { type: 'http'; config: HttpConfig }
    | { type: 'email'; config: EmailConfig }
    | { type: 'simulate'; config: SimulateConfig }
  );

export interface AttemptDto {
  number: number;
  startedAt: string;
  finishedAt: string;
  error: string | null;
}

export type TaskRunDto = TaskDefinition & {
  status: TaskStatus;
  /** 1-based number of the current attempt, 0 until the task is first queued. */
  attempt: number;
  /** When a queued task may start. In the future while it waits to retry. */
  availableAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  /** One line about what the task did. */
  output: string | null;
  /** What the task returned, as JSON text. Later tasks can use it. */
  result: string | null;
  attempts: AttemptDto[];
};

export interface RunSummaryDto {
  id: string;
  pipelineId: string;
  status: RunStatus;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  taskCounts: Record<TaskStatus, number>;
}

export interface RunDto extends Omit<RunSummaryDto, 'taskCounts'> {
  pipelineName: string;
  /** A person's name, or "Webhook". */
  triggeredBy: string;
  /** The event data the run was started with, as JSON text. */
  input: string;
  tasks: TaskRunDto[];
}

export interface PipelineDto {
  id: string;
  name: string;
  /** Example event data as JSON text, offered when starting a run by hand. */
  sampleInput: string;
  /** POST event data here to start a run from another system. */
  webhookPath: string;
  tasks: TaskDefinition[];
  createdAt: string;
}

export interface PipelineListItemDto {
  id: string;
  name: string;
  taskCount: number;
  sampleInput: string;
  createdAt: string;
  latestRun: RunSummaryDto | null;
}

/** Sent over SSE. It says what changed, not what it changed to: clients refetch. */
export interface RunChangedEvent {
  runId: string;
  pipelineId: string;
}

export interface UserDto {
  id: string;
  name: string;
  email: string;
  role: 'owner' | 'member';
  workspaceName: string;
}

export interface SessionDto {
  user: UserDto | null;
  /** Address of the demo shop. Null for users of other workspaces, or when the demo is turned off. */
  demoShopUrl: string | null;
}

export type MemberDto = Omit<UserDto, 'workspaceName'>;

export interface InviteDto {
  token: string;
  expiresAt: string;
}

export interface ApiError {
  error: string;
  details?: { path: string; message: string }[];
}
