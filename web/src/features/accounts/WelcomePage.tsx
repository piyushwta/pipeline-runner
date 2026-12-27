import { useState, type FormEvent } from 'react';
import { ErrorBox } from '../../shared/ui.tsx';
import { useInvite, useStartSession } from './accounts-api.ts';

const formValues = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
};

/** What someone sees before logging in. With an invite token it only offers to join. */
export function WelcomePage({ hasDemo, inviteToken }: { hasDemo: boolean; inviteToken?: string }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const demo = useStartSession('/session/demo');

  return (
    <div className="welcome">
      <section>
        <h1>Pipeline Runner</h1>
        <p className="lead">
          Something happens in your business, such as a new order. Pipeline Runner does the follow-up work in the
          right order and shows you exactly where it got stuck.
        </p>
        {hasDemo && !inviteToken && (
          <>
            <button className="primary" disabled={demo.isPending} onClick={() => demo.mutate({})}>
              Open the demo
            </button>
            <p className="muted">No account needed. It is a food delivery company called QuickBite.</p>
            {demo.error && <ErrorBox error={demo.error} />}
          </>
        )}
      </section>
      <section className="card">
        {inviteToken ? (
          <JoinForm token={inviteToken} />
        ) : mode === 'login' ? (
          <LoginForm />
        ) : (
          <SignupForm />
        )}
        {!inviteToken && (
          <p>
            <button className="text" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
              {mode === 'login' ? 'Create an account' : 'I already have an account'}
            </button>
          </p>
        )}
      </section>
    </div>
  );
}

function LoginForm() {
  const login = useStartSession('/session');
  return (
    <form onSubmit={(event) => login.mutate(formValues(event))}>
      <h2>Log in</h2>
      <label>
        Email
        <input name="email" type="email" autoComplete="username" required />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      {login.error && <ErrorBox error={login.error} />}
      <button className="primary" disabled={login.isPending}>
        Log in
      </button>
    </form>
  );
}

function PersonFields() {
  return (
    <>
      <label>
        Your name
        <input name="name" autoComplete="name" required maxLength={100} />
      </label>
      <label>
        Email
        <input name="email" type="email" autoComplete="username" required />
      </label>
      <label>
        Password (at least 8 characters)
        <input name="password" type="password" autoComplete="new-password" required minLength={8} />
      </label>
    </>
  );
}

function SignupForm() {
  const signup = useStartSession('/signup');
  return (
    <form onSubmit={(event) => signup.mutate(formValues(event))}>
      <h2>Create an account</h2>
      <label>
        Company name
        <input name="workspaceName" autoComplete="organization" required maxLength={100} />
      </label>
      <PersonFields />
      {signup.error && <ErrorBox error={signup.error} />}
      <button className="primary" disabled={signup.isPending}>
        Create account
      </button>
    </form>
  );
}

function JoinForm({ token }: { token: string }) {
  const invite = useInvite(token);
  const signup = useStartSession('/signup');
  if (invite.error) return <p>This invite link has expired or was already used. Ask for a new one.</p>;
  if (!invite.data) return <p className="muted">Loading…</p>;
  return (
    <form onSubmit={(event) => signup.mutate({ ...formValues(event), inviteToken: token })}>
      <h2>Join {invite.data.workspaceName}</h2>
      <PersonFields />
      {signup.error && <ErrorBox error={signup.error} />}
      <button className="primary" disabled={signup.isPending}>
        Join
      </button>
    </form>
  );
}
