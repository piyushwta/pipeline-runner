import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { RunChangedEvent } from '../../server/src/contract.ts';

const FLUSH_MS = 100;

/**
 * Refetches whatever the server says has changed. EventSource reconnects by
 * itself, and each (re)connect refetches everything on screen, so changes made
 * while disconnected are not missed.
 */
export function useLiveUpdates(): boolean {
  const client = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const source = new EventSource('/api/events');
    // Tasks that finish together send a burst. Collect it into one refetch.
    const changed = new Map<string, RunChangedEvent>();
    let timer: number | undefined;

    function flush() {
      timer = undefined;
      void client.invalidateQueries({ queryKey: ['pipelines'] });
      for (const { runId, pipelineId } of changed.values()) {
        void client.invalidateQueries({ queryKey: ['run', runId] });
        void client.invalidateQueries({ queryKey: ['runs', pipelineId] });
      }
      changed.clear();
    }

    source.addEventListener('open', () => {
      setConnected(true);
      void client.invalidateQueries();
    });
    source.addEventListener('error', () => setConnected(false));
    source.addEventListener('run-changed', (message) => {
      const event = JSON.parse(message.data) as RunChangedEvent;
      changed.set(event.runId, event);
      timer ??= window.setTimeout(flush, FLUSH_MS);
    });

    return () => {
      window.clearTimeout(timer);
      source.close();
    };
  }, [client]);

  return connected;
}
