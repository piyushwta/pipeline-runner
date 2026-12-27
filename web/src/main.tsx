import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useMatch } from 'react-router';
import type { SessionDto, UserDto } from '../../server/src/contract.ts';
import { useLogout, useSession } from './features/accounts/accounts-api.ts';
import { TeamPage } from './features/accounts/TeamPage.tsx';
import { WelcomePage } from './features/accounts/WelcomePage.tsx';
import { NewPipelinePage } from './features/pipelines/NewPipelinePage.tsx';
import { PipelineListPage } from './features/pipelines/PipelineListPage.tsx';
import { PipelinePage } from './features/pipelines/PipelinePage.tsx';
import { RunPage } from './features/runs/RunPage.tsx';
import { useLiveUpdates } from './shared/live-updates.ts';
import { RequestError } from './shared/request.ts';
import { Loaded } from './shared/ui.tsx';
import './styles.css';

/** If the login ran out while the page was open, asks who is logged in, which shows the login form. */
function checkLogin(error: Error) {
  const wasLoggedIn = client.getQueryData<SessionDto>(['session'])?.user;
  if (wasLoggedIn && error instanceof RequestError && error.status === 401) {
    void client.invalidateQueries({ queryKey: ['session'] });
  }
}

const client: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: checkLogin }),
  mutationCache: new MutationCache({ onError: checkLogin }),
  // The API may be on localhost, so do not pause requests when the browser says it is offline.
  defaultOptions: { queries: { retry: 1, networkMode: 'always' }, mutations: { networkMode: 'always' } },
});

function App() {
  const session = useSession();
  const inviteToken = useMatch('/join/:token')?.params.token;
  return (
    <Loaded query={session}>
      {({ user, demoShopUrl }) =>
        user ? (
          <LoggedIn user={user} demoShopUrl={demoShopUrl} />
        ) : (
          <main>
            <WelcomePage hasDemo={demoShopUrl !== null} inviteToken={inviteToken} />
          </main>
        )
      }
    </Loaded>
  );
}

function LoggedIn({ user, demoShopUrl }: { user: UserDto } & Pick<SessionDto, 'demoShopUrl'>) {
  const connected = useLiveUpdates();
  const logout = useLogout();
  return (
    <>
      <header>
        <nav>
          <Link to="/">
            <strong>Pipeline Runner</strong>
          </Link>
          <NavLink to="/" end>
            Pipelines
          </NavLink>
          <NavLink to="/team">Team</NavLink>
        </nav>
        <nav>
          <span className={`live ${connected ? 'on' : ''}`} role="status">
            {connected ? 'Live' : 'Reconnecting…'}
          </span>
          <span className="muted">
            {user.name}, {user.workspaceName}
          </span>
          <button onClick={() => logout.mutate()} disabled={logout.isPending}>
            Log out
          </button>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<PipelineListPage demoShopUrl={demoShopUrl} />} />
          <Route path="/pipelines/new" element={<NewPipelinePage />} />
          <Route path="/pipelines/:id" element={<PipelinePage />} />
          <Route path="/runs/:id" element={<RunPage />} />
          <Route path="/team" element={<TeamPage user={user} />} />
          <Route path="/join/:token" element={<Navigate to="/" replace />} />
          <Route path="*" element={<p className="empty">Page not found</p>} />
        </Routes>
      </main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
