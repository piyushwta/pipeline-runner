import type { UserDto } from '../../../../server/src/contract.ts';
import { ErrorBox, Loaded } from '../../shared/ui.tsx';
import { formatDateTime } from '../../shared/time.ts';
import { useCreateInvite, useTeam } from './accounts-api.ts';

export function TeamPage({ user }: { user: UserDto }) {
  const team = useTeam();
  const invite = useCreateInvite();

  return (
    <>
      <div className="page-head">
        <h1>Team</h1>
        {user.role === 'owner' && (
          <button className="primary" disabled={invite.isPending} onClick={() => invite.mutate()}>
            Create invite link
          </button>
        )}
      </div>
      {invite.error && <ErrorBox error={invite.error} />}
      {invite.data && (
        <label className="block">
          Send this link to one person. It works once, until {formatDateTime(invite.data.expiresAt)}.
          <input readOnly value={`${window.location.origin}/join/${invite.data.token}`} onFocus={(e) => e.target.select()} />
        </label>
      )}
      <Loaded query={team}>
        {(members) => (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr key={member.id}>
                    <td>{member.name}</td>
                    <td>{member.email}</td>
                    <td>{member.role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Loaded>
    </>
  );
}
