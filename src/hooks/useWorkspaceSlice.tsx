import React, { createContext, useCallback, useContext, useRef, useSyncExternalStore } from 'react';
import type { WorkspaceSliceKey, WorkspaceStoreInstance } from '../core/workspaceStore';
import type { SableStoreState } from '../services/storage';

const WorkspaceStoreContext = createContext<WorkspaceStoreInstance | null>(null);

export const WorkspaceStoreProvider: React.FC<{
  store: WorkspaceStoreInstance;
  children: React.ReactNode;
}> = ({ store, children }) => (
  <WorkspaceStoreContext.Provider value={store}>{children}</WorkspaceStoreContext.Provider>
);

export function useWorkspaceStore(): WorkspaceStoreInstance {
  const ctx = useContext(WorkspaceStoreContext);
  if (!ctx) {
    throw new Error('useWorkspaceStore must be used inside <WorkspaceStoreProvider>.');
  }
  return ctx;
}

/**
 * Subscribes a component to a single WorkspaceStore slice (`nav`, `meta`, `characters`,
 * `threads`, `personas`) using referential equality on the selected output so unrelated
 * slice updates never trigger unnecessary React reconciliations.
 */
export function useWorkspaceSlice<T>(
  store: WorkspaceStoreInstance,
  slice: WorkspaceSliceKey,
  selector: (state: SableStoreState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is
): T {
  const selectorRef = useRef(selector);
  const isEqualRef = useRef(isEqual);
  selectorRef.current = selector;
  isEqualRef.current = isEqual;

  const hasCachedRef = useRef(false);
  const cachedValueRef = useRef<T>(undefined as unknown as T);
  const cachedSliceVersionRef = useRef(-1);

  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribe(slice, onStoreChange),
    [store, slice]
  );

  const getSnapshot = useCallback((): T => {
    const sliceVer = store.getSliceVersion(slice);
    if (hasCachedRef.current && cachedSliceVersionRef.current === sliceVer) {
      return cachedValueRef.current;
    }
    const next = selectorRef.current(store.getState());
    if (hasCachedRef.current && isEqualRef.current(cachedValueRef.current, next)) {
      cachedSliceVersionRef.current = sliceVer;
      return cachedValueRef.current;
    }
    cachedValueRef.current = next;
    cachedSliceVersionRef.current = sliceVer;
    hasCachedRef.current = true;
    return next;
  }, [store, slice]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Convenience hook returning a monotonic slice version counter for narrow memo deps.
 */
export function useWorkspaceSliceVersion(
  store: WorkspaceStoreInstance,
  slice: WorkspaceSliceKey
): number {
  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribe(slice, onStoreChange),
    [store, slice]
  );
  const getSnapshot = useCallback(() => store.getSliceVersion(slice), [store, slice]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Context-aware slice selector for child components mounted inside <WorkspaceStoreProvider>.
 */
export function useStoreSlice<T>(
  slice: WorkspaceSliceKey,
  selector: (state: SableStoreState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is
): T {
  const store = useWorkspaceStore();
  return useWorkspaceSlice(store, slice, selector, isEqual);
}
