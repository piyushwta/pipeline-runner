import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InviteDto, MemberDto, SessionDto } from '../../../../server/src/contract.ts';
import { post, request } from '../../shared/request.ts';

export const useSession = () =>
  useQuery({ queryKey: ['session'], queryFn: () => request<SessionDto>('/session'), staleTime: Infinity });

/** Logs in, signs up or opens the demo. All three answer with the new session. */
export function useStartSession(path: '/session' | '/signup' | '/session/demo') {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, string>) => post<SessionDto>(path, input),
    onSuccess: (session) => {
      // An expired login may have left another person's data behind.
      client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'session' });
      client.setQueryData(['session'], session);
    },
  });
}

export function useLogout() {
  return useMutation({
    mutationFn: () => request<null>('/session', { method: 'DELETE' }),
    // A full reload drops everything the previous user had loaded.
    onSuccess: () => window.location.assign('/'),
  });
}

export const useInvite = (token: string | undefined) =>
  useQuery({
    queryKey: ['invite', token],
    queryFn: () => request<{ workspaceName: string }>(`/invites/${token}`),
    enabled: token !== undefined,
  });

export const useTeam = () => useQuery({ queryKey: ['team'], queryFn: () => request<MemberDto[]>('/team') });

export const useCreateInvite = () => useMutation({ mutationFn: () => post<InviteDto>('/team/invites') });
