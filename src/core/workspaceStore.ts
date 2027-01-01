import type {
  CharacterCard,
  ChatThread,
  UserPersona,
} from '../types/sable';
import type { SableStoreState } from '../services/storage';

export type WorkspaceSliceKey = 'all' | 'meta' | 'characters' | 'threads' | 'personas' | 'nav';

export interface WorkspaceDirtySnapshot {
  metaDirty: boolean;
  navOnly: boolean;
  secretsDirty: boolean;
  threadOrderDirty: boolean;
  charOrderDirty: boolean;
  dirtyThreadIds: string[];
  deletedThreadIds: string[];
  dirtyCharacterIds: string[];
  deletedCharacterIds: string[];
}

export interface WorkspaceStoreInstance {
  getState: () => SableStoreState;
  getVersion: () => number;
  getSliceVersion: (slice: WorkspaceSliceKey) => number;
  getThreadById: (id: string) => ChatThread | undefined;
  getCharacterById: (id: string) => CharacterCard | undefined;
  getPersonaById: (id: string) => UserPersona | undefined;
  subscribe: (slice: WorkspaceSliceKey, listener: () => void) => () => void;
  setState: (action: SableStoreState | ((prev: SableStoreState) => SableStoreState)) => SableStoreState;
  replaceStateClean: (next: SableStoreState) => void;
  updateThread: (threadId: string, updater: (t: ChatThread) => ChatThread) => SableStoreState;
  selectActiveThread: (threadId: string, characterId?: string) => SableStoreState;
  consumeDirtySnapshot: () => WorkspaceDirtySnapshot;
  peekDirtySnapshot: () => WorkspaceDirtySnapshot;
  markClean: () => void;
}

const SLICE_KEYS: WorkspaceSliceKey[] = ['all', 'meta', 'characters', 'threads', 'personas', 'nav'];

function buildIdMap<T extends { id: string }>(items: T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item && item.id) map.set(item.id, item);
  }
  return map;
}

function diffIds<T extends { id: string }>(
  prev: T[],
  prevById: Map<string, T>,
  next: T[],
  dirtyOut: Set<string>,
  deletedOut: Set<string>
): boolean {
  let orderChanged = prev.length !== next.length;
  const seen = new Set<string>();
  for (let i = 0; i < next.length; i++) {
    const item = next[i];
    const prevAtI = prev[i];
    if (!orderChanged && (!prevAtI || prevAtI.id !== item.id)) {
      orderChanged = true;
    }
    seen.add(item.id);
    const oldItem = prevById.get(item.id);
    if (oldItem !== item) {
      dirtyOut.add(item.id);
      deletedOut.delete(item.id);
    }
  }
  for (let i = 0; i < prev.length; i++) {
    const id = prev[i].id;
    if (!seen.has(id)) {
      dirtyOut.delete(id);
      deletedOut.add(id);
    }
  }
  return orderChanged;
}

function sameNonNavMeta(a: SableStoreState, b: SableStoreState): boolean {
  return (
    a.settings === b.settings &&
    a.backendConfig === b.backendConfig &&
    a.presets === b.presets &&
    a.activePresetId === b.activePresetId &&
    a.activePersonaId === b.activePersonaId &&
    a.defaultPersonaId === b.defaultPersonaId &&
    a.personaGroups === b.personaGroups &&
    a.globalBook === b.globalBook &&
    a.standaloneBooks === b.standaloneBooks &&
    a.activeGlobalBookIds === b.activeGlobalBookIds &&
    a.globalLoreSettings === b.globalLoreSettings &&
    a.managedTags === b.managedTags &&
    a.secrets === b.secrets
  );
}

/**
 * Lightweight zero-dependency external store splitting Sable's workspace into
 * observable domain slices (`nav`, `meta`, `characters`, `threads`, `personas`)
 * with O(1) ID lookup maps and explicit dirty-ID tracking for incremental saves.
 */
