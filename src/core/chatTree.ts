import type {
  CharacterCard,
  ChatCheckpoint,
  ChatMessage,
  ChatThread,
  GroupReplyStrategy,
  MessageAttachment,
  MessageGenStats,
} from '../types/sable';

let idSeq = 0;
const SPEAKER_MENTION_CACHE = new Map<string, RegExp>();

export function makeId(prefix: string): string {
  idSeq = (idSeq + 1) % 100000;
  return `${prefix}-${Date.now().toString(36)}-${idSeq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createMessage(
  role: 'user' | 'assistant' | 'system',
  content: string,
  alternates: string[] = [],
  meta?: { speakerId?: string; speakerName?: string }
): ChatMessage {
  const swipes = [content, ...alternates.filter((a) => a.trim().length > 0)];
  return {
    id: makeId('msg'),
    role,
    swipes,
    activeSwipeIndex: 0,
    ...(meta?.speakerId ? { speakerId: meta.speakerId } : {}),
    ...(meta?.speakerName ? { speakerName: meta.speakerName } : {}),
    createdAt: Date.now(),
  };
}

export function swipeMessage(
  thread: ChatThread,
  messageId: string,
  delta: -1 | 1
): ChatThread {
  return {
    ...thread,
    updatedAt: Date.now(),
    messages: thread.messages.map((msg) => {
      if (msg.id !== messageId || msg.swipes.length <= 1) return msg;
      const nextIdx =
        (msg.activeSwipeIndex + delta + msg.swipes.length) % msg.swipes.length;
      return { ...msg, activeSwipeIndex: nextIdx };
    }),
  };
}

export function appendSwipeAndSelect(
  thread: ChatThread,
  messageId: string,
  initialText = ''
): ChatThread {
  return {
    ...thread,
    updatedAt: Date.now(),
    messages: thread.messages.map((msg) => {
      if (msg.id !== messageId) return msg;
      const nextSwipes = [...msg.swipes, initialText];
      const nextReasoning = msg.swipesReasoning
        ? [...msg.swipesReasoning, '']
        : undefined;
      const nextStats = msg.swipesStats
        ? [...msg.swipesStats, null]
        : undefined;
      const nextAttachments = msg.swipesAttachments
        ? [...msg.swipesAttachments, null]
        : undefined;
      const nextDiceRolls = msg.swipesDiceRolls
        ? [...msg.swipesDiceRolls, null]
        : undefined;
      return {
        ...msg,
        swipes: nextSwipes,
        ...(nextReasoning ? { swipesReasoning: nextReasoning } : {}),
        ...(nextStats ? { swipesStats: nextStats } : {}),
        ...(nextAttachments ? { swipesAttachments: nextAttachments } : {}),
        ...(nextDiceRolls ? { swipesDiceRolls: nextDiceRolls } : {}),
        activeSwipeIndex: nextSwipes.length - 1,
      };
    }),
  };
}

export function updateActiveSwipeText(
  thread: ChatThread,
  messageId: string,
  text: string,
  markEdited = true
): ChatThread {
  return {
    ...thread,
    updatedAt: Date.now(),
    messages: thread.messages.map((msg) => {
      if (msg.id !== messageId) return msg;
      const nextSwipes = [...msg.swipes];
      nextSwipes[msg.activeSwipeIndex] = text;
      return {
        ...msg,
        swipes: nextSwipes,
        ...(markEdited ? { editedAt: Date.now() } : {}),
      };
    }),
  };
}

export function updateActiveSwipeReasoning(
  thread: ChatThread,
  messageId: string,
  reasoningText: string
): ChatThread {
  return {
    ...thread,
    updatedAt: Date.now(),
    messages: thread.messages.map((msg) => {
      if (msg.id !== messageId) return msg;
      const base = msg.swipesReasoning
        ? [...msg.swipesReasoning]
        : msg.swipes.map(() => '');
      while (base.length < msg.swipes.length) base.push('');
      base[msg.activeSwipeIndex] = reasoningText;
      return {
        ...msg,
        swipesReasoning: base,
      };
    }),
  };
}

export function updateActiveSwipeStats(
  thread: ChatThread,
  messageId: string,
  stats: MessageGenStats
): ChatThread {
  return {
    ...thread,
    updatedAt: Date.now(),
    messages: thread.messages.map((msg) => {
      if (msg.id !== messageId) return msg;
      const base: Array<MessageGenStats | null> = msg.swipesStats
        ? [...msg.swipesStats]
        : msg.swipes.map(() => null);
      while (base.length < msg.swipes.length) base.push(null);
      base[msg.activeSwipeIndex] = stats;
      return {
        ...msg,
        swipesStats: base,
      };
    }),
  };
}

export function setSwipeAttachments(
  thread: ChatThread,
  messageId: string,
  attachments: MessageAttachment[],
  swipeIdx?: number
): ChatThread {
  return {
    ...thread,
    updatedAt: Date.now(),
    messages: thread.messages.map((msg) => {
      if (msg.id !== messageId) return msg;
      const targetIdx = Math.max(0, Math.min(swipeIdx ?? msg.activeSwipeIndex, msg.swipes.length - 1));
      const base: Array<MessageAttachment[] | null> = msg.swipesAttachments
        ? [...msg.swipesAttachments]
        : msg.swipes.map(() => null);
      while (base.length < msg.swipes.length) base.push(null);
      base[targetIdx] = attachments.length > 0 ? attachments.map((a) => ({ ...a })) : null;
      return {
        ...msg,
        swipesAttachments: base,
      };
    }),
  };
}

export function appendDiceRollToActiveSwipe(
  thread: ChatThread,
  messageId: string,
  record: import('./diceEngine').DiceRollRecord,
  swipeIdx?: number
): ChatThread {
  return {
    ...thread,
    updatedAt: Date.now(),
    messages: thread.messages.map((msg) => {
      if (msg.id !== messageId) return msg;
      const targetIdx = Math.max(0, Math.min(swipeIdx ?? msg.activeSwipeIndex, msg.swipes.length - 1));
      const base: Array<import('./diceEngine').DiceRollRecord[] | null> = msg.swipesDiceRolls
        ? msg.swipesDiceRolls.map((entry) => (entry ? [...entry] : null))
        : msg.swipes.map(() => null);
      while (base.length < msg.swipes.length) base.push(null);
      const currentList = base[targetIdx] ?? [];
      base[targetIdx] = [...currentList.slice(-19), record];
      return {
        ...msg,
        swipesDiceRolls: base,
      };
    }),
  };
}

export function toggleStarSwipe(
  thread: ChatThread,
  messageId: string,
  swipeIdx?: number
): ChatThread {
  return {
    ...thread,
    updatedAt: Date.now(),
    messages: thread.messages.map((msg) => {
      if (msg.id !== messageId) return msg;
      const rawIdx = swipeIdx ?? msg.activeSwipeIndex;
      if (!Number.isInteger(rawIdx) || rawIdx < 0 || rawIdx >= msg.swipes.length) return msg;
      const idx = rawIdx;
      const curr = new Set(msg.starredSwipes ?? []);
      if (curr.has(idx)) curr.delete(idx);
      else curr.add(idx);
      return {
        ...msg,
        starredSwipes: Array.from(curr).sort((a, b) => a - b),
      };
    }),
  };
}

export function deleteSwipe(
  thread: ChatThread,
  messageId: string,
  swipeIdx?: number
): ChatThread {
  return {
    ...thread,
    updatedAt: Date.now(),
    messages: thread.messages.map((msg) => {
      if (msg.id !== messageId || msg.swipes.length <= 1) return msg;
      const idx = Math.max(0, Math.min(swipeIdx ?? msg.activeSwipeIndex, msg.swipes.length - 1));
      const nextSwipes = msg.swipes.filter((_, i) => i !== idx);
      const nextReasoning = msg.swipesReasoning?.filter((_, i) => i !== idx);
      const nextStats = msg.swipesStats?.filter((_, i) => i !== idx);
      const nextAttachments = msg.swipesAttachments?.filter((_, i) => i !== idx);
      const nextDiceRolls = msg.swipesDiceRolls?.filter((_, i) => i !== idx);
      const nextStarred = msg.starredSwipes
        ?.filter((s) => s !== idx)
        .map((s) => (s > idx ? s - 1 : s));
      const nextActive = Math.max(0, Math.min(msg.activeSwipeIndex >= idx ? msg.activeSwipeIndex - 1 : msg.activeSwipeIndex, nextSwipes.length - 1));
      return {
        ...msg,
        swipes: nextSwipes,
        ...(nextReasoning ? { swipesReasoning: nextReasoning } : {}),
        ...(nextStats ? { swipesStats: nextStats } : {}),
        ...(nextAttachments ? { swipesAttachments: nextAttachments } : {}),
        ...(nextDiceRolls ? { swipesDiceRolls: nextDiceRolls } : {}),
        ...(nextStarred && nextStarred.length > 0 ? { starredSwipes: nextStarred } : { starredSwipes: undefined }),
        activeSwipeIndex: nextActive,
      };
    }),
  };
}

export function togglePinMessage(thread: ChatThread, messageId: string): ChatThread {
  return {
    ...thread,
    updatedAt: Date.now(),
    messages: thread.messages.map((msg) =>
      msg.id === messageId ? { ...msg, pinned: !msg.pinned } : msg
    ),
  };
}

export function toggleOocPersist(thread: ChatThread, messageId: string): ChatThread {
  return {
    ...thread,
    updatedAt: Date.now(),
    messages: thread.messages.map((msg) =>
      msg.id === messageId ? { ...msg, oocPersist: !msg.oocPersist } : msg
    ),
  };
}

export function deleteMessage(thread: ChatThread, messageId: string): ChatThread {
  return {
    ...thread,
    updatedAt: Date.now(),
    messages: thread.messages.filter((msg) => msg.id !== messageId),
  };
}

/**
 * Removes an empty assistant placeholder after a failed/empty generation.
 * - For newly created replies (`isRegen === false`), deletes the empty message bubble.
 * - For regenerations (`isRegen === true`), removes ONLY the empty active swipe
 *   and reverts to the prior swipe without deleting the message.
 */
export function cleanupEmptyGenerationMessage(
  thread: ChatThread,
  messageId: string,
  isRegen: boolean
): ChatThread {
  const target = thread.messages.find((m) => m.id === messageId);
  if (!target) return thread;
  const activeIdx = Math.max(0, Math.min(target.activeSwipeIndex, target.swipes.length - 1));
  const activeText = (target.swipes[activeIdx] ?? '').trim();
  const activeReasoning = (target.swipesReasoning?.[activeIdx] ?? '').trim();
  if (activeText || activeReasoning) return thread;

  if (isRegen && target.swipes.length > 1) {
    return deleteSwipe(thread, messageId, activeIdx);
  }
  if (!isRegen && target.swipes.length <= 1) {
    return deleteMessage(thread, messageId);
  }
  return thread;
}

export function forkBranchFromMessage(
  source: ChatThread,
  upToMessageId: string,
  branchName: string
): ChatThread {
  const cutIdx = source.messages.findIndex((m) => m.id === upToMessageId);
  const sliced =
    cutIdx >= 0 ? source.messages.slice(0, cutIdx + 1) : [...source.messages];
  const clonedMessages: ChatMessage[] = sliced.map((m) => ({
    ...m,
    swipes: [...m.swipes],
    ...(m.swipesReasoning ? { swipesReasoning: [...m.swipesReasoning] } : {}),
    ...(m.swipesStats ? { swipesStats: [...m.swipesStats] } : {}),
    ...(m.swipesAttachments
      ? { swipesAttachments: m.swipesAttachments.map((list) => (list ? list.map((a) => ({ ...a })) : null)) }
      : {}),
    ...(m.starredSwipes ? { starredSwipes: [...m.starredSwipes] } : {}),
  }));

  return {
    id: makeId('chat'),
    characterId: source.characterId,
    personaId: source.personaId,
    branchName: branchName.trim() || 'Branch',
    parentChatId: source.id,
    forkedFromMessageId: upToMessageId,
    authorNoteOverride: source.authorNoteOverride,
    memorySummary: source.memorySummary,
    ...(source.characterOverrides ? { characterOverrides: { ...source.characterOverrides } } : {}),
    ...(source.stateTracker && source.stateTracker.length > 0
      ? { stateTracker: source.stateTracker.map((item) => ({ ...item })) }
      : {}),
    ...(source.sceneDigests && source.sceneDigests.length > 0
      ? {
          sceneDigests: source.sceneDigests
            .filter((d) => cutIdx < 0 || d.rangeEnd <= cutIdx)
            .map((d) => ({ ...d, keywords: [...d.keywords] })),
        }
      : {}),
    ...(source.chatLorebookIds && source.chatLorebookIds.length > 0
      ? { chatLorebookIds: [...source.chatLorebookIds] }
      : {}),
    ...(source.lorebookMode && source.lorebookMode !== 'all'
      ? { lorebookMode: source.lorebookMode }
      : {}),
    ...(source.isGroup
      ? {
          isGroup: true,
          groupMemberIds: [...(source.groupMemberIds ?? [])],
          groupStrategy: source.groupStrategy,
        }
      : {}),
    messages: clonedMessages,
    updatedAt: Date.now(),
  };
}

/**
 * Marks/updates an in-thread checkpoint on `messageId` without creating a duplicate chat card.
 */
export function createCheckpointFromMessage(
  source: ChatThread,
  messageId: string,
  name = ''
): { updatedSource: ChatThread; checkpoint: ChatCheckpoint } {
  const existingForMsg = (source.checkpoints ?? []).find((c) => c.messageId === messageId);
  const label =
    name.trim() ||
    existingForMsg?.name ||
    `Checkpoint ${(source.checkpoints?.length ?? 0) + 1}`;
  const checkpoint: ChatCheckpoint = {
    id: existingForMsg?.id ?? makeId('ckpt'),
    name: label,
    messageId,
    createdAt: Date.now(),
  };
  const nextCheckpoints = [
    ...(source.checkpoints ?? []).filter((c) => c.messageId !== messageId),
    checkpoint,
  ];
  const updatedSource: ChatThread = {
    ...source,
    checkpoints: nextCheckpoints,
    updatedAt: Date.now(),
  };
  return { updatedSource, checkpoint };
}

export function removeCheckpoint(source: ChatThread, checkpointId: string): ChatThread {
  return {
    ...source,
    checkpoints: (source.checkpoints ?? []).filter((c) => c.id !== checkpointId),
    updatedAt: Date.now(),
  };
}

/**
 * Rewinds `thread` back to a saved checkpoint and automatically forks any
 * post-checkpoint messages into an archived branch for the Chat Tree.
 */
export function respawnToCheckpoint(
  thread: ChatThread,
  checkpointId?: string
): {
  updatedThread: ChatThread;
  checkpoint: ChatCheckpoint;
  forkedBranch: ChatThread | null;
} | null {
  const list = thread.checkpoints ?? [];
  if (list.length === 0) return null;

  const target =
    (checkpointId ? list.find((c) => c.id === checkpointId) : undefined) ??
    list[list.length - 1];
  if (!target) return null;

  const cpIdx = thread.messages.findIndex((m) => m.id === target.messageId);
  if (cpIdx < 0) return null;

  let forkedBranch: ChatThread | null = null;
  if (cpIdx < thread.messages.length - 1) {
    const baseLabel = thread.branchName.trim() || (thread.isGroup ? 'Room' : 'Story');
    const lastMsg = thread.messages[thread.messages.length - 1];
    const cloned = forkBranchFromMessage(thread, lastMsg.id, `${baseLabel} (Fork)`);
    forkedBranch = {
      ...cloned,
      forkedFromMessageId: target.messageId,
      checkpoints: [],
    };
  }

  const keptMessages = thread.messages.slice(0, cpIdx + 1).map((m) => ({
    ...m,
    swipes: [...m.swipes],
    ...(m.swipesReasoning ? { swipesReasoning: [...m.swipesReasoning] } : {}),
    ...(m.swipesStats ? { swipesStats: [...m.swipesStats] } : {}),
    ...(m.swipesAttachments
      ? { swipesAttachments: m.swipesAttachments.map((list) => (list ? list.map((a) => ({ ...a })) : null)) }
      : {}),
    ...(m.starredSwipes ? { starredSwipes: [...m.starredSwipes] } : {}),
  }));
  const keptIds = new Set(keptMessages.map((m) => m.id));

  const updatedThread: ChatThread = {
    ...thread,
    messages: keptMessages,
    checkpoints: list.filter((c) => keptIds.has(c.messageId)),
    updatedAt: Date.now(),
  };

  return { updatedThread, checkpoint: target, forkedBranch };
}

export function getRoomPlaceholderName(
  thread: Pick<ChatThread, 'isGroup' | 'groupMemberIds' | 'characterId'>,
  characters: Pick<CharacterCard, 'id' | 'name'>[]
): string {
  if (!thread.isGroup) return '';
  const ids = thread.groupMemberIds?.length ? thread.groupMemberIds : [thread.characterId];
  const names = ids
    .map((id) => characters.find((c) => c.id === id)?.name?.trim())
    .filter((n): n is string => Boolean(n));
  return names.length > 0 ? `Room with ${names.join(', ')}` : 'Room';
}

export function getThreadDisplayName(
  thread: Pick<ChatThread, 'branchName' | 'isGroup' | 'groupMemberIds' | 'characterId'>,
  characters: Pick<CharacterCard, 'id' | 'name'>[]
): string {
  if (thread.isGroup) {
    return thread.branchName.trim() || getRoomPlaceholderName(thread, characters);
  }
  return thread.branchName.trim() || 'Main Story';
}

function getRootThreadId(threadMap: Map<string, ChatThread>, startId: string): string {
  let currId = startId;
  const visited = new Set<string>();
  while (currId && !visited.has(currId)) {
    visited.add(currId);
    const node = threadMap.get(currId);
    if (!node?.parentChatId || !threadMap.has(node.parentChatId)) {
      return currId;
    }
    currId = node.parentChatId;
  }
  return startId;
}

/**
 * Returns the threads visible in the Chat Tree canvas:
 * - For a Room: ONLY branches belonging to that specific Room's branch family.
 * - For a Single chat: all open single chats AND all Rooms involving that character.
 */
export function getChatTreeThreads(
  allThreads: ChatThread[],
  activeThread: ChatThread,
  characterId: string
): ChatThread[] {
  if (activeThread.isGroup) {
    const map = new Map(allThreads.map((t) => [t.id, t]));
    const activeRootId = getRootThreadId(map, activeThread.id);
    return allThreads.filter(
      (t) => t.isGroup && getRootThreadId(map, t.id) === activeRootId
    );
  }

  return allThreads.filter(
    (t) =>
      (!t.isGroup && t.characterId === characterId) ||
      (t.isGroup &&
        (t.characterId === characterId || Boolean(t.groupMemberIds?.includes(characterId))))
  );
}


/**
 * Picks the next character to speak in a multi-character group chat.
 */
export function selectNextGroupSpeaker(
  members: CharacterCard[],
  thread: ChatThread,
  strategy: GroupReplyStrategy = thread.groupStrategy ?? 'natural',
  explicitMemberId?: string
): CharacterCard | null {
  if (members.length === 0) return null;
  if (explicitMemberId) {
    const found = members.find((m) => m.id === explicitMemberId);
    if (found) return found;
  }
  const muted = new Set(thread.groupMutedIds ?? []);
  const activeMembers = members.filter((m) => !muted.has(m.id));
  const roster = activeMembers.length > 0 ? activeMembers : members;

  if (thread.groupForcedNextSpeakerId) {
    const forced = roster.find((m) => m.id === thread.groupForcedNextSpeakerId);
    if (forced) return forced;
  }
  if (roster.length === 1) return roster[0];

  const lastAssistant = [...thread.messages].reverse().find((m) => m.role === 'assistant');
  const lastSpeakerId = lastAssistant?.speakerId;

  if (strategy === 'list') {
    const idx = roster.findIndex((m) => m.id === lastSpeakerId);
    return roster[(idx + 1) % roster.length];
  }

  if (strategy === 'pooled') {
    const used = new Set(thread.groupPooledUsedIds ?? []);
    const remaining = roster.filter((m) => !used.has(m.id));
    if (remaining.length > 0) {
      return remaining[Math.floor(Math.random() * remaining.length)];
    }
    return roster[Math.floor(Math.random() * roster.length)];
  }

  if (strategy === 'natural') {
    const lastText =
      thread.messages.length > 0
        ? (thread.messages[thread.messages.length - 1].swipes[
            thread.messages[thread.messages.length - 1].activeSwipeIndex
          ] ?? '').toLowerCase()
        : '';
    // Direct name mentions take priority (word-boundary aware so "Al" won't match "always")
    const mentioned = roster.filter((m) => {
      if (m.id === lastSpeakerId) return false;
      const cleanName = m.name.trim();
      if (!cleanName) return false;
      let re = SPEAKER_MENTION_CACHE.get(cleanName);
      if (!re) {
        const escaped = cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        re = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
        if (SPEAKER_MENTION_CACHE.size >= 128) {
          const oldest = SPEAKER_MENTION_CACHE.keys().next().value;
          if (oldest !== undefined) SPEAKER_MENTION_CACHE.delete(oldest);
        }
        SPEAKER_MENTION_CACHE.set(cleanName, re);
      }
      return re.test(lastText);
    });
    if (mentioned.length > 0) return mentioned[0];

    // Weighted random by talkativeness * optional room weight multiplier, avoiding immediate self-repeat
    const pool = roster.filter((m) => m.id !== lastSpeakerId);
    const candidates = pool.length > 0 ? pool : roster;
    const weights = candidates.map((m) => {
      const mult = thread.groupWeights?.[m.id];
      const safeMult = typeof mult === 'number' && Number.isFinite(mult) && mult > 0 ? mult : 1;
      return Math.max(0.05, (m.talkativeness ?? 0.5) * safeMult);
    });
    const total = weights.reduce((a, b) => a + b, 0);
    let roll = Math.random() * total;
    for (let i = 0; i < candidates.length; i++) {
      roll -= weights[i];
      if (roll <= 0) return candidates[i];
    }
    return candidates[0];
  }

  return roster[0];
}

/**
 * Exports a chat thread in standard JSONL transcript format.
 */
export function exportThreadAsJsonl(
  thread: ChatThread,
  characterName: string,
  userName: string
): string {
  const header = JSON.stringify({
    user_name: userName,
    character_name: characterName,
    create_date: new Date(thread.updatedAt || Date.now()).toISOString(),
    branch_name: thread.branchName,
    ...(thread.memorySummary ? { memory_summary: thread.memorySummary } : {}),
    ...(thread.authorNoteOverride ? { author_note: thread.authorNoteOverride } : {}),
  });
  const lines = thread.messages.map((m) => {
    const isUser = m.role === 'user';
    return JSON.stringify({
      name: isUser ? userName : m.speakerName || characterName,
      is_user: isUser,
      is_system: m.role === 'system',
      send_date: new Date(m.createdAt || Date.now()).toISOString(),
      mes: m.swipes[m.activeSwipeIndex] ?? m.swipes[0] ?? '',
      swipes: m.swipes,
      swipe_id: m.activeSwipeIndex,
      ...(m.swipesReasoning ? { swipes_reasoning: m.swipesReasoning } : {}),
      ...(m.swipesStats ? { swipesStats: m.swipesStats } : {}),
      ...(m.swipesAttachments ? { swipesAttachments: m.swipesAttachments } : {}),
      ...(m.starredSwipes ? { starredSwipes: m.starredSwipes } : {}),
      ...(m.speakerId ? { speakerId: m.speakerId } : {}),
      ...(m.pinned ? { pinned: true } : {}),
      ...(m.ooc ? { ooc: true } : {}),
      ...(m.oocPersist ? { oocPersist: true } : {}),
    });
  });
  return [header, ...lines].join('\n');
}

const MAX_JSONL_IMPORT_BYTES = 25 * 1024 * 1024;
const MAX_JSONL_MESSAGES = 10_000;
const UNSAFE_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function stripUnsafeKeys(val: unknown, depth = 0): unknown {
  if (depth > 16 || val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map((item) => stripUnsafeKeys(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (UNSAFE_JSON_KEYS.has(k)) continue;
    out[k] = stripUnsafeKeys(v, depth + 1);
  }
  return out;
}

/**
 * Imports a JSONL chat transcript into a ChatThread.
 */
export function importThreadFromJsonl(
  rawText: string,
  characterId: string,
  personaId: string,
  fallbackBranchName = 'Imported Chat'
): ChatThread {
  if (rawText.length > MAX_JSONL_IMPORT_BYTES) {
    throw new Error('JSONL chat file exceeds the 25 MB safety limit.');
  }
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    throw new Error('JSONL chat file is empty.');
  }
  if (lines.length > MAX_JSONL_MESSAGES + 1) {
    throw new Error(`JSONL chat file exceeds the ${MAX_JSONL_MESSAGES.toLocaleString()} message safety limit.`);
  }

  let branchName = fallbackBranchName;
  let memorySummary: string | undefined;
  let authorNoteOverride: string | undefined;
  const messages: ChatMessage[] = [];

  for (let i = 0; i < lines.length; i++) {
    const parsedRaw = stripUnsafeKeys(JSON.parse(lines[i]));
    if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) continue;
    const obj = parsedRaw as Record<string, unknown>;
    if (i === 0 && !('mes' in obj) && ('user_name' in obj || 'character_name' in obj || 'chat_metadata' in obj)) {
      if (typeof obj.branch_name === 'string' && obj.branch_name.trim()) {
        branchName = obj.branch_name.trim();
      }
      if (typeof obj.memory_summary === 'string' && obj.memory_summary.trim()) {
        memorySummary = obj.memory_summary;
      }
      if (typeof obj.author_note === 'string' && obj.author_note.trim()) {
        authorNoteOverride = obj.author_note;
      }
      continue;
    }
    const text = typeof obj.mes === 'string' ? obj.mes : String(obj.content ?? '');
    const isUser = Boolean(obj.is_user ?? obj.role === 'user');
    const isSystem = Boolean(obj.is_system ?? obj.role === 'system');
    const role: 'user' | 'assistant' | 'system' = isSystem ? 'system' : isUser ? 'user' : 'assistant';
    const rawSwipes = Array.isArray(obj.swipes)
      ? obj.swipes.map((s) => String(s))
      : [text];
    const swipes = rawSwipes.length > 0 ? rawSwipes : [text];
    const swipeIdxRaw = Number(obj.swipe_id ?? 0);
    const activeSwipeIndex =
      Number.isInteger(swipeIdxRaw) && swipeIdxRaw >= 0 && swipeIdxRaw < swipes.length
        ? swipeIdxRaw
        : 0;
    const rawReasoning = Array.isArray(obj.swipes_reasoning)
      ? obj.swipes_reasoning.map((r) => String(r ?? ''))
      : undefined;
    const rawStats = Array.isArray(obj.swipesStats)
      ? obj.swipesStats.slice(0, swipes.length).map((entry) => {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
          const st = entry as Record<string, unknown>;
          const cleanNum = (val: unknown) =>
            typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : undefined;
          const ttftMs = cleanNum(st.ttftMs);
          const durationMs = cleanNum(st.durationMs);
          const tokens = cleanNum(st.tokens);
          const tps = cleanNum(st.tps);
          const model =
            typeof st.model === 'string' && st.model.trim()
              ? st.model.trim().slice(0, 160)
              : undefined;
          if (
            ttftMs === undefined &&
            durationMs === undefined &&
            tokens === undefined &&
            tps === undefined &&
            model === undefined
          ) {
            return null;
          }
          return {
            ...(ttftMs !== undefined ? { ttftMs } : {}),
            ...(durationMs !== undefined ? { durationMs } : {}),
            ...(tokens !== undefined ? { tokens } : {}),
            ...(tps !== undefined ? { tps } : {}),
            ...(model !== undefined ? { model } : {}),
          };
        })
      : undefined;
    const rawAttachments = Array.isArray(obj.swipesAttachments)
      ? obj.swipesAttachments.slice(0, swipes.length).map((entry): MessageAttachment[] | null => {
          if (!Array.isArray(entry)) return null;
          const items: MessageAttachment[] = [];
          for (const rawAtt of entry.slice(0, 8)) {
            if (!rawAtt || typeof rawAtt !== 'object' || Array.isArray(rawAtt)) continue;
            const rec = rawAtt as Record<string, unknown>;
            const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 128) : '';
            const assetRef = typeof rec.assetRef === 'string' ? rec.assetRef.trim().slice(0, 256) : '';
            const mime = typeof rec.mime === 'string' ? rec.mime.trim().toLowerCase().slice(0, 64) : '';
            const sizeBytes = typeof rec.sizeBytes === 'number' && Number.isFinite(rec.sizeBytes) && rec.sizeBytes >= 0 ? Math.floor(rec.sizeBytes) : 0;
            if (!id || !assetRef.startsWith('idb-asset://') || !/^image\/(png|jpe?g|webp|gif|avif)$/.test(mime)) {
              continue;
            }
            const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim().slice(0, 160) : undefined;
            const width = typeof rec.width === 'number' && Number.isFinite(rec.width) && rec.width > 0 ? Math.floor(rec.width) : undefined;
            const height = typeof rec.height === 'number' && Number.isFinite(rec.height) && rec.height > 0 ? Math.floor(rec.height) : undefined;
            items.push({
              id,
              assetRef,
              mime,
              sizeBytes,
              ...(name ? { name } : {}),
              ...(width ? { width } : {}),
              ...(height ? { height } : {}),
            });
          }
          return items.length > 0 ? items : null;
        })
      : undefined;
    const rawStarred = Array.isArray(obj.starredSwipes)
      ? Array.from(
          new Set(
            obj.starredSwipes
              .map((v) => Number(v))
              .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < swipes.length)
          )
        )
      : undefined;
    const ts = typeof obj.send_date === 'string' ? Date.parse(obj.send_date) : Date.now();
    const safeSpeakerId =
      typeof obj.speakerId === 'string' && obj.speakerId.trim()
        ? obj.speakerId.trim().slice(0, 128)
        : undefined;
    const safeSpeakerName =
      typeof obj.name === 'string' && !isUser && obj.name.trim()
        ? obj.name.trim().slice(0, 128)
        : undefined;
    messages.push({
      id: makeId('msg'),
      role,
      swipes,
      activeSwipeIndex,
      ...(rawReasoning ? { swipesReasoning: rawReasoning } : {}),
      ...(rawStats ? { swipesStats: rawStats } : {}),
      ...(rawAttachments ? { swipesAttachments: rawAttachments } : {}),
      ...(rawStarred ? { starredSwipes: rawStarred } : {}),
      ...(safeSpeakerId ? { speakerId: safeSpeakerId } : {}),
      ...(obj.pinned ? { pinned: true } : {}),
      ...(obj.ooc ? { ooc: true } : {}),
      ...(obj.oocPersist ? { oocPersist: true } : {}),
      ...(safeSpeakerName ? { speakerName: safeSpeakerName } : {}),
      createdAt: Number.isFinite(ts) ? ts : Date.now(),
    });
  }

  return {
    id: makeId('chat'),
    characterId,
    personaId,
    branchName,
    ...(memorySummary ? { memorySummary } : {}),
    ...(authorNoteOverride ? { authorNoteOverride } : {}),
    messages,
    updatedAt: Date.now(),
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Exports a chat thread as clean, readable Markdown.
 */
export function exportThreadAsMarkdown(
  thread: ChatThread,
  characterName: string,
  userName: string
): string {
  const title = thread.branchName.trim() || characterName;
  const lines: string[] = [
    `# ${title}`,
    '',
    `*${characterName} & ${userName} · Exported ${new Date().toLocaleDateString()}*`,
    '',
  ];
  if (thread.memorySummary?.trim()) {
    lines.push('> **Story Summary**', `> ${thread.memorySummary.trim().replace(/\n/g, '\n> ')}`, '');
  }
  lines.push('---', '');
  for (const m of thread.messages) {
    if (m.role === 'system' || m.ooc) continue;
    const speaker = m.role === 'user' ? userName : m.speakerName || characterName;
    const body = (m.swipes[m.activeSwipeIndex] ?? m.swipes[0] ?? '').trim();
    if (!body) continue;
    lines.push(`### ${speaker}${m.pinned ? ' ★' : ''}`, '', body, '');
  }
  return lines.join('\n');
}

