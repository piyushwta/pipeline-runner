import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { RunChangedEvent } from '../../../server/src/contract.ts';

const FLUSH_MS = 100;
const RECONNECT_MS = 2_000;

/**
 * Refetches whatever the server says has changed. Each (re)connect refetches
 * everything on screen, so changes made while disconnected are not missed.
 *
 * Hidden tabs disconnect. Browsers allow about six HTTP/1.1 connections per
 * site, so a few background tabs with open streams would block all others.
 */
export function useLiveUpdates(): boolean {
  const client = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let source: EventSource | undefined;
    let reconnectTimer: number | undefined;
    let flushTimer: number | undefined;
    // Tasks that finish together send a burst. Collect it into one refetch.
    const changed = new Map<string, RunChangedEvent>();

    function flush() {
      flushTimer = undefined;
      void client.invalidateQueries({ queryKey: ['pipelines'] });
      for (const { runId, pipelineId } of changed.values()) {
        void client.invalidateQueries({ queryKey: ['run', runId] });
        void client.invalidateQueries({ queryKey: ['runs', pipelineId] });
      }
      changed.clear();
    }

    function connect() {
      disconnect();
      const stream = new EventSource('/api/events');
      source = stream;
      stream.addEventListener('open', () => {
        setConnected(true);
        void client.invalidateQueries();
      });
      stream.addEventListener('error', () => {
        setConnected(false);
        // EventSource retries a dropped connection, but gives up on an HTTP error such as a proxy's 502.
        if (stream.readyState !== EventSource.CLOSED) return;
        reconnectTimer = window.setTimeout(connect, RECONNECT_MS);
        // It may also have been refused because the login ran out.
        void client.invalidateQueries({ queryKey: ['session'] });
      });
      stream.addEventListener('run-changed', (message) => {
        const event = JSON.parse(message.data) as RunChangedEvent;
        changed.set(event.runId, event);
        flushTimer ??= window.setTimeout(flush, FLUSH_MS);
      });
    }

    function disconnect() {
      window.clearTimeout(reconnectTimer);
      source?.close();
    }

    const onVisibilityChange = () => (document.hidden ? disconnect() : connect());
    document.addEventListener('visibilitychange', onVisibilityChange);
    if (!document.hidden) connect();

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearTimeout(flushTimer);
      disconnect();
    };
  }, [client]);

  return connected;
}
