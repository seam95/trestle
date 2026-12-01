import React from 'react';
import type { SessionResourcesSnapshot, SubagentStatus, TranscriptMessage, WireSubagentSummary } from '@pialo/contracts';

export type PiSubagentTranscriptState = 'loading' | 'ready' | 'error';

export interface PiSubagentTranscriptOptions {
  childSessionId: string;
  open: boolean;
  status: SubagentStatus;
  endedAt?: number;
  refreshSignal?: SessionResourcesSnapshot | null;
  loadTranscript: (childSessionId: string) => Promise<{ summary: WireSubagentSummary; messages: TranscriptMessage[] }>;
}

export interface PiSubagentTranscriptResult {
  messages: TranscriptMessage[] | null | undefined;
  summary: WireSubagentSummary | null;
  state: PiSubagentTranscriptState;

  retry: () => void;
}

export function usePiSubagentTranscriptResult({
  childSessionId,
  open,
  status,
  endedAt,
  refreshSignal,
  loadTranscript,
}: PiSubagentTranscriptOptions): PiSubagentTranscriptResult {
  const [messages, setMessages] = React.useState<TranscriptMessage[] | null | undefined>(undefined);
  const [summary, setSummary] = React.useState<WireSubagentSummary | null>(null);
  const [state, setState] = React.useState<PiSubagentTranscriptState>('loading');
  const [retryNonce, setRetryNonce] = React.useState(0);
  const generationRef = React.useRef(0);
  const loadedKeyRef = React.useRef('');
  const hasLoadedRef = React.useRef(false);
  const retryRequestedRef = React.useRef(false);
  const lastChildIdRef = React.useRef(childSessionId);
  const lastRefreshSignalRef = React.useRef<SessionResourcesSnapshot | null | undefined>(refreshSignal);

  React.useEffect(() => {
    if (lastChildIdRef.current !== childSessionId) {
      lastChildIdRef.current = childSessionId;
      loadedKeyRef.current = '';
      hasLoadedRef.current = false;
      setMessages(undefined);
      setSummary(null);
      setState('loading');
    }

    const baseKey = `${open ? '1' : '0'}\u0000${childSessionId}\u0000${status}\u0000${endedAt ?? ''}`;
    const signalChanged = lastRefreshSignalRef.current !== refreshSignal;
    lastRefreshSignalRef.current = refreshSignal;

    if (!open) return;
    const isLive = status === 'running' || status === 'queued';
    const retrying = retryRequestedRef.current;
    if (loadedKeyRef.current === baseKey && !retrying && (!isLive || !signalChanged)) return;

    const generation = ++generationRef.current;
    retryRequestedRef.current = false;
    loadedKeyRef.current = baseKey;
    setState(hasLoadedRef.current ? 'ready' : 'loading');
    void loadTranscript(childSessionId)
      .then((result) => {
        if (generation !== generationRef.current) return;
        hasLoadedRef.current = true;
        setMessages(result.messages);
        setSummary(result.summary);
        setState('ready');
      })
      .catch(() => {
        if (generation !== generationRef.current) return;
        setMessages(null);
        setState('error');
      });
  }, [childSessionId, endedAt, loadTranscript, open, refreshSignal, retryNonce, status]);

  const retry = React.useCallback(() => {
    retryRequestedRef.current = true;
    loadedKeyRef.current = '';
    setRetryNonce((value) => value + 1);
  }, []);

  return { messages, summary, state, retry };
}

export function usePiSubagentTranscript(options: PiSubagentTranscriptOptions): TranscriptMessage[] | null | undefined {
  return usePiSubagentTranscriptResult(options).messages;
}
