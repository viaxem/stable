/**
 * Turbocharged STscript runtime — zero-eval, bounded-step AST interpreter.
 *
 * Supports:
 * - Chained `|` pipelines and `{{pipe}}` substitution
 * - Nested `{: ... :}` closures for control flow
 * - Control flow: `/if`, `/elif`, `/else`, `/while`, `/times`, `/break`, `/return`
 * - Variables: `/let`, `/var`, `/setvar`, `/getvar`, `/addvar`, `/inc`, `/dec`, `/flushvar`, `/setglobal`, `/getglobal`
 * - Safe math & strings: `/calc`, `/len`, `/split`, `/join`, `/replace`, `/trim`, `/regex`, `/echo`
 * - Interactive / scene / voice: `/ask`, `/mood`, `/bg`, `/speak`, `/toast`, `/delay`
 * - Chat actions: `/send`, `/continue`, `/impersonate`, `/swipe`, `/note`, `/lore`, `/help`
 *
 * Security invariants:
 * - Zero `eval` / `new Function`
 * - Prototype-key rejection on all variable reads/writes
 * - ReDoS guard via `isSafeRegexPattern` on `/regex`
 * - Hard caps on steps (`MAX_STEPS`), loop iterations (`MAX_LOOP_ITERS`), recursion (`MAX_DEPTH`), and `/delay`
 */

import { isUnsafeObjectKey } from './coreUtils';
import { isSafeRegexPattern } from './prose';

export type StScriptCommandName =
  | 'send'
  | 'continue'
  | 'impersonate'
  | 'setvar'
  | 'getvar'
  | 'addvar'
  | 'inc'
  | 'dec'
  | 'flushvar'
  | 'let'
  | 'var'
  | 'setglobal'
  | 'getglobal'
  | 'note'
  | 'swipe'
  | 'lore'
  | 'if'
  | 'elif'
  | 'else'
  | 'while'
  | 'times'
  | 'break'
  | 'return'
  | 'calc'
  | 'len'
  | 'split'
  | 'join'
  | 'replace'
  | 'trim'
  | 'regex'
  | 'echo'
  | 'ask'
  | 'mood'
  | 'bg'
  | 'speak'
  | 'toast'
  | 'delay'
  | 'help';

export const MAX_STSCRIPT_STEPS = 2000;
export const MAX_STSCRIPT_LOOP_ITERS = 250;
export const MAX_STSCRIPT_DEPTH = 12;
export const MAX_STSCRIPT_DELAY_MS = 5000;

export const KNOWN_STSCRIPT_COMMANDS = new Set<StScriptCommandName>([
  'send',
  'continue',
  'impersonate',
  'setvar',
  'getvar',
  'addvar',
  'inc',
  'dec',
  'flushvar',
  'let',
  'var',
  'setglobal',
  'getglobal',
  'note',
  'swipe',
  'lore',
  'if',
  'elif',
  'else',
  'while',
  'times',
  'break',
  'return',
  'calc',
  'len',
  'split',
  'join',
  'replace',
  'trim',
  'regex',
  'echo',
  'ask',
  'mood',
  'bg',
  'speak',
  'toast',
  'delay',
  'help',
]);

export interface ParsedStScriptCommand {
  name: StScriptCommandName;
  rawArg: string;
}

export interface StScriptTraceEntry {
  step: number;
  command: string;
  output: string;
}

export interface StScriptExecutionResult {
  handled: boolean;
  lastOutput: string;
  stepsExecuted: number;
  abortedReason?: string;
  localVars: Record<string, string>;
  trace: StScriptTraceEntry[];
}

export interface StScriptHandlers {
  send: (text: string) => void | Promise<void>;
  continueReply: () => void | Promise<void>;
  impersonate: () => void | Promise<void>;
  setVar: (key: string, value: string) => void;
  getVar: (key: string) => string | undefined;
  deleteVar?: (key: string) => void;
  setGlobalVar?: (key: string, value: string) => void;
  getGlobalVar?: (key: string) => string | undefined;
  setNote: (text: string) => void;
  swipe: (dir: 'left' | 'right' | number) => void;
  searchLore: (query: string) => string[];
  notify: (msg: string) => void;
  askUser?: (prompt: string, defaultValue?: string) => Promise<string | null>;
  setMood?: (mood: string) => void;
  setBackdrop?: (backdrop: string) => void;
  speak?: (text: string) => void | Promise<void>;
  sleep?: (ms: number) => Promise<void>;
}

