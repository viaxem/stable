/**
 * Lightweight, zero-dependency Quick Replies slash command parser and pipe executor.
 * Supports single commands and `|`-chained pipelines:
 *   /send <text>
 *   /continue
 *   /impersonate
 *   /setvar <key> <value>   (or /setvar key=value)
 *   /getvar <key>
 *   /note <text>
 *   /swipe <left|right|index>
 *   /lore <keywords>
 *   /help
 */

import { isUnsafeObjectKey } from './coreUtils';

export type SlashCommandName =
  | 'send'
  | 'continue'
  | 'impersonate'
  | 'setvar'
  | 'getvar'
  | 'note'
  | 'swipe'
  | 'lore'
  | 'help';

export interface ParsedSlashCommand {
  name: SlashCommandName;
  rawArg: string;
}

const KNOWN_COMMANDS = new Set<SlashCommandName>([
  'send',
  'continue',
  'impersonate',
  'setvar',
  'getvar',
  'note',
  'swipe',
  'lore',
  'help',
]);

/** Splits a command pipeline on unquoted `|` delimiters. */
function splitPipeline(input: string): string[] {
  const parts: string[] = [];
  let buf = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote && input[i - 1] !== '\\') quote = null;
      buf += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '|') {
      const segment = buf.trim();
      if (segment) parts.push(segment);
      buf = '';
      continue;
    }
    buf += ch;
  }
  const tail = buf.trim();
  if (tail) parts.push(tail);
  return parts;
}

/**
 * Parses a composer input string into a slash command pipeline when it starts with
 * a recognized `/command`. Normal prose starting with `/` (e.g., `/shrug` or paths)
 * returns `null` so it sends verbatim as chat text.
 */
export function parseSlashPipeline(input: string): ParsedSlashCommand[] | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) return null;

  const segments = splitPipeline(trimmed);
  if (segments.length === 0) return null;

  const commands: ParsedSlashCommand[] = [];
  for (const seg of segments) {
    if (!seg.startsWith('/')) return null;
    const match = seg.match(/^\/([a-zA-Z]+)(?:\s+([\s\S]*))?$/);
    if (!match) return null;
    const name = match[1].toLowerCase() as SlashCommandName;
    if (!KNOWN_COMMANDS.has(name)) return null;
    commands.push({
      name,
      rawArg: (match[2] ?? '').trim(),
    });
  }
  return commands.length > 0 ? commands : null;
}

export function parseSetVarArgs(rawArg: string): { key: string; value: string } | null {
  const clean = rawArg.trim();
  if (!clean) return null;
  const eqIdx = clean.indexOf('=');
  const spaceIdx = clean.search(/\s/);
  if (eqIdx > 0 && (spaceIdx === -1 || eqIdx < spaceIdx)) {
    const key = clean.slice(0, eqIdx).trim();
    const value = clean.slice(eqIdx + 1).trim();
    return key && !isUnsafeObjectKey(key) ? { key, value } : null;
  }
  if (spaceIdx > 0) {
    const key = clean.slice(0, spaceIdx).trim();
    const value = clean.slice(spaceIdx + 1).trim();
    return key && !isUnsafeObjectKey(key) ? { key, value } : null;
  }
  return !isUnsafeObjectKey(clean) ? { key: clean, value: '' } : null;
}

export interface SlashCommandHandlers {
  send: (text: string) => void | Promise<void>;
  continueReply: () => void | Promise<void>;
  impersonate: () => void | Promise<void>;
  setVar: (key: string, value: string) => void;
  getVar: (key: string) => string | undefined;
  setNote: (text: string) => void;
  swipe: (dir: 'left' | 'right' | number) => void;
  searchLore: (query: string) => string[];
  notify: (msg: string) => void;
}

export async function executeSlashPipeline(
  commands: ParsedSlashCommand[],
  handlers: SlashCommandHandlers
): Promise<{ handled: boolean; lastOutput: string }> {
  let pipeOutput = '';
  for (const cmd of commands) {
    const arg = cmd.rawArg.replace(/\{\{pipe\}\}/gi, () => pipeOutput);
    switch (cmd.name) {
      case 'setvar': {
        const parsed = parseSetVarArgs(arg);
        if (!parsed) {
          handlers.notify('Usage: /setvar <key> <value>');
          break;
        }
        handlers.setVar(parsed.key, parsed.value);
        pipeOutput = parsed.value;
        handlers.notify(`Set ${parsed.key} = "${parsed.value}"`);
        break;
      }
      case 'getvar': {
        const key = arg.trim();
        const val = key && !isUnsafeObjectKey(key) ? (handlers.getVar(key) ?? '') : '';
        pipeOutput = val;
        handlers.notify(key ? `${key}: ${val || '(empty)'}` : 'Usage: /getvar <key>');
        break;
      }
      case 'note': {
        handlers.setNote(arg);
        pipeOutput = arg;
        handlers.notify(arg ? "Updated Author's Note." : "Cleared Author's Note.");
        break;
      }
      case 'lore': {
        const matches = handlers.searchLore(arg);
        pipeOutput = matches.join(', ');
        handlers.notify(
          matches.length > 0
            ? `Lore matches (${matches.length}): ${matches.slice(0, 4).join(', ')}`
            : `No lore entries matched "${arg}".`
        );
        break;
      }
      case 'swipe': {
        const target = arg.trim().toLowerCase();
        if (target === 'left' || target === 'prev') handlers.swipe('left');
        else if (target === 'right' || target === 'next' || !target) handlers.swipe('right');
        else {
          const idx = Number.parseInt(target, 10);
          if (Number.isFinite(idx) && idx >= 1) handlers.swipe(idx - 1);
          else handlers.notify('Usage: /swipe <left|right|number>');
        }
        break;
      }
      case 'continue':
        await handlers.continueReply();
        break;
      case 'impersonate':
        await handlers.impersonate();
        break;
      case 'send':
        if (arg) await handlers.send(arg);
        else await handlers.continueReply();
        break;
      case 'help':
        handlers.notify(
          'Commands: /send, /continue, /impersonate, /setvar, /getvar, /note, /swipe, /lore (pipe with |)'
        );
        break;
    }
  }
  return { handled: true, lastOutput: pipeOutput };
}

export const SLASH_COMMAND_LIST: Array<{ cmd: string; hint: string }> = [
  { cmd: '/send', hint: 'Send a message (supports | pipes)' },
  { cmd: '/continue', hint: 'Continue the latest reply' },
  { cmd: '/impersonate', hint: 'Draft the next user reply' },
  { cmd: '/setvar', hint: 'Set branch variable: /setvar mood tense' },
  { cmd: '/getvar', hint: 'Read branch variable: /getvar mood' },
  { cmd: '/note', hint: "Update Author's Note for this thread" },
  { cmd: '/swipe', hint: 'Switch active swipe: /swipe left|right|2' },
  { cmd: '/lore', hint: 'Search active lorebook keywords' },
  { cmd: '/help', hint: 'Show available slash commands' },
];
