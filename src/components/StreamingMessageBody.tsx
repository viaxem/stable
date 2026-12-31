import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Brain, ChevronDown } from 'lucide-react';
import type { MacroContext, RegexRule, UserSettings } from '../types/sable';
import { DEFAULT_REASONING_CONFIG } from '../core/seedData';
import { resolveMacros } from '../core/macros';
import { applyRegexRules, splitReasoning } from '../core/prose';
import type { DiceRollConfig, DiceRollRecord } from '../core/diceEngine';
import { streamBufferStore, type StreamBufferSnapshot } from '../core/streamBuffer';
import { DiceRollInlineDivider } from './chat/DiceRollMarkers';
import { ProseText, type FindHighlightOptions } from './ProseText';

const INACTIVE_SNAPSHOT: StreamBufferSnapshot = Object.freeze({
  threadId: '',
  messageId: '',
  runId: 0,
  text: '',
  reasoning: '',
  active: false,
});

const CROSS_PARAGRAPH_PATTERN_RE = /\\n|\\r|\\s\\S|\[\^/;
const WHOLE_MSG_ANCHOR_RE = /(^|[^\\])(?:\^|\$)/;

function hasWholeMessageAnchor(pattern: string): boolean {
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch === ']' && inClass) {
      inClass = false;
      continue;
    }
    if (!inClass && (ch === '^' || ch === '$')) {
      return true;
    }
  }
  return false;
}

export function hasCrossParagraphDisplayRule(rules?: RegexRule[]): boolean {
  if (!rules || rules.length === 0) return false;
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    if (!r || r.enabled === false) continue;
    const placements = r.placements;
    if (Array.isArray(placements) && !placements.includes('display')) continue;
    const flags = r.flags ?? '';
    const pattern = r.pattern ?? '';
    if (flags.includes('s')) return true;
    if (CROSS_PARAGRAPH_PATTERN_RE.test(pattern)) return true;
    if (!flags.includes('m') && WHOLE_MSG_ANCHOR_RE.test(pattern) && hasWholeMessageAnchor(pattern)) {
      return true;
    }
  }
  return false;
}

/**
 * Finds the last `\n\n` boundary strictly outside fenced code blocks,
 * hidden `~~~` blocks, reasoning `<think>` tags, and open `{...}` macros.
 * Returns `0` if no safe committed split exists yet.
 */
function findSafeParagraphSplit(
  raw: string,
  reasoningAutoParse: boolean,
  openTag: string,
  closeTag: string
): number {
  const len = raw.length;
  if (len < 64) return 0;

  const openLower = openTag.trim().toLowerCase();
  const closeLower = closeTag.trim().toLowerCase();
  const checkReasoning = reasoningAutoParse && openLower.length > 0 && closeLower.length > 0;
  const rawLower = checkReasoning ? raw.toLowerCase() : '';
  const alignedLower = checkReasoning && rawLower.length === len;

  let inFence = false;
  let inTilde = false;
  let thinkDepth = 0;
  let braceDepth = 0;
  let atLineStart = true;
  let lastSafeSplit = 0;

  let i = 0;
  while (i < len) {
    const ch = raw.charCodeAt(i);

    if (atLineStart && ch === 96 /* ` */ && !inTilde && thinkDepth === 0) {
      if (raw.charCodeAt(i + 1) === 96 && raw.charCodeAt(i + 2) === 96) {
        inFence = !inFence;
        atLineStart = false;
        i += 3;
        continue;
      }
    }
    if (!inFence && ch === 126 /* ~ */ && thinkDepth === 0) {
      if (raw.charCodeAt(i + 1) === 126 && raw.charCodeAt(i + 2) === 126) {
        inTilde = !inTilde;
        atLineStart = false;
        i += 3;
        continue;
      }
    }
    if (alignedLower && !inFence && !inTilde && ch === openLower.charCodeAt(0)) {
      if (rawLower.startsWith(openLower, i)) {
        thinkDepth++;
        atLineStart = false;
        i += openLower.length;
        continue;
      }
    }
    if (alignedLower && !inFence && !inTilde && thinkDepth > 0 && ch === closeLower.charCodeAt(0)) {
      if (rawLower.startsWith(closeLower, i)) {
        thinkDepth--;
        atLineStart = false;
        i += closeLower.length;
        continue;
      }
    }
    if (!inFence && !inTilde && thinkDepth === 0) {
      if (ch === 123 /* { */) {
        braceDepth++;
      } else if (ch === 125 /* } */ && braceDepth > 0) {
        braceDepth--;
      } else if (ch === 10 /* \n */ && raw.charCodeAt(i + 1) === 10 && braceDepth === 0) {
        // Consume contiguous blank lines so we split cleanly on the boundary
        let nextPos = i + 2;
        while (nextPos < len && raw.charCodeAt(nextPos) === 10) nextPos++;
        lastSafeSplit = nextPos;
        atLineStart = true;
        i = nextPos;
        continue;
      }
    }

    if (ch === 10 /* \n */) {
      atLineStart = true;
    } else if (ch !== 32 && ch !== 9 && ch !== 13) {
      atLineStart = false;
    }
    i++;
  }

  return lastSafeSplit;
}

