export function hasIndexedDB(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

export function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
  if (e.code === 22 || e.code === 1014) return true;
  return typeof e.message === 'string' && /quota/i.test(e.message);
}

export type IdbErrorCategory =
  | 'blocked'
  | 'private-or-denied'
  | 'version-mismatch'
  | 'quota'
  | 'corrupt-or-schema'
  | 'unavailable'
  | 'open-failed';

export class SableIdbError extends Error {
  readonly category: IdbErrorCategory;
  readonly causeDetail?: string;

  constructor(category: IdbErrorCategory, message: string, causeDetail?: string) {
    super(message);
    this.name = 'SableIdbError';
    this.category = category;
    this.causeDetail = causeDetail;
  }
}

export interface IdbOpenRequestLike {
  result: IDBDatabase;
  error: DOMException | Error | null;
  transaction: IDBTransaction | null;
  onupgradeneeded: ((ev: unknown) => void) | null;
  onsuccess: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onblocked: ((ev: unknown) => void) | null;
}

export interface IdbFactoryLike {
  open(name: string, version?: number): IdbOpenRequestLike;
}

export function getErrorNameAndMessage(err: unknown): { name: string; message: string } {
  if (!err || typeof err !== 'object') {
    return { name: '', message: typeof err === 'string' ? err : '' };
  }
  const e = err as { name?: unknown; message?: unknown };
  return {
    name: typeof e.name === 'string' ? e.name : '',
    message: typeof e.message === 'string' ? e.message : '',
  };
}

export function isClosingDbError(err: unknown): boolean {
  const { name, message } = getErrorNameAndMessage(err);
  return name === 'InvalidStateError' && /closing|closed|not open/i.test(message);
}

export function classifyIdbError(err: unknown): {
  category: IdbErrorCategory;
  message: string;
} {
  if (err instanceof SableIdbError) {
    return { category: err.category, message: err.message };
  }
  if (isQuotaError(err)) {
    return {
      category: 'quota',
      message: 'Browser storage quota is full — opened safely without overwriting your data.',
    };
  }
  const { name, message } = getErrorNameAndMessage(err);
  if (/blocked by another tab|timed out waiting/i.test(message)) {
    return {
      category: 'blocked',
      message:
        'IndexedDB is still locked by another tab or background page — close duplicate tabs and reload.',
    };
  }
  if (
    name === 'SecurityError' ||
    /private mode|storage access|permission|not allowed|disabled/i.test(message) ||
    (name === 'InvalidStateError' && /mutation operation was attempted/i.test(message))
  ) {
    return {
      category: 'private-or-denied',
      message:
        'Browser storage access is disabled (private mode or site-data permissions) — changes will not be saved this session.',
    };
  }
  if (name === 'VersionError') {
    return {
      category: 'version-mismatch',
      message:
        'Existing browser database has a newer schema version — update this app or clear site data for this origin.',
    };
  }
  if (
    name === 'NotFoundError' ||
    name === 'SyntaxError' ||
    name === 'DataError' ||
    /corrupt|inflate|deflate-raw|missing archived page|unreadable|safety limit|unexpected end of json/i.test(
      message
    )
  ) {
    return {
      category: 'corrupt-or-schema',
      message: message
        ? `Stored workspace data could not be read (${message}) — started safely without overwriting it.`
        : 'Stored workspace data appeared unreadable — started safely without overwriting it.',
    };
  }
  const detail = [name, message].filter(Boolean).join(': ');
  return {
    category: 'open-failed',
    message: detail
      ? `IndexedDB failed to open (${detail}) — changes will not be saved this session.`
      : 'IndexedDB failed to open — changes will not be saved this session.',
  };
}