/**
 * Exports a chat thread as a standalone, XSS-safe editorial HTML story file.
 */
export function exportThreadAsHtml(
  thread: ChatThread,
  characterName: string,
  userName: string
): string {
  const title = escapeHtml(thread.branchName.trim() || characterName);
  const safeChar = escapeHtml(characterName);
  const safeUser = escapeHtml(userName);
  const formatSafeProse = (raw: string): string => {
    const escaped = escapeHtml(raw);
    return escaped
      .split(/\n{2,}/)
      .map((para) => {
        const parts = para.split(/(`[^`\n]+`)/g);
        const formatted = parts
          .map((part) => {
            if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
              return `<code>${part.slice(1, -1)}</code>`;
            }
            return part
              .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
              .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
          })
          .join('')
          .replace(/\n/g, '<br>');
        return `<p>${formatted}</p>`;
      })
      .join('\n');
  };

  const summaryHtml = thread.memorySummary?.trim()
    ? `<aside class="summary"><strong>Story Summary</strong>${formatSafeProse(thread.memorySummary.trim())}</aside>`
    : '';

  const turnsHtml = thread.messages
    .filter((m) => m.role !== 'system' && !m.ooc)
    .map((m) => {
      const speaker = escapeHtml(m.role === 'user' ? userName : m.speakerName || characterName);
      const body = (m.swipes[m.activeSwipeIndex] ?? m.swipes[0] ?? '').trim();
      if (!body) return '';
      const cls = m.role === 'user' ? 'turn user' : 'turn assistant';
      return `<article class="${cls}"><header><span class="speaker">${speaker}</span>${m.pinned ? '<span class="pin">Pinned</span>' : ''}</header>${formatSafeProse(body)}</article>`;
    })
    .filter(Boolean)
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: #0e0c10; color: #ece6e2; font: 16px/1.75 Georgia, serif; }
  main { max-width: 720px; margin: 0 auto; padding: 3rem 1.25rem 5rem; }
  h1 { font-size: 2rem; margin: 0 0 .25rem; letter-spacing: -.02em; }
  .meta { color: #9a8f8a; font: 13px/1.4 system-ui, sans-serif; margin-bottom: 2rem; }
  .summary { border-left: 2px solid #d97a5c; padding: .75rem 1rem; margin: 1.5rem 0 2rem; background: #161319; font: 14px/1.6 system-ui, sans-serif; color: #cfc5c0; }
  .turn { margin: 0 0 1.75rem; padding: 1rem 1.15rem; border-radius: 12px; }
  .turn.user { background: #17141b; border: 1px solid #2b2530; }
  .turn header { display: flex; gap: .5rem; align-items: center; margin-bottom: .5rem; font: 600 13px/1 system-ui, sans-serif; color: #d97a5c; }
  .pin { font-size: 11px; color: #9a8f8a; font-weight: 500; }
  p { margin: 0 0 .85rem; }
  p:last-child { margin-bottom: 0; }
  em { color: #a79ea2; }
  code { font-family: ui-monospace, monospace; font-size: .9em; background: #1e1a22; padding: .1em .35em; border-radius: 4px; }
</style>
</head>
<body>
<main>
  <h1>${title}</h1>
  <div class="meta">${safeChar} &amp; ${safeUser} &middot; Exported ${escapeHtml(new Date().toLocaleDateString())}</div>
  ${summaryHtml}
  ${turnsHtml}
</main>
</body>
</html>`;
}