interface StreamCommitCache {
  configKey: string;
  committedSource: string;
  committedThinking: string;
  committedRawDisplay: string;
  committedDisplay: string;
}

export interface StreamingMessageBodyProps {
  threadId: string;
  messageId: string;
  activeSwipeIndex: number;
  isUser: boolean;
  isStreamingRow: boolean;
  characterName: string;
  macroCtx: MacroContext;
  settings: UserSettings;
  reasoningCfg: typeof DEFAULT_REASONING_CONFIG;
  committedThinking: string;
  committedRawDisplayBody: string;
  committedDisplayBody: string;
  committedIsUnclosed: boolean;
  /** Optional raw active swipe text used strictly when inline dice anchors are present. */
  rawMessageText?: string;
  /** Optional settled dice rolls anchored to exact pause offsets inside this swipe. */
  diceRolls?: DiceRollRecord[];
  diceConfig?: DiceRollConfig;
  /** Optional pre-merged regex rules (user + Tack Room modules). */
  effectiveRegexRules?: RegexRule[];
  findHighlight?: FindHighlightOptions;
  tackRoomCallbacks?: import('./TackRoomBlocks').TackRoomBlocksCallbacks;
  onZoomImage: (img: { src: string; alt: string }) => void;
}

/**
 * Leaf component isolating high-frequency LLM token updates via
 * `useSyncExternalStore` with paragraph-committed incremental parsing.
 * Committed paragraphs are parsed once and memoized; each animation frame
 * only re-runs macros, reasoning detection, display regex, and `<ProseText>`
 * over the trailing active paragraph.
 */