export function createWorkspaceStore(initialState: SableStoreState): WorkspaceStoreInstance {
  let state = initialState;
  let threadById = buildIdMap(initialState.threads);
  let characterById = buildIdMap(initialState.characters);
  let personaById = buildIdMap(initialState.personas);

  let version = 0;
  const sliceVersions: Record<WorkspaceSliceKey, number> = {
    all: 0,
    meta: 0,
    characters: 0,
    threads: 0,
    personas: 0,
    nav: 0,
  };

  const listeners = new Map<WorkspaceSliceKey, Set<() => void>>();
  for (const k of SLICE_KEYS) listeners.set(k, new Set());

  let metaDirty = false;
  let navDirty = false;
  let secretsDirty = false;
  let threadOrderDirty = false;
  let charOrderDirty = false;
  const dirtyThreadIds = new Set<string>();
  const deletedThreadIds = new Set<string>();
  const dirtyCharacterIds = new Set<string>();
  const deletedCharacterIds = new Set<string>();

  const emit = (changed: WorkspaceSliceKey[]) => {
    if (changed.length === 0) return;
    version += 1;
    sliceVersions.all += 1;
    const notifySet = new Set<() => void>();
    for (const key of changed) {
      sliceVersions[key] += 1;
      const set = listeners.get(key);
      if (set) for (const fn of set) notifySet.add(fn);
    }
    const allSet = listeners.get('all');
    if (allSet) for (const fn of allSet) notifySet.add(fn);
    for (const fn of notifySet) fn();
  };

  const markClean = () => {
    metaDirty = false;
    navDirty = false;
    secretsDirty = false;
    threadOrderDirty = false;
    charOrderDirty = false;
    dirtyThreadIds.clear();
    deletedThreadIds.clear();
    dirtyCharacterIds.clear();
    deletedCharacterIds.clear();
  };

  const snapshotDirty = (): WorkspaceDirtySnapshot => ({
    metaDirty: metaDirty || navDirty,
    navOnly:
      navDirty &&
      !metaDirty &&
      !secretsDirty &&
      !threadOrderDirty &&
      !charOrderDirty &&
      dirtyThreadIds.size === 0 &&
      deletedThreadIds.size === 0 &&
      dirtyCharacterIds.size === 0 &&
      deletedCharacterIds.size === 0,
    secretsDirty,
    threadOrderDirty,
    charOrderDirty,
    dirtyThreadIds: Array.from(dirtyThreadIds),
    deletedThreadIds: Array.from(deletedThreadIds),
    dirtyCharacterIds: Array.from(dirtyCharacterIds),
    deletedCharacterIds: Array.from(deletedCharacterIds),
  });

  const applyTransition = (prev: SableStoreState, next: SableStoreState) => {
    if (next === prev) return;
    state = next;
    const changedSlices: WorkspaceSliceKey[] = [];

    const navChanged =
      prev.activeThreadId !== next.activeThreadId ||
      prev.activeCharacterId !== next.activeCharacterId;
    if (navChanged) {
      navDirty = true;
      changedSlices.push('nav');
    }

    const otherMetaChanged = !sameNonNavMeta(prev, next);
    if (otherMetaChanged) {
      metaDirty = true;
      if (prev.secrets !== next.secrets) secretsDirty = true;
      changedSlices.push('meta');
    }

    if (prev.threads !== next.threads) {
      if (diffIds(prev.threads, threadById, next.threads, dirtyThreadIds, deletedThreadIds)) {
        threadOrderDirty = true;
      }
      threadById = buildIdMap(next.threads);
      changedSlices.push('threads');
    }

    if (prev.characters !== next.characters) {
      if (diffIds(prev.characters, characterById, next.characters, dirtyCharacterIds, deletedCharacterIds)) {
        charOrderDirty = true;
      }
      characterById = buildIdMap(next.characters);
      changedSlices.push('characters');
    }

    if (prev.personas !== next.personas) {
      metaDirty = true;
      personaById = buildIdMap(next.personas);
      changedSlices.push('personas');
    }

    if (changedSlices.length === 0 && prev !== next) {
      changedSlices.push('meta');
    }
    emit(changedSlices);
  };

  return {
    getState: () => state,
    getVersion: () => version,
    getSliceVersion: (slice) => sliceVersions[slice],
    getThreadById: (id) => threadById.get(id),
    getCharacterById: (id) => characterById.get(id),
    getPersonaById: (id) => personaById.get(id),
    subscribe: (slice, listener) => {
      let set = listeners.get(slice);
      if (!set) {
        set = new Set();
        listeners.set(slice, set);
      }
      set.add(listener);
      return () => {
        set?.delete(listener);
      };
    },
    setState: (action) => {
      const prev = state;
      const next = typeof action === 'function' ? action(prev) : action;
      applyTransition(prev, next);
      return state;
    },
    replaceStateClean: (next) => {
      state = next;
      threadById = buildIdMap(next.threads);
      characterById = buildIdMap(next.characters);
      personaById = buildIdMap(next.personas);
      markClean();
      emit(['nav', 'meta', 'characters', 'threads', 'personas']);
    },
    updateThread: (threadId, updater) => {
      const prev = state;
      const current = threadById.get(threadId);
      if (!current || current._summaryOnly) return prev;
      const updated = updater(current);
      if (updated === current) return prev;
      const idx = prev.threads.findIndex((t) => t.id === threadId);
      if (idx === -1) return prev;
      const nextThreads = prev.threads.slice();
      nextThreads[idx] = updated;
      const next: SableStoreState = { ...prev, threads: nextThreads };
      state = next;
      threadById.set(threadId, updated);
      dirtyThreadIds.add(threadId);
      deletedThreadIds.delete(threadId);
      emit(['threads']);
      return next;
    },
    selectActiveThread: (threadId, characterId) => {
      const prev = state;
      const target = threadById.get(threadId);
      const nextCharId = characterId ?? target?.characterId ?? prev.activeCharacterId;
      if (prev.activeThreadId === threadId && prev.activeCharacterId === nextCharId) {
        return prev;
      }
      const next: SableStoreState = {
        ...prev,
        activeThreadId: threadId,
        activeCharacterId: nextCharId,
      };
      state = next;
      navDirty = true;
      emit(['nav']);
      return next;
    },
    consumeDirtySnapshot: () => {
      const snap = snapshotDirty();
      markClean();
      return snap;
    },
    peekDirtySnapshot: snapshotDirty,
    markClean,
  };
}
