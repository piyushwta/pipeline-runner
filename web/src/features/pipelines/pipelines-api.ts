import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PipelineDto, PipelineListItemDto, TaskDefinition } from '../../../../server/src/contract.ts';
import { post, request } from '../../shared/request.ts';
import { isActive, pollWhile } from '../runs/runs-api.ts';

export const usePipelines = () =>
  useQuery({
    queryKey: ['pipelines'],
    queryFn: () => request<PipelineListItemDto[]>('/pipelines'),
    refetchInterval: ({ state }) => pollWhile(state.data?.some((p) => isActive(p.latestRun?.status))),
  });

export const usePipeline = (id: string) =>
  useQuery({ queryKey: ['pipeline', id], queryFn: () => request<PipelineDto>(`/pipelines/${id}`) });

export function useCreatePipeline() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; sampleInput: string; tasks: TaskDefinition[] }) =>
      post<PipelineDto>('/pipelines', input),
    onSuccess: () => client.invalidateQueries({ queryKey: ['pipelines'] }),
  });
}
