import type { MessageGenStats, RegexRule } from '../types/sable';
import { applyRegexRules, stripLeadingSpeakerPrefix } from './prose';
import { estimateTokensCalibrated } from './tokenEstimator';

export interface SpeakerIdentity {
  name?: string;
  title?: string;
}

export function buildSpeakerAliases(
  primaryChar?: SpeakerIdentity | null,
  groupMembers?: SpeakerIdentity[]
): string[] {
  const aliases = new Set<string>();
  const addFromIdentity = (identity?: SpeakerIdentity | null) => {
    if (!identity) return;
    const name = typeof identity.name === 'string' ? identity.name.trim() : '';
    if (name) {
      aliases.add(name);
      const firstToken = name.split(/\s+/)[0]?.trim();
      if (firstToken && firstToken.length >= 2) {
        aliases.add(firstToken);
      }
    }
    const title = typeof identity.title === 'string' ? identity.title.trim() : '';
    if (title) {
      aliases.add(title);
    }
  };

  addFromIdentity(primaryChar);
  if (Array.isArray(groupMembers)) {
    for (const member of groupMembers) {
      addFromIdentity(member);
    }
  }
  return Array.from(aliases);
}

export interface ResolveGenerationOutcomeParams {
  reason: 'completed' | 'aborted' | 'error';
  accumulated: string;
  accumulatedReasoning: string;
  stripSpeakerPrefix: boolean;
  speakerAliases: string[];
  regexRules?: RegexRule[];
  startedAt: number;
  firstTokenAt: number | null;
  finishedAt: number;
  model: string;
  errorMessage?: string | null;
  actualCompletionTokens?: number;
}

export type GenerationOutcome =
  | {
      action: 'cleanup-empty';
      errorMessage: string | null;
    }
  | {
      action: 'commit';
      text: string;
      reasoning: string;
      stats: MessageGenStats;
      errorMessage: string | null;
    };

export function resolveGenerationOutcome(
  params: ResolveGenerationOutcomeParams
): GenerationOutcome {
  const {
    reason,
    accumulated,
    accumulatedReasoning,
    stripSpeakerPrefix,
    speakerAliases,
    regexRules,
    startedAt,
    firstTokenAt,
    finishedAt,
    model,
    errorMessage,
    actualCompletionTokens,
  } = params;

  let text = stripSpeakerPrefix
    ? stripLeadingSpeakerPrefix(accumulated, speakerAliases)
    : accumulated;
  text = applyRegexRules(text, regexRules, 'ai_output').trim();

  if (!text) {
    if (reason === 'aborted') {
      return { action: 'cleanup-empty', errorMessage: null };
    }
    if (reason === 'error') {
      return {
        action: 'cleanup-empty',
        errorMessage: errorMessage || 'Generation failed before any text was received.',
      };
    }
    return {
      action: 'cleanup-empty',
      errorMessage:
        'Model returned an empty reply. Check your provider settings, context length, or try again.',
    };
  }

  const durationMs = Math.max(1, Math.round(finishedAt - startedAt));
  const ttftMs =
    firstTokenAt !== null ? Math.max(0, Math.round(firstTokenAt - startedAt)) : durationMs;
  const tokens =
    typeof actualCompletionTokens === 'number' &&
    Number.isFinite(actualCompletionTokens) &&
    actualCompletionTokens > 0
      ? Math.round(actualCompletionTokens)
      : estimateTokensCalibrated(text);
  const tps = Number(((tokens / durationMs) * 1000).toFixed(1));

  return {
    action: 'commit',
    text,
    reasoning: accumulatedReasoning.trim(),
    stats: {
      ttftMs,
      durationMs,
      tokens,
      tps,
      model,
    },
    errorMessage: reason === 'error' ? (errorMessage ?? 'Generation failed.') : null,
  };
}
