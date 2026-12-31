import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { streamBufferStore } from '../core/streamBuffer';

export interface ActiveStreamSession {
  runId: number;
  threadId: string;
  messageId: string;
  update: (patch: { text?: string; reasoning?: string }) => void;
  finish: () => void;
}

/**
 * Coordinates isolated LLM streaming runs outside React's root state tree.
 *
 * Only `isStreaming`, `activeStreamingMessageId`, and `activeStreamingThreadId`
 * live in React state—changing twice per generation (start & settle). High-
 * frequency token deltas flow strictly through `streamBufferStore`, while
 * `registerPartialFlush` guarantees partial replies are committed on Stop,
 * AbortError, mid-stream failure, and cross-tab takeover.
 */
export function useGenerationRunner() {
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeStreamingMessageId, setActiveStreamingMessageId] = useState<string | null>(null);
  const [activeStreamingThreadId, setActiveStreamingThreadId] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef(0);
  const isStreamingRef = useRef(false);
  useLayoutEffect(() => {
    isStreamingRef.current = isStreaming;
  }, [isStreaming]);

  const partialFlushRef = useRef<{ runId: number; flush: () => void } | null>(null);
  const teardownRef = useRef<Map<number, Promise<void>>>(new Map());

  const registerTeardown = useCallback((runId: number, teardown: Promise<void>) => {
    const tracked = teardown.catch(() => {}).finally(() => {
      if (teardownRef.current.get(runId) === tracked) {
        teardownRef.current.delete(runId);
      }
    });
    teardownRef.current.set(runId, tracked);
  }, []);

  const awaitPendingTeardowns = useCallback(async () => {
    if (teardownRef.current.size === 0) return;
    await Promise.allSettled(Array.from(teardownRef.current.values()));
  }, []);

  const beginRun = useCallback(() => {
    const prevController = abortRef.current;
    if (prevController && !prevController.signal.aborted) {
      prevController.abort();
    }
    const runId = ++activeRunIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    setIsStreaming(true);
    setStreamError(null);
    return { runId, controller };
  }, []);

  const openStreamSession = useCallback(
    (
      threadId: string,
      messageId: string,
      runId: number,
      onPartialFlush: () => void
    ): ActiveStreamSession => {
      if (activeRunIdRef.current !== runId) {
        return {
          runId,
          threadId,
          messageId,
          update: () => {},
          finish: () => {},
        };
      }
      setActiveStreamingThreadId(threadId);
      setActiveStreamingMessageId(messageId);
      streamBufferStore.begin(threadId, messageId, runId);
      partialFlushRef.current = { runId, flush: onPartialFlush };

      return {
        runId,
        threadId,
        messageId,
        update: (patch) => {
          if (activeRunIdRef.current !== runId) return;
          streamBufferStore.update(messageId, runId, patch);
        },
        finish: () => {
          if (partialFlushRef.current?.runId === runId) {
            partialFlushRef.current = null;
          }
          streamBufferStore.clear(messageId, runId);
        },
      };
    },
    []
  );

  const endRun = useCallback((runId: number, messageId: string) => {
    if (partialFlushRef.current?.runId === runId) {
      partialFlushRef.current = null;
    }
    streamBufferStore.clear(messageId, runId);
    if (activeRunIdRef.current === runId) {
      setIsStreaming(false);
      setActiveStreamingMessageId(null);
      setActiveStreamingThreadId(null);
      abortRef.current = null;
    }
  }, []);

  const flushActivePartial = useCallback(() => {
    const active = partialFlushRef.current;
    if (!active) return;
    partialFlushRef.current = null;
    try {
      active.flush();
    } catch {
      // Ensure stop/takeover cleanup always proceeds even if a partial flush fails
    }
  }, []);

  const stopGeneration = useCallback(() => {
    flushActivePartial();
    activeRunIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
    setActiveStreamingMessageId(null);
    setActiveStreamingThreadId(null);
  }, [flushActivePartial]);

  const dismissStreamError = useCallback(() => {
    setStreamError(null);
  }, []);

  return {
    isStreaming,
    isStreamingRef,
    activeStreamingMessageId,
    activeStreamingThreadId,
    streamError,
    setStreamError,
    dismissStreamError,
    abortRef,
    activeRunIdRef,
    beginRun,
    openStreamSession,
    endRun,
    flushActivePartial,
    stopGeneration,
    registerTeardown,
    awaitPendingTeardowns,
  };
}
