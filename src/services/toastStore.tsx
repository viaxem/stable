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
    /could not be opened|failed to open|quota is full|storage access|disabled|unreadable|schema version|missing.*page|partially recovered/i.test(
      msg
    );
  if (typeof window !== 'undefined') {
    timerId = window.setTimeout(
      dismissToast,
      undoAction ? 4800 : isErrorToast ? 5500 : 2600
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

  return (
    <div
      role="status"
      className={`fixed bottom-16 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-xl ${
        undo ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
    >
      <span>{message}</span>
      {undo && (
        <button
          type="button"
          onClick={() => {
            const fn = undo.onUndo;
            dismissToast();
            fn();
          }}
          className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-semibold text-white hover:opacity-90"
        >
          {undo.label}
        </button>
      )}
    </div>
  );
};
