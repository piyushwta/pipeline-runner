import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { RunDto, RunStatus, RunSummaryDto } from '../../../../server/src/contract.ts';
import { postText, request } from '../../shared/request.ts';

export const isActive = (status: RunStatus | undefined) => status === 'queued' || status === 'running';

/** Live events drive updates. This slow poll only covers an event that got lost. */
export const pollWhile = (active: boolean | undefined) => (active ? 10_000 : false);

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

export function useStartRun() {
  const client = useQueryClient();
  return useMutation({
    /** `input` is the event data as JSON text. */
    mutationFn: ({ pipelineId, input }: { pipelineId: string; input: string }) =>
      postText<RunDto>(`/pipelines/${pipelineId}/runs`, input),
    onSuccess: (run) => {
      client.setQueryData(['run', run.id], run);
      return Promise.all([
        client.invalidateQueries({ queryKey: ['pipelines'] }),
        client.invalidateQueries({ queryKey: ['runs', run.pipelineId] }),
      ]);
    },
  });
}