export const StreamingMessageBody = React.memo<StreamingMessageBodyProps>(
  ({
    threadId,
    messageId,
    activeSwipeIndex,
    isUser,
    isStreamingRow,
    characterName,
    macroCtx,
    settings,
    reasoningCfg,
    committedThinking,
    committedRawDisplayBody,
    committedDisplayBody,
    committedIsUnclosed,
    rawMessageText,
    diceRolls,
    diceConfig,
    effectiveRegexRules,
    findHighlight,
    tackRoomCallbacks,
    onZoomImage,
  }) => {
    const activeRegexRules = effectiveRegexRules ?? settings.regexRules;
    const subscribe = useCallback(
      (cb: () => void) => (isStreamingRow ? streamBufferStore.subscribe(messageId, cb) : () => {}),
      [isStreamingRow, messageId]
    );
    const getSnapshot = useCallback(
      () => (isStreamingRow ? streamBufferStore.getSnapshot(messageId) : INACTIVE_SNAPSHOT),
      [isStreamingRow, messageId]
    );
    const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

    const useLive = isStreamingRow && snap.active && snap.threadId === threadId && !isUser;
    const reasoningEnabled = reasoningCfg.requestReasoning !== false;
    const crossParagraphRules = useMemo(
      () => hasCrossParagraphDisplayRule(activeRegexRules),
      [activeRegexRules]
    );

    const commitCacheRef = useRef<StreamCommitCache | null>(null);
    const parseConfigRef = useRef<{
      macroCtx: MacroContext;
      rules: RegexRule[] | undefined;
    } | null>(null);

    const liveParsed = useMemo(() => {
      if (!useLive) {
        commitCacheRef.current = null;
        parseConfigRef.current = null;
        return null;
      }

      const rawText = snap.text;
      const storedReasoning = reasoningEnabled ? snap.reasoning.trim() : '';
      const configKey = `${messageId}|${reasoningEnabled ? 1 : 0}|${reasoningCfg.autoParse ? 1 : 0}|${reasoningCfg.prefix}|${reasoningCfg.suffix}`;

      const depsChanged =
        !parseConfigRef.current ||
        parseConfigRef.current.macroCtx !== macroCtx ||
        parseConfigRef.current.rules !== activeRegexRules;
      if (depsChanged) {
        parseConfigRef.current = { macroCtx, rules: activeRegexRules };
        commitCacheRef.current = null;
      }

      const splitAt = crossParagraphRules
        ? 0
        : findSafeParagraphSplit(
            rawText,
            reasoningEnabled && reasoningCfg.autoParse,
            reasoningCfg.prefix,
            reasoningCfg.suffix
          );

      const parseSlice = (sliceText: string) => {
        const resolved = resolveMacros(sliceText, { ...macroCtx, seed: messageId });
        const parsed =
          reasoningEnabled && reasoningCfg.autoParse
            ? splitReasoning(resolved, reasoningCfg.prefix, reasoningCfg.suffix)
            : { thinking: '', content: resolved, isUnclosed: false };
        const rawDisplay = reasoningEnabled && reasoningCfg.autoParse ? parsed.content : resolved;
        const display = applyRegexRules(rawDisplay, activeRegexRules, 'display');
        return {
          thinking: parsed.thinking,
          rawDisplay,
          display,
          isUnclosed: parsed.isUnclosed,
        };
      };

      if (splitAt <= 0) {
        commitCacheRef.current = null;
        const full = parseSlice(rawText);
        const combined = [storedReasoning, full.thinking].filter(Boolean).join('\n\n').trim();
        return {
          combinedThinking: combined,
          rawDisplayBody: full.rawDisplay,
          committedDisplayPart: '',
          tailDisplayPart: full.display,
          isUnclosed: full.isUnclosed,
        };
      }

      const prefixRaw = rawText.slice(0, splitAt);
      const tailRaw = rawText.slice(splitAt);
      let cache = commitCacheRef.current;

      if (
        !cache ||
        cache.configKey !== configKey ||
        !prefixRaw.startsWith(cache.committedSource)
      ) {
        const parsedPrefix = parseSlice(prefixRaw);
        cache = {
          configKey,
          committedSource: prefixRaw,
          committedThinking: parsedPrefix.thinking,
          committedRawDisplay: parsedPrefix.rawDisplay,
          committedDisplay: parsedPrefix.display,
        };
        commitCacheRef.current = cache;
      } else if (prefixRaw.length > cache.committedSource.length) {
        const deltaRaw = prefixRaw.slice(cache.committedSource.length);
        const parsedDelta = parseSlice(deltaRaw);
        cache = {
          configKey,
          committedSource: prefixRaw,
          committedThinking: [cache.committedThinking, parsedDelta.thinking]
            .filter(Boolean)
            .join('\n\n'),
          committedRawDisplay: [cache.committedRawDisplay, parsedDelta.rawDisplay]
            .filter(Boolean)
            .join('\n\n'),
          committedDisplay: [cache.committedDisplay, parsedDelta.display]
            .filter((s) => s.length > 0)
            .join('\n\n'),
        };
        commitCacheRef.current = cache;
      }

      const tail = tailRaw.length > 0 ? parseSlice(tailRaw) : { thinking: '', rawDisplay: '', display: '', isUnclosed: false };
      const combinedThinking = [storedReasoning, cache.committedThinking, tail.thinking]
        .filter(Boolean)
        .join('\n\n')
        .trim();
      const rawDisplayBody = [cache.committedRawDisplay, tail.rawDisplay]
        .filter(Boolean)
        .join('\n\n');

      return {
        combinedThinking,
        rawDisplayBody,
        committedDisplayPart: cache.committedDisplay,
        tailDisplayPart: tail.display,
        isUnclosed: tail.isUnclosed,
      };
    }, [
      useLive,
      snap.text,
      snap.reasoning,
      macroCtx,
      messageId,
      reasoningEnabled,
      reasoningCfg.autoParse,
      reasoningCfg.prefix,
      reasoningCfg.suffix,
      activeRegexRules,
      crossParagraphRules,
    ]);

    const combinedThinking = liveParsed ? liveParsed.combinedThinking : committedThinking;
    const rawDisplayBody = liveParsed ? liveParsed.rawDisplayBody : committedRawDisplayBody;
    const isUnclosed = liveParsed ? liveParsed.isUnclosed : committedIsUnclosed;

    const isLiveThinking =
      isStreamingRow && !rawDisplayBody && (Boolean(combinedThinking) || isUnclosed);

    const [reasonOpen, setReasonOpen] = useState(reasoningCfg.autoExpand);
    useEffect(() => {
      if (isLiveThinking) setReasonOpen(true);
      else setReasonOpen(reasoningCfg.autoExpand);
    }, [isLiveThinking, reasoningCfg.autoExpand, messageId, activeSwipeIndex]);

    const handleImageClick = useCallback(
      (src: string, alt: string) => onZoomImage({ src, alt }),
      [onZoomImage]
    );

    const hasLiveSplit =
      liveParsed !== null &&
      liveParsed.committedDisplayPart.trim().length > 0 &&
      liveParsed.tailDisplayPart.trim().length > 0;
    const singleDisplayBody = liveParsed
      ? liveParsed.committedDisplayPart.trim()
        ? liveParsed.committedDisplayPart
        : liveParsed.tailDisplayPart
      : committedDisplayBody;

    const anchoredRolls = useMemo(() => {
      if (!diceRolls || !diceConfig || diceRolls.length === 0) return null;
      const withOffsets = diceRolls
        .filter(
          (r): r is DiceRollRecord & { anchorCharOffset: number } =>
            typeof r.anchorCharOffset === 'number' &&
            Number.isInteger(r.anchorCharOffset) &&
            r.anchorCharOffset >= 0
        )
        .sort((a, b) => a.anchorCharOffset - b.anchorCharOffset || a.createdAt - b.createdAt);
      return withOffsets.length > 0 ? withOffsets : null;
    }, [diceRolls, diceConfig]);

    const anchoredSegments = useMemo(() => {
      if (!anchoredRolls || !diceConfig) return null;
      const source = useLive ? snap.text : (rawMessageText ?? '');
      if (!source) return null;

      const parseSegment = (sliceText: string): string => {
        if (!sliceText) return '';
        const resolved = resolveMacros(sliceText, { ...macroCtx, seed: messageId });
        const parsed =
          !isUser && reasoningEnabled && reasoningCfg.autoParse
            ? splitReasoning(resolved, reasoningCfg.prefix, reasoningCfg.suffix)
            : { thinking: '', content: resolved, isUnclosed: false };
        const rawDisp =
          !isUser && reasoningEnabled && reasoningCfg.autoParse ? parsed.content : resolved;
        return applyRegexRules(rawDisp, activeRegexRules, 'display');
      };

      const nodes: Array<
        | { kind: 'text'; key: string; text: string }
        | { kind: 'roll'; key: string; record: DiceRollRecord }
      > = [];
      let cursor = 0;
      for (const roll of anchoredRolls) {
        const clamped = Math.max(cursor, Math.min(source.length, roll.anchorCharOffset));
        const beforeSlice = source.slice(cursor, clamped);
        const beforeText = parseSegment(beforeSlice);
        if (beforeText.trim()) {
          nodes.push({ kind: 'text', key: `seg-${cursor}-${clamped}`, text: beforeText });
        }
        nodes.push({ kind: 'roll', key: `roll-${roll.id}`, record: roll });
        cursor = clamped;
      }
      const tailSlice = source.slice(cursor);
      const tailText = parseSegment(tailSlice);
      if (tailText.trim()) {
        nodes.push({ kind: 'text', key: `seg-${cursor}-end`, text: tailText });
      }
      return nodes.length > 0 ? nodes : null;
    }, [
      anchoredRolls,
      diceConfig,
      useLive,
      snap.text,
      rawMessageText,
      macroCtx,
      messageId,
      isUser,
      reasoningEnabled,
      reasoningCfg.autoParse,
      reasoningCfg.prefix,
      reasoningCfg.suffix,
      activeRegexRules,
    ]);

    return (
      <>
        {!isUser && reasoningEnabled && reasoningCfg.showThinking && combinedThinking && (
          <details
            open={reasonOpen}
            onToggle={(e) => setReasonOpen((e.currentTarget as HTMLDetailsElement).open)}
            data-testid="reasoning-block"
            className="group/reason rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 overflow-hidden"
          >
            <summary className="cursor-pointer list-none px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-secondary)] select-none">
              <span className="inline-flex items-center gap-1.5">
                <Brain className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>{isLiveThinking ? 'Thinking...' : 'Thought process'}</span>
              </span>
              <ChevronDown className="w-3.5 h-3.5 transition-transform group-open/reason:rotate-180" />
            </summary>
            <div className="px-3 pb-2.5 pt-1 border-t border-[var(--border-subtle)] text-xs leading-relaxed text-[var(--text-muted)] whitespace-pre-wrap break-words font-mono">
              {combinedThinking}
            </div>
          </details>
        )}

        {anchoredSegments && diceConfig ? (
          <div className="space-y-1">
            {anchoredSegments.map((seg) =>
              seg.kind === 'roll' ? (
                <DiceRollInlineDivider key={seg.key} record={seg.record} config={diceConfig} />
              ) : (
                <ProseText
                  key={seg.key}
                  text={seg.text}
                  settings={settings}
                  variables={macroCtx.variables}
                  onImageClick={handleImageClick}
                  findHighlight={findHighlight}
                  tackRoomCallbacks={tackRoomCallbacks}
                  interactiveBlocks={!isUser && !isStreamingRow}
                />
              )
            )}
          </div>
        ) : hasLiveSplit && liveParsed ? (
          <div className="space-y-2.5">
            <ProseText
              text={liveParsed.committedDisplayPart}
              settings={settings}
              variables={macroCtx.variables}
              onImageClick={handleImageClick}
              findHighlight={findHighlight}
              tackRoomCallbacks={tackRoomCallbacks}
              interactiveBlocks={false}
            />
            <ProseText
              text={liveParsed.tailDisplayPart}
              settings={settings}
              variables={macroCtx.variables}
              onImageClick={handleImageClick}
              findHighlight={findHighlight}
              tackRoomCallbacks={tackRoomCallbacks}
              interactiveBlocks={false}
            />
          </div>
        ) : singleDisplayBody ? (
          <ProseText
            text={singleDisplayBody}
            settings={settings}
            variables={macroCtx.variables}
            onImageClick={handleImageClick}
            findHighlight={findHighlight}
            tackRoomCallbacks={tackRoomCallbacks}
            interactiveBlocks={!isUser && !isStreamingRow}
          />
        ) : !isLiveThinking ? (
          <div className="text-sm text-[var(--text-muted)] italic">
            {isStreamingRow
              ? `Writing as ${characterName}...`
              : combinedThinking && !reasoningCfg.showThinking
                ? '(Thinking hidden)'
                : '(Empty reply)'}
          </div>
        ) : null}
      </>
    );
  }
);