/** Splits a script segment on unquoted, non-closure-nested `|` delimiters. */
export function splitStScriptPipeline(input: string): string[] {
  const parts: string[] = [];
  let buf = '';
  let quote: '"' | "'" | null = null;
  let closureDepth = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];

    if (quote) {
      if (ch === quote && input[i - 1] !== '\\') quote = null;
      buf += ch;
      continue;
    }

    if (ch === '{' && next === ':') {
      closureDepth += 1;
      buf += '{:';
      i += 1;
      continue;
    }

    if (ch === ':' && next === '}' && closureDepth > 0) {
      closureDepth -= 1;
      buf += ':}';
      i += 1;
      continue;
    }

    if (closureDepth === 0) {
      if (ch === '"' || ch === "'") {
        quote = ch;
        buf += ch;
        continue;
      }
      if (ch === '|' && next !== '|') {
        if (input[i - 1] === '|') {
          buf += ch;
          continue;
        }
        const seg = buf.trim();
        if (seg) parts.push(seg);
        buf = '';
        continue;
      }
    }

    buf += ch;
  }

  const tail = buf.trim();
  if (tail) parts.push(tail);
  return parts;
}

/** Parses a script string into STscript AST command steps if it begins with a known `/command`. */
export function parseStScript(input: string): ParsedStScriptCommand[] | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) return null;

  const segments = splitStScriptPipeline(trimmed);
  if (segments.length === 0) return null;

  const commands: ParsedStScriptCommand[] = [];
  for (const seg of segments) {
    if (!seg.startsWith('/')) return null;
    const match = seg.match(/^\/([a-zA-Z]+)(?:\s+([\s\S]*))?$/);
    if (!match) return null;
    const name = match[1].toLowerCase() as StScriptCommandName;
    if (!KNOWN_STSCRIPT_COMMANDS.has(name)) return null;
    commands.push({
      name,
      rawArg: (match[2] ?? '').trim(),
    });
  }
  return commands.length > 0 ? commands : null;
}

/** Parses `key=value`, `key value`, or `key` safely (rejecting prototype keys). */
export function parseVarAssignment(rawArg: string): { key: string; value: string } | null {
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

function stripOuterQuotes(val: string): string {
  if (val.length >= 2) {
    const first = val[0];
    const last = val[val.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return val.slice(1, -1);
    }
  }
  return val;
}

/** Extracts top-level `{: ... :}` closures and the remaining head argument. */
function extractClosures(raw: string): { head: string; closures: string[] } {
  const closures: string[] = [];
  let head = '';
  let i = 0;
  let quote: '"' | "'" | null = null;

  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (quote) {
      if (ch === quote && raw[i - 1] !== '\\') quote = null;
      head += ch;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      head += ch;
      i += 1;
      continue;
    }
    if (ch === '{' && next === ':') {
      let depth = 1;
      let j = i + 2;
      let innerQuote: '"' | "'" | null = null;
      while (j < raw.length && depth > 0) {
        const cj = raw[j];
        const nj = raw[j + 1];
        if (innerQuote) {
          if (cj === innerQuote && raw[j - 1] !== '\\') innerQuote = null;
          j += 1;
          continue;
        }
        if (cj === '"' || cj === "'") {
          innerQuote = cj;
          j += 1;
          continue;
        }
        if (cj === '{' && nj === ':') {
          depth += 1;
          j += 2;
          continue;
        }
        if (cj === ':' && nj === '}') {
          depth -= 1;
          if (depth === 0) break;
          j += 2;
          continue;
        }
        j += 1;
      }
      closures.push(raw.slice(i + 2, j).trim());
      i = depth === 0 ? j + 2 : raw.length;
      continue;
    }
    head += ch;
    i += 1;
  }

  return { head: head.trim(), closures };
}

/**
 * Zero-eval recursive-descent arithmetic evaluator supporting `+ - * / % ^ ( )`.
 * Returns `null` on invalid syntax or non-finite output.
 */
