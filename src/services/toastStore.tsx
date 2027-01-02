import React, { useSyncExternalStore } from 'react';

export interface ToastUndoAction {
  label: string;
  onUndo: () => void;
}

export interface ToastSnapshot {
  message: string | null;
  undo: ToastUndoAction | null;
}

const EMPTY_SNAPSHOT: ToastSnapshot = { message: null, undo: null };

let currentSnapshot: ToastSnapshot = EMPTY_SNAPSHOT;
let timerId: number | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const cb of listeners) cb();
}

export function dismissToast(): void {
  if (timerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(timerId);
    timerId = null;
  }
  if (currentSnapshot === EMPTY_SNAPSHOT) return;
  currentSnapshot = EMPTY_SNAPSHOT;
  emit();
}

export function showToast(msg: string, undoAction?: ToastUndoAction): void {
  if (timerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(timerId);
    timerId = null;
  }
  currentSnapshot = { message: msg, undo: undoAction ?? null };
  emit();
  const isErrorToast =
    /could not be opened|failed to open|quota is full|storage access|disabled|unreadable|schema version|missing.*page|partially recovered|fallback|api key|unavailable|failed|error/i.test(
      msg
    );
  if (typeof window !== 'undefined') {
    timerId = window.setTimeout(
      dismissToast,
      undoAction ? 4800 : isErrorToast ? 5500 : 2800
    );
  }
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot(): ToastSnapshot {
  return currentSnapshot;
}

export const ToastHost: React.FC = () => {
  const { message, undo } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (!message) return null;

  const isLongOrError =
    message.length > 56 ||
    /fallback|api key|unavailable|failed|error|could not|disabled/i.test(message);

  return (
    <div
      role="status"
      onClick={() => {
        if (!undo && isLongOrError) dismissToast();
      }}
      className={`fixed bottom-16 left-1/2 -translate-x-1/2 z-50 flex w-fit max-w-[min(calc(100vw-2rem),26rem)] flex-wrap items-center justify-center gap-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-medium leading-relaxed text-[var(--text-primary)] shadow-xl whitespace-pre-wrap break-words ${
        isLongOrError ? 'text-left' : 'text-center'
      } ${undo || isLongOrError ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'}`}
    >
      <span className="min-w-0 max-w-full">{message}</span>
      {undo && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const fn = undo.onUndo;
            dismissToast();
            fn();
          }}
          className="shrink-0 rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90"
        >
          {undo.label}
        </button>
      )}
    </div>
  );
};
