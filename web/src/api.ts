import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ApiError,
  PipelineDto,
  PipelineListItemDto,
  RunDto,
  RunStatus,
  RunSummaryDto,
  TaskDefinition,
} from '../../server/src/contract.ts';

export class RequestError extends Error {
  readonly details: { path: string; message: string }[];

  constructor({ error, details = [] }: ApiError) {
    super(error);
    this.details = details;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, init);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new RequestError((body as ApiError | null) ?? { error: `The server returned ${response.status}` });
  }
  return body as T;
}

const post = <T>(path: string, body?: unknown) =>
  request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });

export const isActive = (status: RunStatus | undefined) => status === 'queued' || status === 'running';

/** Live events drive updates. This slow poll only covers an event that got lost. */
const pollWhile = (active: boolean | undefined) => (active ? 10_000 : false);

export const usePipelines = () =>
  useQuery({
    queryKey: ['pipelines'],
    queryFn: () => request<PipelineListItemDto[]>('/pipelines'),
    refetchInterval: ({ state }) => pollWhile(state.data?.some((p) => isActive(p.latestRun?.status))),
  });

export const usePipeline = (id: string) =>
  useQuery({ queryKey: ['pipeline', id], queryFn: () => request<PipelineDto>(`/pipelines/${id}`) });

export const useRuns = (pipelineId: string) =>
  useQuery({
    queryKey: ['runs', pipelineId],
    queryFn: () => request<RunSummaryDto[]>(`/pipelines/${pipelineId}/runs`),
    refetchInterval: ({ state }) => pollWhile(state.data?.some((run) => isActive(run.status))),
  });

export const useRun = (id: string) =>
  useQuery({
    queryKey: ['run', id],
    queryFn: () => request<RunDto>(`/runs/${id}`),
    refetchInterval: ({ state }) => pollWhile(isActive(state.data?.status)),
  });

export function useCreatePipeline() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; tasks: TaskDefinition[] }) => post<PipelineDto>('/pipelines', input),
    onSuccess: () => client.invalidateQueries({ queryKey: ['pipelines'] }),
  });
}

export function useStartRun() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (pipelineId: string) => post<RunDto>(`/pipelines/${pipelineId}/runs`),
    onSuccess: (run) => {
      client.setQueryData(['run', run.id], run);
      return Promise.all([
        client.invalidateQueries({ queryKey: ['pipelines'] }),
        client.invalidateQueries({ queryKey: ['runs', run.pipelineId] }),
      ]);
    },
  });
}
