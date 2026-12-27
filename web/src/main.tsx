import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes } from 'react-router';
import { useLiveUpdates } from './live-updates.ts';
import { NewPipelinePage } from './pages/NewPipelinePage.tsx';
import { PipelineListPage } from './pages/PipelineListPage.tsx';
import { PipelinePage } from './pages/PipelinePage.tsx';
import { RunPage } from './pages/RunPage.tsx';
import './styles.css';

// The API may be on localhost, so do not pause requests when the browser says it is offline.
const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, networkMode: 'always' }, mutations: { networkMode: 'always' } },
});

function App() {
  const connected = useLiveUpdates();
  return (
    <>
      <header>
        <Link to="/">Pipeline Runner</Link>
        <span className={`live ${connected ? 'on' : ''}`} role="status">
          {connected ? 'Live' : 'Reconnecting…'}
        </span>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<PipelineListPage />} />
          <Route path="/pipelines/new" element={<NewPipelinePage />} />
          <Route path="/pipelines/:id" element={<PipelinePage />} />
          <Route path="/runs/:id" element={<RunPage />} />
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
