import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
let listening = false;
let currentOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

function handleOnlineChange() {
  const next = typeof navigator !== 'undefined' ? navigator.onLine : true;
  if (next === currentOnline) return;
  currentOnline = next;
  for (const listener of listeners) listener();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  if (!listening && typeof window !== 'undefined') {
    listening = true;
    window.addEventListener('online', handleOnlineChange);
    window.addEventListener('offline', handleOnlineChange);
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && listening && typeof window !== 'undefined') {
      listening = false;
      window.removeEventListener('online', handleOnlineChange);
      window.removeEventListener('offline', handleOnlineChange);
    }
  };
}

function getSnapshot(): boolean {
  return currentOnline;
}

function getServerSnapshot(): boolean {
  return true;
}

export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