export function evaluateSafeMath(expr: string): number | null {
  const s = expr.replace(/\s+/g, '');
  if (!s || s.length > 256) return null;
  let pos = 0;

  function parseExpression(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < s.length && (s[pos] === '+' || s[pos] === '-')) {
      const op = s[pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number | null {
    let left = parsePower();
    if (left === null) return null;
    while (pos < s.length && (s[pos] === '*' || s[pos] === '/' || s[pos] === '%')) {
      const op = s[pos++];
      const right = parsePower();
      if (right === null) return null;
      if ((op === '/' || op === '%') && right === 0) return null;
      left = op === '*' ? left * right : op === '/' ? left / right : left % right;
    }
    return left;
  }

  function parsePower(): number | null {
    const base = parseUnary();
    if (base === null) return null;
    if (pos < s.length && s[pos] === '^') {
      pos += 1;
      const exp = parsePower();
      if (exp === null) return null;
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number | null {
    if (s[pos] === '+') {
      pos += 1;
      return parseUnary();
    }
    if (s[pos] === '-') {
      pos += 1;
      const v = parseUnary();
      return v === null ? null : -v;
    }
    return parsePrimary();
  }

  function parsePrimary(): number | null {
    if (s[pos] === '(') {
      pos += 1;
      const v = parseExpression();
      if (v === null || s[pos] !== ')') return null;
      pos += 1;
      return v;
    }
    const start = pos;
    let sawDot = false;
    while (pos < s.length) {
      const c = s.charCodeAt(pos);
      if (c >= 48 && c <= 57) {
        pos += 1;
      } else if (c === 46 && !sawDot) {
        sawDot = true;
        pos += 1;
      } else {
        break;
      }
    }
    if (pos === start) return null;
    const num = Number(s.slice(start, pos));
    return Number.isFinite(num) ? num : null;
  }

  const res = parseExpression();
  if (res === null || pos !== s.length || !Number.isFinite(res)) return null;
  return Number.isInteger(res) ? res : Number(res.toFixed(6));
}

const MAX_STSCRIPT_STRING_CHARS = 32_768;
const MAX_COND_DEPTH = 24;

function clampScriptString(value: string, state?: ExecState): string {
  if (value.length <= MAX_STSCRIPT_STRING_CHARS) return value;
  if (state && !state.abortedReason) {
    state.abortedReason = `Stopped: string length exceeded ${MAX_STSCRIPT_STRING_CHARS} characters.`;
  }
  return value.slice(0, MAX_STSCRIPT_STRING_CHARS);
}

function interpolateVars(
  raw: string,
  pipe: string,
  locals: Map<string, string>,
  handlers: StScriptHandlers
): string {
  let totalLen = raw.length;
  return raw.replace(/\{\{\s*(pipe|var::([^}\s]+)|getvar::([^}\s]+)|getglobal::([^}\s]+))\s*\}\}/gi, (match, full, v1, v2, v3) => {
    const low = String(full).toLowerCase();
    let replacement = '';
    if (low === 'pipe') {
      replacement = pipe;
    } else {
      const key = String(v1 || v2 || v3 || '').trim();
      if (key && !isUnsafeObjectKey(key)) {
        if (low.startsWith('getglobal::')) replacement = handlers.getGlobalVar?.(key) ?? '';
        else if (locals.has(key)) replacement = locals.get(key) ?? '';
        else replacement = handlers.getVar(key) ?? '';
      }
    }
    totalLen += replacement.length - match.length;
    if (totalLen > MAX_STSCRIPT_STRING_CHARS) {
      const room = Math.max(0, MAX_STSCRIPT_STRING_CHARS - (totalLen - replacement.length));
      totalLen = MAX_STSCRIPT_STRING_CHARS;
      return replacement.slice(0, room);
    }
    return replacement;
  });
}

function splitQuoteAware(input: string, sep: string): string[] {
  const parts: string[] = [];
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (input.startsWith(sep, i)) {
      parts.push(input.slice(start, i));
      i += sep.length - 1;
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

function findQuoteAware(input: string, op: string, caseInsensitive = false): number {
  let quote: string | null = null;
  const hay = caseInsensitive ? input.toLowerCase() : input;
  const needle = caseInsensitive ? op.toLowerCase() : op;
  for (let i = 0; i <= input.length - needle.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (hay.startsWith(needle, i)) {
      return i;
    }
  }
  return -1;
}

function evaluateCondition(condRaw: string, depth = 0): boolean {
  if (depth > MAX_COND_DEPTH) return false;
  const cond = condRaw.trim();
  if (!cond) return false;

  // Quote-aware logical OR / AND
  const orParts = splitQuoteAware(cond, '||');
  if (orParts.length > 1) {
    return orParts.some((part) => evaluateCondition(part, depth + 1));
  }
  const andParts = splitQuoteAware(cond, '&&');
  if (andParts.length > 1) {
    return andParts.every((part) => evaluateCondition(part, depth + 1));
  }
  if (cond.startsWith('!')) {
    return !evaluateCondition(cond.slice(1), depth + 1);
  }

  const ops = ['===', '!==', '==', '!=', '>=', '<=', '>', '<', ' contains '];
  for (const op of ops) {
    const idx = findQuoteAware(cond, op, op === ' contains ');
    if (idx > 0) {
      const lhsRaw = stripOuterQuotes(cond.slice(0, idx).trim());
      const rhsRaw = stripOuterQuotes(cond.slice(idx + op.length).trim());
      if (op === ' contains ') {
        return lhsRaw.toLowerCase().includes(rhsRaw.toLowerCase());
      }
      const ln = Number(lhsRaw);
      const rn = Number(rhsRaw);
      const bothNum = lhsRaw !== '' && rhsRaw !== '' && Number.isFinite(ln) && Number.isFinite(rn);
      if (op === '==' || op === '===') {
        return bothNum ? ln === rn : lhsRaw === rhsRaw;
      }
      if (op === '!=' || op === '!==') {
        return bothNum ? ln !== rn : lhsRaw !== rhsRaw;
      }
      if (bothNum) {
        if (op === '>') return ln > rn;
        if (op === '<') return ln < rn;
        if (op === '>=') return ln >= rn;
        if (op === '<=') return ln <= rn;
      }
      if (op === '>') return lhsRaw > rhsRaw;
      if (op === '<') return lhsRaw < rhsRaw;
      if (op === '>=') return lhsRaw >= rhsRaw;
      if (op === '<=') return lhsRaw <= rhsRaw;
    }
  }

  const lower = stripOuterQuotes(cond).toLowerCase();
  return lower !== '' && lower !== '0' && lower !== 'false' && lower !== 'null' && lower !== 'undefined';
}

interface ExecState {
  steps: number;
  broken: boolean;
  returned: boolean;
  returnValue: string;
  abortedReason?: string;
  lastIfMatched: boolean;
  trace: StScriptTraceEntry[];
  locals: Map<string, string>;
}

async function runBlock(
  commands: ParsedStScriptCommand[],
  handlers: StScriptHandlers,
  state: ExecState,
  initialPipe: string,
  depth: number
): Promise<string> {
  if (depth > MAX_STSCRIPT_DEPTH) {
    state.abortedReason = `Script nesting exceeded limit (${MAX_STSCRIPT_DEPTH}).`;
    return initialPipe;
  }

  let pipe = initialPipe;

  for (let i = 0; i < commands.length; i++) {
    if (state.abortedReason || state.broken || state.returned) break;
    state.steps += 1;
    if (state.steps > MAX_STSCRIPT_STEPS) {
      state.abortedReason = `Script stopped after reaching step limit (${MAX_STSCRIPT_STEPS}).`;
      break;
    }

    const cmd = commands[i];

    // Control flow commands inspect closures before interpolating inside closures!
    if (cmd.name === 'if' || cmd.name === 'elif') {
      if (cmd.name === 'elif' && state.lastIfMatched) {
        continue;
      }
      const { head, closures } = extractClosures(cmd.rawArg);
      const evalCond = interpolateVars(head, pipe, state.locals, handlers);
      const matched = evaluateCondition(evalCond);
      if (cmd.name === 'if') state.lastIfMatched = false;
      if (matched) {
        state.lastIfMatched = true;
        if (closures[0]) {
          const inner = parseStScript(closures[0]);
          if (inner) {
            pipe = await runBlock(inner, handlers, state, pipe, depth + 1);
          } else {
            pipe = interpolateVars(closures[0], pipe, state.locals, handlers);
          }
        }
      } else if (cmd.name === 'if' && closures[1]) {
        state.lastIfMatched = true;
        const elseInner = parseStScript(closures[1]);
        if (elseInner) {
          pipe = await runBlock(elseInner, handlers, state, pipe, depth + 1);
        } else {
          pipe = interpolateVars(closures[1], pipe, state.locals, handlers);
        }
      }
      state.trace.push({ step: state.steps, command: `/${cmd.name} ${evalCond}`, output: pipe });
      continue;
    }

    if (cmd.name === 'else') {
      if (!state.lastIfMatched) {
        const { head, closures } = extractClosures(cmd.rawArg);
        const body = closures[0] ?? head;
        if (body) {
          const inner = parseStScript(body);
          if (inner) {
            pipe = await runBlock(inner, handlers, state, pipe, depth + 1);
          } else {
            pipe = interpolateVars(body, pipe, state.locals, handlers);
          }
        }
        state.lastIfMatched = true;
      }
      continue;
    }

    if (cmd.name === 'times') {
      const { head, closures } = extractClosures(cmd.rawArg);
      const countRaw = interpolateVars(head, pipe, state.locals, handlers);
      const count = Math.max(0, Math.min(MAX_STSCRIPT_LOOP_ITERS, Number.parseInt(countRaw, 10) || 0));
      const bodyStr = closures[0] ?? '';
      if (bodyStr && count > 0) {
        const inner = parseStScript(bodyStr);
        for (let iter = 0; iter < count; iter++) {
          if (state.abortedReason || state.returned) break;
          state.locals.set('index', String(iter));
          if (inner) {
            pipe = await runBlock(inner, handlers, state, pipe, depth + 1);
          } else {
            pipe = interpolateVars(bodyStr, pipe, state.locals, handlers);
          }
          if (state.broken) {
            state.broken = false;
            break;
          }
        }
      }
      continue;
    }

    if (cmd.name === 'while') {
      const { head, closures } = extractClosures(cmd.rawArg);
      const bodyStr = closures[0] ?? '';
      let iter = 0;
      if (bodyStr) {
        const inner = parseStScript(bodyStr);
        while (iter < MAX_STSCRIPT_LOOP_ITERS) {
          if (state.abortedReason || state.returned) break;
          const cond = interpolateVars(head, pipe, state.locals, handlers);
          if (!evaluateCondition(cond)) break;
          iter += 1;
          if (inner) {
            pipe = await runBlock(inner, handlers, state, pipe, depth + 1);
          } else {
            pipe = interpolateVars(bodyStr, pipe, state.locals, handlers);
          }
          if (state.broken) {
            state.broken = false;
            break;
          }
        }
        if (iter >= MAX_STSCRIPT_LOOP_ITERS) {
          state.abortedReason = `Loop stopped after ${MAX_STSCRIPT_LOOP_ITERS} iterations.`;
        }
      }
      continue;
    }

    const arg = interpolateVars(cmd.rawArg, pipe, state.locals, handlers);

    switch (cmd.name) {
      case 'break':
        state.broken = true;
        break;
      case 'return':
        state.returned = true;
        state.returnValue = arg || pipe;
        pipe = state.returnValue;
        break;
      case 'echo':
        pipe = stripOuterQuotes(arg);
        break;
      case 'toast':
        handlers.notify(arg || pipe || '(empty)');
        pipe = arg || pipe;
        break;
      case 'delay': {
        const ms = Math.max(0, Math.min(MAX_STSCRIPT_DELAY_MS, Number.parseInt(arg, 10) || 0));
        if (ms > 0) {
          if (handlers.sleep) {
            await handlers.sleep(ms);
          } else {
            await new Promise<void>((r) => setTimeout(r, ms));
          }
        }
        break;
      }
      case 'let':
      case 'var': {
        const parsed = parseVarAssignment(arg);
        if (!parsed) {
          handlers.notify(`Usage: /${cmd.name} <key> <value>`);
          break;
        }
        const safeVal = clampScriptString(parsed.value, state);
        state.locals.set(parsed.key, safeVal);
        pipe = safeVal;
        break;
      }
      case 'setvar': {
        const parsed = parseVarAssignment(arg);
        if (!parsed) {
          handlers.notify('Usage: /setvar <key> <value>');
          break;
        }
        const safeVal = clampScriptString(parsed.value, state);
        handlers.setVar(parsed.key, safeVal);
        pipe = safeVal;
        handlers.notify(`Set ${parsed.key} = "${safeVal}"`);
        break;
      }
      case 'getvar': {
        const key = arg.trim();
        const val =
          key && !isUnsafeObjectKey(key)
            ? (state.locals.has(key) ? state.locals.get(key) : handlers.getVar(key)) ?? ''
            : '';
        pipe = clampScriptString(val, state);
        handlers.notify(key ? `${key}: ${pipe || '(empty)'}` : 'Usage: /getvar <key>');
        break;
      }
      case 'setglobal': {
        const parsed = parseVarAssignment(arg);
        if (!parsed) {
          handlers.notify('Usage: /setglobal <key> <value>');
          break;
        }
        const safeVal = clampScriptString(parsed.value, state);
        handlers.setGlobalVar?.(parsed.key, safeVal);
        pipe = safeVal;
        break;
      }
      case 'getglobal': {
        const key = arg.trim();
        const val = key && !isUnsafeObjectKey(key) ? (handlers.getGlobalVar?.(key) ?? '') : '';
        pipe = val;
        break;
      }
      case 'flushvar': {
        const key = arg.trim();
        if (key && !isUnsafeObjectKey(key)) {
          state.locals.delete(key);
          handlers.deleteVar?.(key);
          handlers.setVar(key, '');
          pipe = '';
        }
        break;
      }
      case 'addvar': {
        const parsed = parseVarAssignment(arg);
        if (!parsed) {
          handlers.notify('Usage: /addvar <key> <value|number>');
          break;
        }
        const cur = state.locals.has(parsed.key)
          ? state.locals.get(parsed.key) ?? ''
          : handlers.getVar(parsed.key) ?? '';
        const cn = Number(cur || 0);
        const an = Number(parsed.value);
        const nextVal = clampScriptString(
          Number.isFinite(cn) && Number.isFinite(an) && parsed.value !== ''
            ? String(cn + an)
            : `${cur}${parsed.value}`,
          state
        );
        if (state.locals.has(parsed.key)) state.locals.set(parsed.key, nextVal);
        else handlers.setVar(parsed.key, nextVal);
        pipe = nextVal;
        break;
      }
      case 'inc':
      case 'dec': {
        const key = arg.trim();
        if (!key || isUnsafeObjectKey(key)) {
          handlers.notify(`Usage: /${cmd.name} <key>`);
          break;
        }
        const cur = state.locals.has(key)
          ? state.locals.get(key) ?? '0'
          : handlers.getVar(key) ?? '0';
        const n = Number(cur);
        const nextVal = String((Number.isFinite(n) ? n : 0) + (cmd.name === 'inc' ? 1 : -1));
        if (state.locals.has(key)) state.locals.set(key, nextVal);
        else handlers.setVar(key, nextVal);
        pipe = nextVal;
        break;
      }
      case 'calc': {
        const result = evaluateSafeMath(arg || pipe);
        if (result === null) {
          handlers.notify(`Invalid math expression: "${arg || pipe}"`);
          pipe = '';
        } else {
          pipe = String(result);
        }
        break;
      }
      case 'len': {
        pipe = String((arg || pipe).length);
        break;
      }
      case 'trim': {
        pipe = (arg || pipe).trim();
        break;
      }
      case 'split': {
        const sp = arg.indexOf(' ');
        const delim = sp > 0 ? stripOuterQuotes(arg.slice(0, sp)) : ',';
        const target = sp > 0 ? arg.slice(sp + 1) : pipe;
        pipe = JSON.stringify(target.split(delim || ',').map((s) => s.trim()));
        break;
      }
      case 'join': {
        const delim = stripOuterQuotes(arg) || ', ';
        try {
          const parsed = JSON.parse(pipe);
          pipe = Array.isArray(parsed) ? clampScriptString(parsed.join(delim), state) : pipe;
        } catch {
          pipe = pipe;
        }
        break;
      }
      case 'replace': {
        const parts = arg.split(/\s+/);
        if (parts.length < 2) {
          handlers.notify('Usage: /replace <find> <replacement>');
          break;
        }
        const find = stripOuterQuotes(parts[0]);
        const repl = stripOuterQuotes(parts.slice(1).join(' '));
        pipe = find ? clampScriptString(pipe.split(find).join(repl), state) : pipe;
        break;
      }
      case 'regex': {
        const parts = arg.split(/\s+/);
        const rawPat = stripOuterQuotes(parts[0] ?? '');
        const repl = stripOuterQuotes(parts.slice(1).join(' '));
        if (!rawPat || !isSafeRegexPattern(rawPat)) {
          handlers.notify('Unsafe or missing regex pattern.');
          break;
        }
        try {
          const re = new RegExp(rawPat, 'gi');
          pipe = clampScriptString(pipe.replace(re, repl), state);
        } catch {
          handlers.notify('Invalid regex pattern.');
        }
        break;
      }
      case 'ask': {
        if (!handlers.askUser) {
          pipe = '';
          break;
        }
        const answer = await handlers.askUser(arg || 'Enter a value:', pipe || undefined);
        if (answer === null) {
          state.abortedReason = 'Cancelled.';
        } else {
          pipe = answer;
        }
        break;
      }
      case 'mood': {
        const target = arg.trim().toLowerCase() || 'neutral';
        handlers.setMood?.(target);
        pipe = target;
        break;
      }
      case 'bg': {
        const target = arg.trim();
        handlers.setBackdrop?.(target);
        pipe = target;
        break;
      }
      case 'speak': {
        const line = (arg || pipe).trim();
        if (line) await handlers.speak?.(line);
        pipe = line;
        break;
      }
      case 'note':
        handlers.setNote(arg);
        pipe = arg;
        handlers.notify(arg ? "Updated Author's Note." : "Cleared Author's Note.");
        break;
      case 'lore': {
        const matches = handlers.searchLore(arg);
        pipe = matches.join(', ');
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
          'STscript: /if /elif /else /while /times /let /setvar /addvar /inc /dec /setglobal /calc /ask /mood /bg /speak /toast /send /continue /impersonate /note /lore'
        );
        break;
    }

    state.trace.push({
      step: state.steps,
      command: `/${cmd.name}${cmd.rawArg ? ` ${cmd.rawArg.slice(0, 40)}` : ''}`,
      output: pipe.slice(0, 120),
    });
  }

  return pipe;
}

export async function executeStScript(
  commandsOrSource: ParsedStScriptCommand[] | string,
  handlers: StScriptHandlers
): Promise<StScriptExecutionResult> {
  const commands =
    typeof commandsOrSource === 'string' ? parseStScript(commandsOrSource) : commandsOrSource;
  if (!commands || commands.length === 0) {
    return {
      handled: false,
      lastOutput: '',
      stepsExecuted: 0,
      localVars: {},
      trace: [],
    };
  }

  const state: ExecState = {
    steps: 0,
    broken: false,
    returned: false,
    returnValue: '',
    lastIfMatched: false,
    trace: [],
    locals: new Map(),
  };

  const finalPipe = await runBlock(commands, handlers, state, '', 0);
  const localVars: Record<string, string> = {};
  for (const [k, v] of state.locals.entries()) {
    if (!isUnsafeObjectKey(k)) localVars[k] = v;
  }

  return {
    handled: true,
    lastOutput: state.returned ? state.returnValue : finalPipe,
    stepsExecuted: state.steps,
    abortedReason: state.abortedReason,
    localVars,
    trace: state.trace,
  };
}

export const STSCRIPT_COMMAND_LIST: Array<{ cmd: string; hint: string; group: string }> = [
  { cmd: '/send', hint: 'Send a message (supports | pipes & {{pipe}})', group: 'Chat' },
  { cmd: '/continue', hint: 'Continue the latest reply', group: 'Chat' },
  { cmd: '/impersonate', hint: 'Draft the next user reply', group: 'Chat' },
  { cmd: '/swipe', hint: 'Switch active swipe: /swipe left|right|2', group: 'Chat' },
  { cmd: '/note', hint: "Update Author's Note for this thread", group: 'Chat' },
  { cmd: '/lore', hint: 'Search active lorebook keywords', group: 'Chat' },
  { cmd: '/setvar', hint: 'Set branch var: /setvar mood tense', group: 'Variables' },
  { cmd: '/getvar', hint: 'Read branch/local var: /getvar mood', group: 'Variables' },
  { cmd: '/let', hint: 'Scoped local var: /let x 42', group: 'Variables' },
  { cmd: '/addvar', hint: 'Add number or append text to var', group: 'Variables' },
  { cmd: '/inc', hint: 'Increment numeric variable by 1', group: 'Variables' },
  { cmd: '/dec', hint: 'Decrement numeric variable by 1', group: 'Variables' },
  { cmd: '/flushvar', hint: 'Clear a variable', group: 'Variables' },
  { cmd: '/setglobal', hint: 'Set global cross-chat variable', group: 'Variables' },
  { cmd: '/getglobal', hint: 'Read global cross-chat variable', group: 'Variables' },
  { cmd: '/if', hint: 'Branch: /if {{var::hp}} > 0 {: /toast Alive :}', group: 'Logic' },
  { cmd: '/elif', hint: 'Else-if branch following /if', group: 'Logic' },
  { cmd: '/else', hint: 'Fallback branch following /if', group: 'Logic' },
  { cmd: '/times', hint: 'Repeat block: /times 3 {: /inc count :}', group: 'Logic' },
  { cmd: '/while', hint: 'Bounded loop: /while {{var::n}} < 5 {: /inc n :}', group: 'Logic' },
  { cmd: '/break', hint: 'Exit active loop early', group: 'Logic' },
  { cmd: '/return', hint: 'Return value and end script', group: 'Logic' },
  { cmd: '/calc', hint: 'Safe arithmetic: /calc (2 + 3) * 4', group: 'Tools' },
  { cmd: '/ask', hint: 'Prompt user for input into {{pipe}}', group: 'Tools' },
  { cmd: '/echo', hint: 'Pass literal text into {{pipe}}', group: 'Tools' },
  { cmd: '/len', hint: 'Length of argument or {{pipe}}', group: 'Tools' },
  { cmd: '/trim', hint: 'Trim whitespace', group: 'Tools' },
  { cmd: '/split', hint: 'Split text into JSON array', group: 'Tools' },
  { cmd: '/join', hint: 'Join JSON array with delimiter', group: 'Tools' },
  { cmd: '/replace', hint: 'Replace substring in {{pipe}}', group: 'Tools' },
  { cmd: '/regex', hint: 'Safe regex replace on {{pipe}}', group: 'Tools' },
  { cmd: '/toast', hint: 'Show notification banner', group: 'Scene' },
  { cmd: '/mood', hint: 'Set VN stage expression (happy, angry, ...)', group: 'Scene' },
  { cmd: '/bg', hint: 'Set VN stage backdrop preset or URL', group: 'Scene' },
  { cmd: '/speak', hint: 'Speak text with smart voice pipeline', group: 'Scene' },
  { cmd: '/delay', hint: 'Pause script up to 5000ms', group: 'Scene' },
  { cmd: '/help', hint: 'List STscript commands', group: 'Tools' },
];

export const STSCRIPT_TEMPLATES: Array<{ label: string; description: string; command: string }> = [
  {
    label: 'Ask & Send',
    description: 'Prompts for a quick action and sends it verbatim.',
    command: '/ask What do you do next? | /send *{{pipe}}*',
  },
  {
    label: 'Mood Shift',
    description: 'Switches the VN stage mood and narrates a beat.',
    command: '/mood surprised | /toast Stage switched to surprised',
  },
  {
    label: 'Turn Counter',
    description: 'Increments a branch counter and reports the count.',
    command: '/inc turns | /toast Scene turn #{{pipe}}',
  },
  {
    label: 'Dice Math Check',
    description: 'Computes a roll modifier check and branches.',
    command: '/let bonus 3 | /calc 12 + {{var::bonus}} | /if {{pipe}} >= 15 {: /toast Success ({{pipe}}) :} | /else {: /toast Missed ({{pipe}}) :}',
  },
];
