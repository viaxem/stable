import { BoundedCache, cloneSafeStringRecord, findLastMessageByRole, isUnsafeObjectKey } from './coreUtils';
import { isSafeRegexPattern } from './prose';

import { formatDiceRollOutcomeText, rollDiceExpression } from './diceEngine';
import { isValidAudioCue, type TackRoomAudioCueName } from './audioCues';
import { ALLOWED_MODULE_THEME_TOKENS, sanitizeThemeTokenValue } from './tackRoomVars';

export type LoreScriptHookEvent =
  | 'onPrompt'
  | 'onUserSend'
  | 'onTagCaptured'
  | 'onTurnEnd'
  | 'onCommand';

export interface LoreScriptToastEvent {
  message: string;
  tone: 'accent' | 'emerald' | 'amber' | 'danger' | 'indigo';
}

export interface LoreScriptInput {
  scriptCode: string;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  characterName: string;
  characterDescription?: string;
  characterPersonality?: string;
  characterScenario?: string;
  chatVariables?: Record<string, string>;
  hookEvent?: LoreScriptHookEvent;
  eventPayload?: Record<string, string>;
}

export interface LoreScriptResult {
  personalityAppend: string;
  scenarioAppend: string;
  variablePatch: Record<string, string>;
  deletedVars: string[];
  activatedLoreIds: string[];
  suppressedLoreIds: string[];
  toasts?: LoreScriptToastEvent[];
  audioCues?: TackRoomAudioCueName[];
  openHudTab?: string;
  themeTokenPatch?: Record<string, string>;
  logs: string[];
  error: string | null;
}

export interface LoreScriptTemplate {
  id: string;
  name: string;
  description: string;
  code: string;
}

export const LORE_SCRIPT_TEMPLATES: LoreScriptTemplate[] = [
  {
    id: 'keyword-state',
    name: 'Keyword State',
    description: 'Inject a dynamic personality note when the latest message mentions specific words.',
    code: `// Reads the latest chat message and appends a state note to personality.
var lastMsg = (context.chat.last_message || "").toLowerCase();

if (lastMsg.indexOf("hug") !== -1 || lastMsg.indexOf("comfort") !== -1) {
  context.character.personality += "\\n[Dynamic State: {{char}} softens slightly and lowers their guard.]";
  console.log("Matched warm keyword");
} else if (lastMsg.indexOf("sword") !== -1 || lastMsg.indexOf("fight") !== -1) {
  context.character.personality += "\\n[Dynamic State: {{char}} grows alert and shifts into a defensive stance.]";
  console.log("Matched combat keyword");
} else {
  console.log("No keyword matched.");
}
`,
  },
  {
    id: 'turn-counter',
    name: 'Turn Counter',
    description: 'Shift the scenario or pacing automatically based on how many turns have passed.',
    code: `// Tracks conversation length via context.chat.message_count.
var count = context.chat.message_count || 0;

if (count >= 10) {
  context.character.scenario += "\\n[Pacing: The conversation has deepened; night has settled in.]";
  console.log("Turn " + count + ": late-scene pacing active.");
} else {
  console.log("Turn " + count + ": opening scene.");
}
`,
  },
  {
    id: 'mood-switch',
    name: 'Recent History Scan',
    description: 'Scan the last few messages (last_messages) to track ongoing tone or location.',
    code: `// Scans up to the last 4 messages combined.
var recent = context.chat.last_messages || [];
var joined = recent.map(function (m) { return m.content || ""; }).join(" ").toLowerCase();

if (joined.indexOf("rain") !== -1 || joined.indexOf("storm") !== -1) {
  context.character.scenario += "\\n[Weather: Heavy rain drums steadily outside.]";
  console.log("Weather set to storm.");
}
`,
  },
];

// =============================================================================
// Safe zero-eval AST-compiled interpreter for dynamic lore scripts.
// Parses source once into a cached immutable AST so loops, closures, and
// repeat turn executions never re-parse tokens. Eliminates `new Function` /
// `eval` completely so untrusted imported scripts can NEVER access window,
// fetch, storage, prototypes, or freeze the tab.
// =============================================================================

type TokenKind = 'ident' | 'string' | 'number' | 'regex' | 'punct' | 'eof';
interface Token {
  kind: TokenKind;
  value: string;
  flags?: string;
}

const FORBIDDEN_IDENTIFIERS = new Set([
  'constructor',
  '__proto__',
  'prototype',
  'eval',
  'Function',
  'window',
  'document',
  'globalThis',
  'self',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'importScripts',
  'process',
  'require',
  'import',
]);

const MAX_SCRIPT_LENGTH = 128_000;
const MAX_EXEC_STEPS = 15_000;
const MAX_STRING_LENGTH = 256_000;
const MAX_ARRAY_LENGTH = 8_000;
const MAX_PARSE_DEPTH = 64;
const MAX_CALL_DEPTH = 64;
const MAX_HEAP_UNITS = 16_000_000;

function tokenize(code: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = code.length;
  while (i < len) {
    const ch = code[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || /\s/.test(ch)) {
      i++;
      continue;
    }
    // Single-line comment
    if (ch === '/' && code[i + 1] === '/') {
      i += 2;
      while (i < len && code[i] !== '\n') i++;
      continue;
    }
    // Block comment
    if (ch === '/' && code[i + 1] === '*') {
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++;
      if (i >= len) {
        throw new Error('Unterminated block comment in script.');
      }
      i += 2;
      continue;
    }
    // Regex literal when `/` appears in expression-prefix position
    if (ch === '/' && code[i + 1] !== '/' && code[i + 1] !== '*') {
      const prevTok = tokens[tokens.length - 1];
      const canStartRegex =
        !prevTok ||
        (prevTok.kind === 'punct' &&
          prevTok.value !== ')' &&
          prevTok.value !== ']' &&
          prevTok.value !== '++' &&
          prevTok.value !== '--') ||
        (prevTok.kind === 'ident' &&
          (prevTok.value === 'return' ||
            prevTok.value === 'typeof' ||
            prevTok.value === 'else' ||
            prevTok.value === 'case' ||
            prevTok.value === 'throw' ||
            prevTok.value === 'in' ||
            prevTok.value === 'of'));
      if (canStartRegex) {
        i++;
        let pattern = '';
        let inClass = false;
        let closed = false;
        while (i < len) {
          const c = code[i];
          if (c === '\n' || c === '\r') {
            break;
          }
          if (c === '\\' && i + 1 < len) {
            pattern += c + code[i + 1];
            i += 2;
            continue;
          }
          if (c === '[' && !inClass) {
            inClass = true;
            pattern += c;
            i++;
            continue;
          }
          if (c === ']' && inClass) {
            inClass = false;
            pattern += c;
            i++;
            continue;
          }
          if (c === '/' && !inClass) {
            closed = true;
            i++;
            break;
          }
          pattern += c;
          i++;
        }
        if (!closed || !pattern) {
          throw new Error('Unterminated or empty regular expression literal.');
        }
        let flags = '';
        while (i < len && /[a-zA-Z]/.test(code[i])) {
          flags += code[i++];
        }
        tokens.push({ kind: 'regex', value: pattern, flags });
        continue;
      }
    }
    // String literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let out = '';
      while (i < len && code[i] !== quote) {
        if (code[i] === '\\' && i + 1 < len) {
          const esc = code[i + 1];
          if (esc === 'n') out += '\n';
          else if (esc === 'r') out += '\r';
          else if (esc === 't') out += '\t';
          else out += esc;
          i += 2;
        } else {
          out += code[i++];
        }
      }
      if (i >= len) throw new Error('Unterminated string literal.');
      i++;
      tokens.push({ kind: 'string', value: out });
      continue;
    }
    // Number literal (stop at second decimal point so 3.14.15 does not become NaN)
    if (ch >= '0' && ch <= '9') {
      let num = '';
      let seenDot = false;
      while (i < len) {
        const c = code[i];
        if (c >= '0' && c <= '9') {
          num += c;
          i++;
        } else if (c === '.' && !seenDot && i + 1 < len && code[i + 1] >= '0' && code[i + 1] <= '9') {
          seenDot = true;
          num += c;
          i++;
        } else {
          break;
        }
      }
      tokens.push({ kind: 'number', value: num });
      continue;
    }
    // Identifier
    if (
      (ch >= 'a' && ch <= 'z') ||
      (ch >= 'A' && ch <= 'Z') ||
      ch === '_' ||
      ch === '$'
    ) {
      const start = i;
      i++;
      while (i < len) {
        const c = code[i];
        if (
          (c >= 'a' && c <= 'z') ||
          (c >= 'A' && c <= 'Z') ||
          (c >= '0' && c <= '9') ||
          c === '_' ||
          c === '$'
        ) {
          i++;
        } else {
          break;
        }
      }
      tokens.push({ kind: 'ident', value: code.slice(start, i) });
      continue;
    }
    // Multi-char operators
    const three = code.slice(i, i + 3);
    if (three === '===' || three === '!==') {
      tokens.push({ kind: 'punct', value: three });
      i += 3;
      continue;
    }
    const two = code.slice(i, i + 2);
    if (
      two === '==' ||
      two === '!=' ||
      two === '<=' ||
      two === '>=' ||
      two === '&&' ||
      two === '||' ||
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '/=' ||
      two === '++' ||
      two === '--'
    ) {
      tokens.push({ kind: 'punct', value: two });
      i += 2;
      continue;
    }
    tokens.push({ kind: 'punct', value: ch });
    i++;
  }
  tokens.push({ kind: 'eof', value: '' });
  return tokens;
}

function isSafeKey(key: string): boolean {
  return !FORBIDDEN_IDENTIFIERS.has(key);
}

// -----------------------------------------------------------------------------
// Compact immutable AST node types
// -----------------------------------------------------------------------------

type Expr =
  | { k: 'lit'; v: string | number | boolean | null | undefined }
  | { k: 'regex'; pattern: string; flags: string }
  | { k: 'id'; name: string }
  | { k: 'typeofId'; name: string }
  | { k: 'typeofExpr'; expr: Expr }
  | { k: 'arr'; items: Expr[] }
  | { k: 'obj'; entries: Array<{ key: string; val: Expr }> }
  | { k: 'fn'; params: string[]; body: Stmt[] }
  | { k: 'member'; obj: Expr; prop: string }
  | { k: 'index'; obj: Expr; key: Expr }
  | { k: 'call'; callee: Expr; args: Expr[] }
  | { k: 'unary'; op: '!' | '-' | '+'; arg: Expr }
  | { k: 'bin'; op: string; left: Expr; right: Expr }
  | { k: 'logic'; op: '&&' | '||'; left: Expr; right: Expr }
  | { k: 'ternary'; cond: Expr; cons: Expr; alt: Expr };

interface AssignTargetAst {
  root: string;
  steps: Array<{ computed: false; prop: string } | { computed: true; expr: Expr }>;
}

type Stmt =
  | { k: 'empty' }
  | { k: 'block'; body: Stmt[] }
  | { k: 'var'; kind: 'var' | 'let' | 'const'; name: string; init: Expr | null }
  | { k: 'assign'; target: AssignTargetAst; op: string; rhs: Expr }
  | { k: 'update'; target: AssignTargetAst; op: '++' | '--' }
  | { k: 'expr'; expr: Expr }
  | { k: 'return'; expr: Expr | null }
  | { k: 'break' }
  | { k: 'continue' }
  | { k: 'if'; cond: Expr; cons: Stmt; alt: Stmt | null }
  | { k: 'while'; cond: Expr; body: Stmt }
  | { k: 'for'; init: Stmt | null; cond: Expr | null; update: Stmt | null; body: Stmt };

interface CompiledScript {
  body: Stmt[];
  usesMessages: boolean;
  usesLastMessages: boolean;
}

const SCRIPT_TOKEN_CACHE = new BoundedCache<string, Token[]>(64);
const SCRIPT_AST_CACHE = new BoundedCache<string, CompiledScript>(64);

function getCachedTokens(code: string): Token[] {
  const cached = SCRIPT_TOKEN_CACHE.get(code);
  if (cached) return cached;
  const tokens = tokenize(code);
  SCRIPT_TOKEN_CACHE.set(code, tokens);
  return tokens;
}


function getCompiledScript(code: string): CompiledScript {
  const cached = SCRIPT_AST_CACHE.get(code);
  if (cached) return cached;
  const tokens = getCachedTokens(code);
  const compiled = parseProgramWithFor(tokens);
  SCRIPT_AST_CACHE.set(code, compiled);
  return compiled;
}

/**
 * Clean single-pass recursive-descent AST compiler (supports `var`/`let`/`const`,
 * `if`/`else`, `while`, `for`, `break`, `continue`, `return`, `function`, closures,
 * ternary `?:`, `++`/`--`, object/array literals, and safe member/index access).
 */
function parseProgramWithFor(tokens: Token[]): CompiledScript {
  let pos = 0;
  let parseDepth = 0;
  let usesMessages = false;
  let usesLastMessages = false;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'ident') {
      if (t.value === 'messages') usesMessages = true;
      else if (t.value === 'last_messages') usesLastMessages = true;
    }
  }

  const enter = () => {
    if (++parseDepth > MAX_PARSE_DEPTH) {
      throw new Error('Script exceeded maximum nesting depth.');
    }
  };
  const leave = () => {
    if (parseDepth > 0) parseDepth--;
  };

  const eofTok: Token = { kind: 'eof', value: '' };
  const peek = (offset = 0): Token => tokens[pos + offset] ?? eofTok;
  const next = (): Token => tokens[pos++] ?? eofTok;
  const matchPunct = (p: string): boolean => {
    const t = peek();
    if (t.kind === 'punct' && t.value === p) {
      pos++;
      return true;
    }
    return false;
  };
  const expectPunct = (p: string) => {
    const t = next();
    if (t.kind !== 'punct' || t.value !== p) {
      throw new Error(`Expected "${p}" but got "${t.value || t.kind}".`);
    }
  };

  const parseBlockStmt = (): Stmt => {
    enter();
    try {
      expectPunct('{');
      const body: Stmt[] = [];
      while (!(peek().kind === 'punct' && peek().value === '}') && peek().kind !== 'eof') {
        body.push(parseStmt(true));
      }
      expectPunct('}');
      return { k: 'block', body };
    } finally {
      leave();
    }
  };

  const parsePrimary = (): Expr => {
    const t = peek();
    if (t.kind === 'string') {
      next();
      return { k: 'lit', v: t.value };
    }
    if (t.kind === 'number') {
      next();
      return { k: 'lit', v: Number(t.value) };
    }
    if (t.kind === 'regex') {
      next();
      const cleanFlags = Array.from(new Set((t.flags ?? '').replace(/[^gimsuy]/g, '').split(''))).join('');
      if (!isSafeRegexPattern(t.value)) {
        throw new Error('Unsafe regular expression pattern rejected by script sandbox.');
      }
      try {
        void new RegExp(t.value, cleanFlags);
      } catch {
        throw new Error('Invalid regular expression pattern in script.');
      }
      return { k: 'regex', pattern: t.value, flags: cleanFlags };
    }
    if (t.kind === 'punct' && t.value === '(') {
      enter();
      try {
        next();
        const v = parseExpr();
        expectPunct(')');
        return v;
      } finally {
        leave();
      }
    }
    if (t.kind === 'punct' && t.value === '[') {
      enter();
      try {
        next();
        const items: Expr[] = [];
        while (!(peek().kind === 'punct' && peek().value === ']')) {
          if (items.length >= MAX_ARRAY_LENGTH) {
            throw new Error('Script array literal exceeded safety limit.');
          }
          items.push(parseExpr());
          if (!matchPunct(',')) break;
        }
        expectPunct(']');
        return { k: 'arr', items };
      } finally {
        leave();
      }
    }
    if (t.kind === 'punct' && t.value === '{') {
      enter();
      try {
        next();
        const entries: Array<{ key: string; val: Expr }> = [];
        while (!(peek().kind === 'punct' && peek().value === '}')) {
          if (entries.length >= MAX_ARRAY_LENGTH) {
            throw new Error('Script object literal exceeded safety limit.');
          }
          const keyTok = next();
          if (keyTok.kind !== 'ident' && keyTok.kind !== 'string' && keyTok.kind !== 'number') {
            throw new Error('Expected property name in object literal.');
          }
          expectPunct(':');
          const val = parseExpr();
          entries.push({ key: keyTok.value, val });
          if (!matchPunct(',')) break;
        }
        expectPunct('}');
        return { k: 'obj', entries };
      } finally {
        leave();
      }
    }
    if (t.kind === 'ident') {
      next();
      if (t.value === 'true') return { k: 'lit', v: true };
      if (t.value === 'false') return { k: 'lit', v: false };
      if (t.value === 'null') return { k: 'lit', v: null };
      if (t.value === 'undefined') return { k: 'lit', v: undefined };
      if (t.value === 'typeof') {
        const nameTok = peek();
        const afterTok = peek(1);
        const isBareIdent =
          nameTok.kind === 'ident' &&
          !(afterTok.kind === 'punct' && (afterTok.value === '.' || afterTok.value === '[' || afterTok.value === '('));
        if (isBareIdent) {
          next();
          return { k: 'typeofId', name: nameTok.value };
        }
        return { k: 'typeofExpr', expr: parseUnary() };
      }
      if (t.value === 'function') {
        enter();
        try {
          expectPunct('(');
          const params: string[] = [];
          while (!(peek().kind === 'punct' && peek().value === ')')) {
            const p = next();
            if (p.kind !== 'ident' || !isSafeKey(p.value)) {
              throw new Error('Invalid parameter name in script function.');
            }
            params.push(p.value);
            if (!matchPunct(',')) break;
          }
          expectPunct(')');
          expectPunct('{');
          const body: Stmt[] = [];
          while (!(peek().kind === 'punct' && peek().value === '}') && peek().kind !== 'eof') {
            body.push(parseStmt(true));
          }
          expectPunct('}');
          return { k: 'fn', params, body };
        } finally {
          leave();
        }
      }
      return { k: 'id', name: t.value };
    }
    throw new Error(`Unexpected token "${t.value || t.kind}".`);
  };

  const parsePostfix = (): Expr => {
    let expr = parsePrimary();
    while (true) {
      if (matchPunct('.')) {
        const propTok = next();
        if (propTok.kind !== 'ident') {
          throw new Error('Expected property name after ".".');
        }
        expr = { k: 'member', obj: expr, prop: propTok.value };
      } else if (matchPunct('[')) {
        const key = parseExpr();
        expectPunct(']');
        expr = { k: 'index', obj: expr, key };
      } else if (matchPunct('(')) {
        const args: Expr[] = [];
        while (!(peek().kind === 'punct' && peek().value === ')')) {
          args.push(parseExpr());
          if (!matchPunct(',')) break;
        }
        expectPunct(')');
        expr = { k: 'call', callee: expr, args };
      } else {
        break;
      }
    }
    return expr;
  };

  const parseUnary = (): Expr => {
    const t = peek();
    if (t.kind === 'punct' && (t.value === '!' || t.value === '-' || t.value === '+')) {
      next();
      return { k: 'unary', op: t.value, arg: parseUnary() };
    }
    return parsePostfix();
  };

  const parseMul = (): Expr => {
    let left = parseUnary();
    while (
      peek().kind === 'punct' &&
      (peek().value === '*' || peek().value === '/' || peek().value === '%')
    ) {
      const op = next().value;
      left = { k: 'bin', op, left, right: parseUnary() };
    }
    return left;
  };

  const parseAdd = (): Expr => {
    let left = parseMul();
    while (peek().kind === 'punct' && (peek().value === '+' || peek().value === '-')) {
      const op = next().value;
      left = { k: 'bin', op, left, right: parseMul() };
    }
    return left;
  };

  const parseCmp = (): Expr => {
    let left = parseAdd();
    while (peek().kind === 'punct') {
      const v = peek().value;
      if (
        v === '===' ||
        v === '!==' ||
        v === '==' ||
        v === '!=' ||
        v === '<=' ||
        v === '>=' ||
        v === '<' ||
        v === '>'
      ) {
        next();
        left = { k: 'bin', op: v, left, right: parseAdd() };
      } else {
        break;
      }
    }
    return left;
  };

  const parseAnd = (): Expr => {
    let left = parseCmp();
    while (matchPunct('&&')) {
      left = { k: 'logic', op: '&&', left, right: parseCmp() };
    }
    return left;
  };

  const parseOr = (): Expr => {
    let left = parseAnd();
    while (matchPunct('||')) {
      left = { k: 'logic', op: '||', left, right: parseAnd() };
    }
    return left;
  };

  const parseExpr = (): Expr => {
    const cond = parseOr();
    if (matchPunct('?')) {
      const cons = parseExpr();
      expectPunct(':');
      const alt = parseExpr();
      return { k: 'ternary', cond, cons, alt };
    }
    return cond;
  };

  const tryParseAssignOrUpdate = (): Stmt | null => {
    const t = peek();
    if (t.kind !== 'ident') return null;
    let look = 1;
    while (true) {
      const pt = peek(look);
      if (pt.kind === 'punct' && pt.value === '.' && peek(look + 1).kind === 'ident') {
        look += 2;
      } else if (pt.kind === 'punct' && pt.value === '[') {
        let depth = 1;
        look++;
        while (depth > 0 && peek(look).kind !== 'eof') {
          const tok = peek(look);
          if (tok.kind === 'punct' && tok.value === '[') depth++;
          else if (tok.kind === 'punct' && tok.value === ']') depth--;
          look++;
        }
        if (depth !== 0) return null;
      } else {
        break;
      }
    }
    const opTok = peek(look);
    const isAssign =
      opTok.kind === 'punct' &&
      (opTok.value === '=' ||
        opTok.value === '+=' ||
        opTok.value === '-=' ||
        opTok.value === '*=' ||
        opTok.value === '/=');
    const isUpdate = opTok.kind === 'punct' && (opTok.value === '++' || opTok.value === '--');
    if (!isAssign && !isUpdate) return null;

    const root = next().value;
    const steps: AssignTargetAst['steps'] = [];
    while (true) {
      if (matchPunct('.')) {
        const propTok = next();
        if (propTok.kind !== 'ident') {
          throw new Error('Expected property name after ".".');
        }
        steps.push({ computed: false, prop: propTok.value });
      } else if (matchPunct('[')) {
        const keyExpr = parseExpr();
        expectPunct(']');
        steps.push({ computed: true, expr: keyExpr });
      } else {
        break;
      }
    }
    const op = next().value;
    if (isUpdate) {
      return { k: 'update', target: { root, steps }, op: op as '++' | '--' };
    }
    const rhs = parseExpr();
    return { k: 'assign', target: { root, steps }, op, rhs };
  };

  const parseStmt = (consumeSemi: boolean): Stmt => {
    const t = peek();
    if (t.kind === 'eof') return { k: 'empty' };
    if (matchPunct(';')) return { k: 'empty' };
    if (t.kind === 'punct' && t.value === '{') {
      return parseBlockStmt();
    }
    if (t.kind === 'ident' && t.value === 'break') {
      next();
      if (consumeSemi) matchPunct(';');
      return { k: 'break' };
    }
    if (t.kind === 'ident' && t.value === 'continue') {
      next();
      if (consumeSemi) matchPunct(';');
      return { k: 'continue' };
    }
    if (t.kind === 'ident' && t.value === 'return') {
      next();
      let expr: Expr | null = null;
      if (
        !(peek().kind === 'punct' && (peek().value === ';' || peek().value === '}')) &&
        peek().kind !== 'eof'
      ) {
        expr = parseExpr();
      }
      if (consumeSemi) matchPunct(';');
      return { k: 'return', expr };
    }
    if (t.kind === 'ident' && (t.value === 'var' || t.value === 'let' || t.value === 'const')) {
      const declKind = next().value as 'var' | 'let' | 'const';
      const nameTok = next();
      if (nameTok.kind !== 'ident' || !isSafeKey(nameTok.value)) {
        throw new Error(`Invalid or blocked variable name "${nameTok.value}".`);
      }
      const init = matchPunct('=') ? parseExpr() : null;
      if (consumeSemi) matchPunct(';');
      return { k: 'var', kind: declKind, name: nameTok.value, init };
    }
    if (t.kind === 'ident' && t.value === 'if') {
      enter();
      try {
        next();
        expectPunct('(');
        const cond = parseExpr();
        expectPunct(')');
        const cons = parseStmt(true);
        let alt: Stmt | null = null;
        if (peek().kind === 'ident' && peek().value === 'else') {
          next();
          alt = parseStmt(true);
        }
        return { k: 'if', cond, cons, alt };
      } finally {
        leave();
      }
    }
    if (t.kind === 'ident' && t.value === 'while') {
      enter();
      try {
        next();
        expectPunct('(');
        const cond = parseExpr();
        expectPunct(')');
        const body = parseStmt(true);
        return { k: 'while', cond, body };
      } finally {
        leave();
      }
    }
    if (t.kind === 'ident' && t.value === 'for') {
      enter();
      try {
        next();
        expectPunct('(');
        let init: Stmt | null = null;
        if (!(peek().kind === 'punct' && peek().value === ';')) {
          init = parseStmt(false);
        }
        expectPunct(';');
        let cond: Expr | null = null;
        if (!(peek().kind === 'punct' && peek().value === ';')) {
          cond = parseExpr();
        }
        expectPunct(';');
        let update: Stmt | null = null;
        if (!(peek().kind === 'punct' && peek().value === ')')) {
          update = parseStmt(false);
        }
        expectPunct(')');
        const body = parseStmt(true);
        return { k: 'for', init, cond, update, body };
      } finally {
        leave();
      }
    }
    const assignStmt = tryParseAssignOrUpdate();
    if (assignStmt) {
      if (consumeSemi) matchPunct(';');
      return assignStmt;
    }
    const expr = parseExpr();
    if (consumeSemi) matchPunct(';');
    return { k: 'expr', expr };
  };

  const body: Stmt[] = [];
  while (peek().kind !== 'eof') {
    body.push(parseStmt(true));
  }
  return { body, usesMessages, usesLastMessages };
}

/**
 * Inspects a lore script (using the cached token/AST tables) to report whether
 * it references full chat `messages` or recent `last_messages`. Callers can skip
 * hydrating/resolving history when false.
 */
export function analyzeLoreScriptUsage(scriptCode: string): {
  usesMessages: boolean;
  usesLastMessages: boolean;
} {
  const code = scriptCode.trim();
  if (!code || code.length > MAX_SCRIPT_LENGTH) {
    return { usesMessages: false, usesLastMessages: false };
  }
  try {
    const compiled = getCompiledScript(code);
    return {
      usesMessages: compiled.usesMessages,
      usesLastMessages: compiled.usesLastMessages,
    };
  } catch {
    // Fallback to conservative false on syntax errors (script will report its own error)
    return { usesMessages: false, usesLastMessages: false };
  }
}

// -----------------------------------------------------------------------------
// Runtime Evaluator
// -----------------------------------------------------------------------------

type Scope = {
  vars: Record<string, unknown>;
  consts: Set<string>;
  parent: Scope | null;
  isBlock: boolean;
};

function createScope(vars: Record<string, unknown>, parent: Scope | null, isBlock = false): Scope {
  return { vars, consts: new Set<string>(), parent, isBlock };
}

function lookupScopeVar(scope: Scope, name: string): { found: boolean; value: unknown } {
  let cur: Scope | null = scope;
  while (cur) {
    if (Object.prototype.hasOwnProperty.call(cur.vars, name)) {
      return { found: true, value: cur.vars[name] };
    }
    cur = cur.parent;
  }
  return { found: false, value: undefined };
}

function findScopeOwner(scope: Scope, name: string): Scope | null {
  let cur: Scope | null = scope;
  while (cur) {
    if (Object.prototype.hasOwnProperty.call(cur.vars, name)) {
      return cur;
    }
    cur = cur.parent;
  }
  return null;
}

function safeConcat(left: unknown, right: unknown): string {
  const a = String(left ?? '');
  const b = String(right ?? '');
  if (a.length + b.length > MAX_STRING_LENGTH) {
    throw new Error('Script string exceeded memory safety limit.');
  }
  return a + b;
}

const SAFE_MATH = Object.freeze({
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  trunc: Math.trunc,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  random: Math.random,
  pow: Math.pow,
  sqrt: Math.sqrt,
});

const SAFE_OBJECT = Object.freeze({
  keys: (obj: unknown): string[] => {
    if (!obj || typeof obj !== 'object') return [];
    return Object.keys(obj).filter(isSafeKey);
  },
  values: (obj: unknown): unknown[] => {
    if (!obj || typeof obj !== 'object') return [];
    return Object.keys(obj)
      .filter(isSafeKey)
      .map((k) => (obj as Record<string, unknown>)[k]);
  },
  entries: (obj: unknown): Array<[string, unknown]> => {
    if (!obj || typeof obj !== 'object') return [];
    return Object.keys(obj)
      .filter(isSafeKey)
      .map((k) => [k, (obj as Record<string, unknown>)[k]]);
  },
});

const SAFE_ARRAY = Object.freeze({
  isArray: Array.isArray,
});

function createSafeRegExp(pattern: unknown, flags?: unknown): RegExp {
  const patStr = String(pattern ?? '');
  const cleanFlags = Array.from(
    new Set(String(flags ?? '').replace(/[^gimsuy]/g, '').split(''))
  ).join('');
  if (!isSafeRegexPattern(patStr)) {
    throw new Error('Unsafe regular expression pattern rejected by script sandbox.');
  }
  return new RegExp(patStr, cleanFlags);
}

function executeCompiled(compiled: CompiledScript, env: Record<string, unknown>): void {
  let steps = 0;
  let callDepth = 0;
  let heapUnits = 0;
  let flow: 'none' | 'return' | 'break' | 'continue' = 'none';
  let returnValue: unknown = undefined;

  const tick = () => {
    if (++steps > MAX_EXEC_STEPS) {
      throw new Error('Script exceeded execution step limit.');
    }
  };
  const chargeHeap = (units: number) => {
    if (units <= 0) return;
    heapUnits += units;
    if (heapUnits > MAX_HEAP_UNITS) {
      throw new Error('Script exceeded memory budget limit.');
    }
  };

  const safeJoin = (arr: unknown[], sep: unknown): string => {
    const sepStr = sep === undefined ? ',' : String(sep);
    let totalLen = 0;
    const parts: string[] = new Array(arr.length);
    for (let i = 0; i < arr.length; i++) {
      const part = String(arr[i] ?? '');
      totalLen += part.length + (i > 0 ? sepStr.length : 0);
      if (totalLen > MAX_STRING_LENGTH) {
        throw new Error('Script string exceeded memory safety limit.');
      }
      parts[i] = part;
    }
    chargeHeap(totalLen);
    return parts.join(sepStr);
  };

  const resolveMember = (obj: unknown, prop: string): unknown => {
    if (!isSafeKey(prop)) {
      throw new Error(`Access to "${prop}" is blocked in sandboxed scripts.`);
    }
    if (obj === null || obj === undefined) return undefined;
    if (typeof obj === 'string') {
      if (prop === 'length') return obj.length;
      if (prop === 'toLowerCase') return () => obj.toLowerCase();
      if (prop === 'toUpperCase') return () => obj.toUpperCase();
      if (prop === 'trim') return () => obj.trim();
      if (prop === 'indexOf') return (q: unknown) => obj.indexOf(String(q ?? ''));
      if (prop === 'includes') return (q: unknown) => obj.includes(String(q ?? ''));
      if (prop === 'startsWith') return (q: unknown) => obj.startsWith(String(q ?? ''));
      if (prop === 'endsWith') return (q: unknown) => obj.endsWith(String(q ?? ''));
      if (prop === 'match') {
        return (patternOrRe: unknown) => {
          const re =
            patternOrRe instanceof RegExp
              ? new RegExp(patternOrRe.source, patternOrRe.flags)
              : createSafeRegExp(patternOrRe, '');
          const matched = obj.match(re);
          if (!matched) return null;
          if (matched.length > MAX_ARRAY_LENGTH) {
            throw new Error('Script regex match exceeded array safety limit.');
          }
          chargeHeap(Math.max(1, obj.length));
          return Array.from(matched);
        };
      }
      if (prop === 'replace') {
        return (search: unknown, repl: unknown) => {
          const r = String(repl ?? '');
          if (search instanceof RegExp) {
            const re = new RegExp(search.source, search.flags);
            const replaced = obj.replace(re, () => r);
            if (replaced.length > MAX_STRING_LENGTH) {
              throw new Error('Script string exceeded memory safety limit.');
            }
            chargeHeap(replaced.length);
            return replaced;
          }
          const s = String(search ?? '');
          const idx = obj.indexOf(s);
          if (idx === -1) return obj;
          const nextLen = obj.length - s.length + r.length;
          if (nextLen > MAX_STRING_LENGTH) {
            throw new Error('Script string exceeded memory safety limit.');
          }
          chargeHeap(nextLen);
          return obj.slice(0, idx) + r + obj.slice(idx + s.length);
        };
      }
      if (prop === 'split') {
        return (sep: unknown) => {
          const parts =
            sep instanceof RegExp
              ? obj.split(new RegExp(sep.source, sep.flags), MAX_ARRAY_LENGTH + 1)
              : obj.split(String(sep ?? ''));
          if (parts.length > MAX_ARRAY_LENGTH) {
            throw new Error('Script array exceeded memory safety limit.');
          }
          chargeHeap(obj.length + parts.length);
          return parts;
        };
      }
      if (prop === 'slice') {
        return (a: unknown, b?: unknown) => {
          const out = obj.slice(Number(a ?? 0), b === undefined ? undefined : Number(b));
          chargeHeap(out.length);
          return out;
        };
      }
      return undefined;
    }
    if (obj instanceof RegExp) {
      if (prop === 'source') return obj.source;
      if (prop === 'flags') return obj.flags;
      if (prop === 'global') return obj.global;
      if (prop === 'ignoreCase') return obj.ignoreCase;
      if (prop === 'multiline') return obj.multiline;
      if (prop === 'test') {
        return (inputStr: unknown) => {
          const s = String(inputStr ?? '');
          chargeHeap(Math.min(4096, Math.max(1, s.length)));
          obj.lastIndex = 0;
          return obj.test(s);
        };
      }
      if (prop === 'exec') {
        return (inputStr: unknown) => {
          const s = String(inputStr ?? '');
          chargeHeap(Math.min(4096, Math.max(1, s.length)));
          obj.lastIndex = 0;
          const m = obj.exec(s);
          return m ? Array.from(m) : null;
        };
      }
      return undefined;
    }
    if (Array.isArray(obj)) {
      if (prop === 'length') return obj.length;
      if (prop === 'join') return (sep: unknown) => safeJoin(obj, sep);
      if (prop === 'indexOf') return (q: unknown) => obj.indexOf(q);
      if (prop === 'includes') return (q: unknown) => obj.includes(q);
      if (prop === 'push') {
        return (...items: unknown[]) => {
          if (obj.length + items.length > MAX_ARRAY_LENGTH) {
            throw new Error('Script array exceeded memory safety limit.');
          }
          for (const item of items) {
            chargeHeap(typeof item === 'string' ? item.length : 1);
          }
          return obj.push(...items);
        };
      }
      if (prop === 'slice') {
        return (a: unknown, b?: unknown) => {
          const out = obj.slice(Number(a ?? 0), b === undefined ? undefined : Number(b));
          chargeHeap(Math.max(1, out.length));
          return out;
        };
      }
      if (prop === 'map') {
        return (fn: unknown) => {
          if (typeof fn !== 'function') return [];
          const out = new Array(obj.length);
          for (let i = 0; i < obj.length; i++) {
            tick();
            const val = (fn as (a: unknown, b: number) => unknown)(obj[i], i);
            chargeHeap(typeof val === 'string' ? Math.max(1, val.length) : 1);
            out[i] = val;
          }
          return out;
        };
      }
      if (prop === 'filter') {
        return (fn: unknown) => {
          if (typeof fn !== 'function') return [];
          const out: unknown[] = [];
          for (let i = 0; i < obj.length; i++) {
            tick();
            if ((fn as (a: unknown, b: number) => unknown)(obj[i], i)) {
              out.push(obj[i]);
            }
          }
          chargeHeap(Math.max(1, out.length));
          return out;
        };
      }
      if (prop === 'find') {
        return (fn: unknown) => {
          if (typeof fn !== 'function') return undefined;
          for (let i = 0; i < obj.length; i++) {
            tick();
            if ((fn as (a: unknown, b: number) => unknown)(obj[i], i)) {
              return obj[i];
            }
          }
          return undefined;
        };
      }
      if (prop === 'some') {
        return (fn: unknown) => {
          if (typeof fn !== 'function') return false;
          for (let i = 0; i < obj.length; i++) {
            tick();
            if ((fn as (a: unknown, b: number) => unknown)(obj[i], i)) return true;
          }
          return false;
        };
      }
      if (prop === 'every') {
        return (fn: unknown) => {
          if (typeof fn !== 'function') return true;
          for (let i = 0; i < obj.length; i++) {
            tick();
            if (!(fn as (a: unknown, b: number) => unknown)(obj[i], i)) return false;
          }
          return true;
        };
      }
      if (prop === 'forEach') {
        return (fn: unknown) => {
          if (typeof fn !== 'function') return undefined;
          for (let i = 0; i < obj.length; i++) {
            tick();
            (fn as (a: unknown, b: number) => unknown)(obj[i], i);
          }
          return undefined;
        };
      }
      if (prop === 'reduce') {
        return (fn: unknown, ...rest: unknown[]) => {
          const hasInit = rest.length >= 1;
          const initial = hasInit ? rest[0] : undefined;
          if (typeof fn !== 'function') return initial;
          if (!hasInit && obj.length === 0) {
            throw new Error('Reduce of empty array with no initial value.');
          }
          let acc = hasInit ? initial : obj[0];
          const start = hasInit ? 0 : 1;
          for (let i = start; i < obj.length; i++) {
            tick();
            acc = (fn as (a: unknown, b: unknown, c: number) => unknown)(acc, obj[i], i);
          }
          return acc;
        };
      }
      if (/^\d+$/.test(prop)) return obj[Number(prop)];
      return undefined;
    }
    if (typeof obj === 'object') {
      const rec = obj as Record<string, unknown>;
      return Object.prototype.hasOwnProperty.call(rec, prop) ? rec[prop] : undefined;
    }
    return undefined;
  };

  const evalExpr = (expr: Expr, scope: Scope): unknown => {
    tick();
    switch (expr.k) {
      case 'lit':
        return expr.v;
      case 'regex':
        return new RegExp(expr.pattern, expr.flags);
      case 'id':
        if (!isSafeKey(expr.name)) {
          throw new Error(`Access to "${expr.name}" is blocked in sandboxed scripts.`);
        }
        return lookupScopeVar(scope, expr.name).value;
      case 'typeofId':
        if (FORBIDDEN_IDENTIFIERS.has(expr.name)) return 'undefined';
        return typeof lookupScopeVar(scope, expr.name).value;
      case 'typeofExpr':
        return typeof evalExpr(expr.expr, scope);
      case 'arr': {
        chargeHeap(Math.max(1, expr.items.length));
        const out = new Array(expr.items.length);
        for (let i = 0; i < expr.items.length; i++) {
          out[i] = evalExpr(expr.items[i], scope);
        }
        return out;
      }
      case 'obj': {
        chargeHeap(Math.max(1, expr.entries.length));
        const out: Record<string, unknown> = Object.create(null);
        for (let i = 0; i < expr.entries.length; i++) {
          const entry = expr.entries[i];
          const v = evalExpr(entry.val, scope);
          if (isSafeKey(entry.key)) {
            out[entry.key] = v;
          }
        }
        return out;
      }
      case 'fn': {
        const captured = scope;
        return (...args: unknown[]) => {
          if (++callDepth > MAX_CALL_DEPTH) {
            callDepth--;
            throw new Error('Script exceeded maximum function call depth.');
          }
          const localVars: Record<string, unknown> = Object.create(null);
          for (let i = 0; i < expr.params.length; i++) {
            const param = expr.params[i];
            if (isSafeKey(param)) {
              localVars[param] = args[i];
            }
          }
          const fnScope = createScope(localVars, captured, false);
          const prevFlow = flow;
          const prevRet = returnValue;
          flow = 'none';
          returnValue = undefined;
          try {
            for (let i = 0; i < expr.body.length; i++) {
              execStmt(expr.body[i], fnScope);
              if ((flow as string) !== 'none') break;
            }
            return (flow as string) === 'return' ? returnValue : undefined;
          } finally {
            callDepth--;
            flow = prevFlow;
            returnValue = prevRet;
          }
        };
      }
      case 'member':
        return resolveMember(evalExpr(expr.obj, scope), expr.prop);
      case 'index': {
        const target = evalExpr(expr.obj, scope);
        const key = String(evalExpr(expr.key, scope) ?? '');
        return resolveMember(target, key);
      }
      case 'call': {
        const callee = evalExpr(expr.callee, scope);
        const args = new Array(expr.args.length);
        for (let i = 0; i < expr.args.length; i++) {
          args[i] = evalExpr(expr.args[i], scope);
        }
        if (typeof callee !== 'function') {
          throw new Error('Attempted to call a non-function value in sandboxed script.');
        }
        return (callee as (...a: unknown[]) => unknown)(...args);
      }
      case 'unary': {
        const v = evalExpr(expr.arg, scope);
        if (expr.op === '!') return !v;
        if (expr.op === '-') return -Number(v);
        return Number(v);
      }
      case 'bin': {
        const l = evalExpr(expr.left, scope);
        const r = evalExpr(expr.right, scope);
        switch (expr.op) {
          case '+':
            if (typeof l === 'string' || typeof r === 'string') {
              const joined = safeConcat(l, r);
              chargeHeap(joined.length);
              return joined;
            }
            return Number(l ?? 0) + Number(r ?? 0);
          case '-':
            return Number(l ?? 0) - Number(r ?? 0);
          case '*':
            return Number(l ?? 0) * Number(r ?? 0);
          case '/':
            return Number(l ?? 0) / Number(r ?? 0);
          case '%':
            return Number(l ?? 0) % Number(r ?? 0);
          case '===':
            return l === r;
          case '!==':
            return l !== r;
          case '==':
            return l == r;
          case '!=':
            return l != r;
          case '<=':
            return typeof l === 'string' && typeof r === 'string' ? l <= r : Number(l) <= Number(r);
          case '>=':
            return typeof l === 'string' && typeof r === 'string' ? l >= r : Number(l) >= Number(r);
          case '<':
            return typeof l === 'string' && typeof r === 'string' ? l < r : Number(l) < Number(r);
          case '>':
            return typeof l === 'string' && typeof r === 'string' ? l > r : Number(l) > Number(r);
          default:
            return undefined;
        }
      }
      case 'logic': {
        const l = evalExpr(expr.left, scope);
        if (expr.op === '&&') return Boolean(l) ? evalExpr(expr.right, scope) : l;
        return Boolean(l) ? l : evalExpr(expr.right, scope);
      }
      case 'ternary':
        return Boolean(evalExpr(expr.cond, scope))
          ? evalExpr(expr.cons, scope)
          : evalExpr(expr.alt, scope);
    }
  };

  const applyAssignOp = (cur: unknown, op: string, rhs: unknown): unknown => {
    if (op === '=') return rhs;
    if (op === '+=') {
      if (typeof cur === 'string' || typeof rhs === 'string') {
        const joined = safeConcat(cur, rhs);
        chargeHeap(joined.length);
        return joined;
      }
      return Number(cur ?? 0) + Number(rhs ?? 0);
    }
    if (op === '-=') return Number(cur ?? 0) - Number(rhs ?? 0);
    if (op === '*=') return Number(cur ?? 0) * Number(rhs ?? 0);
    if (op === '/=') return Number(cur ?? 0) / Number(rhs ?? 0);
    return rhs;
  };

  const resolveAssignContainer = (
    target: AssignTargetAst,
    scope: Scope
  ): { container: Record<string, unknown>; lastKey: string } => {
    if (!isSafeKey(target.root)) {
      throw new Error('Blocked assignment target in sandboxed script.');
    }
    if (target.steps.length === 0) {
      const owner = findScopeOwner(scope, target.root) ?? scope;
      if (owner.consts.has(target.root)) {
        throw new Error(`Assignment to constant variable "${target.root}".`);
      }
      return { container: owner.vars, lastKey: target.root };
    }
    const rootOwner = findScopeOwner(scope, target.root);
    if (!rootOwner) {
      throw new Error(`Cannot assign property on undefined "${target.root}".`);
    }
    let container = rootOwner.vars;
    if (!Object.prototype.hasOwnProperty.call(container, target.root)) {
      throw new Error(`Cannot assign property on "${target.root}".`);
    }
    let nextVal = container[target.root];
    if (!nextVal || typeof nextVal !== 'object') {
      throw new Error(`Cannot assign property on "${target.root}".`);
    }
    container = nextVal as Record<string, unknown>;
    for (let i = 0; i < target.steps.length - 1; i++) {
      const step = target.steps[i];
      const part = step.computed ? String(evalExpr(step.expr, scope) ?? '') : step.prop;
      if (!isSafeKey(part) || !Object.prototype.hasOwnProperty.call(container, part)) {
        throw new Error(`Cannot assign property on "${part}".`);
      }
      nextVal = container[part];
      if (!nextVal || typeof nextVal !== 'object') {
        throw new Error(`Cannot assign property on "${part}".`);
      }
      container = nextVal as Record<string, unknown>;
    }
    const lastStep = target.steps[target.steps.length - 1];
    const lastKey = lastStep.computed ? String(evalExpr(lastStep.expr, scope) ?? '') : lastStep.prop;
    if (!isSafeKey(lastKey)) {
      throw new Error('Blocked assignment target in sandboxed script.');
    }
    return { container, lastKey };
  };

  const guardArrayWrite = (container: Record<string, unknown>, lastKey: string, val: unknown) => {
    if (!Array.isArray(container)) return;
    if (lastKey === 'length') {
      const n = Number(val);
      if (!Number.isInteger(n) || n < 0 || n > MAX_ARRAY_LENGTH) {
        throw new Error('Script array length exceeded safety limit.');
      }
    } else if (/^\d+$/.test(lastKey) && Number(lastKey) >= MAX_ARRAY_LENGTH) {
      throw new Error('Script array index exceeded safety limit.');
    }
  };

  const execStmt = (stmt: Stmt, scope: Scope): void => {
    tick();
    switch (stmt.k) {
      case 'empty':
        return;
      case 'block': {
        const blockScope = createScope(Object.create(null), scope, true);
        for (let i = 0; i < stmt.body.length; i++) {
          execStmt(stmt.body[i], blockScope);
          if (flow !== 'none') break;
        }
        return;
      }
      case 'var': {
        const val = stmt.init ? evalExpr(stmt.init, scope) : undefined;
        if (stmt.kind === 'var') {
          let target: Scope = scope;
          while (target.isBlock && target.parent) target = target.parent;
          target.vars[stmt.name] = val;
        } else {
          scope.vars[stmt.name] = val;
          if (stmt.kind === 'const') scope.consts.add(stmt.name);
          else scope.consts.delete(stmt.name);
        }
        return;
      }
      case 'assign': {
        const { container, lastKey } = resolveAssignContainer(stmt.target, scope);
        const rhs = evalExpr(stmt.rhs, scope);
        const nextVal = applyAssignOp(container[lastKey], stmt.op, rhs);
        guardArrayWrite(container, lastKey, nextVal);
        if (Array.isArray(container) || typeof nextVal === 'string') {
          chargeHeap(typeof nextVal === 'string' ? nextVal.length : 1);
        }
        container[lastKey] = nextVal;
        return;
      }
      case 'update': {
        const { container, lastKey } = resolveAssignContainer(stmt.target, scope);
        const nextVal = Number(container[lastKey] ?? 0) + (stmt.op === '++' ? 1 : -1);
        guardArrayWrite(container, lastKey, nextVal);
        container[lastKey] = nextVal;
        return;
      }
      case 'expr':
        evalExpr(stmt.expr, scope);
        return;
      case 'return':
        returnValue = stmt.expr ? evalExpr(stmt.expr, scope) : undefined;
        flow = 'return';
        return;
      case 'break':
        flow = 'break';
        return;
      case 'continue':
        flow = 'continue';
        return;
      case 'if':
        if (Boolean(evalExpr(stmt.cond, scope))) {
          execStmt(stmt.cons, scope);
        } else if (stmt.alt) {
          execStmt(stmt.alt, scope);
        }
        return;
      case 'while':
        while (Boolean(evalExpr(stmt.cond, scope))) {
          tick();
          execStmt(stmt.body, scope);
          if (flow === 'break') {
            flow = 'none';
            break;
          }
          if (flow === 'continue') {
            flow = 'none';
            continue;
          }
          if (flow === 'return') break;
        }
        return;
      case 'for': {
        const loopScope = createScope(Object.create(null), scope, true);
        if (stmt.init) execStmt(stmt.init, loopScope);
        while (!stmt.cond || Boolean(evalExpr(stmt.cond, loopScope))) {
          tick();
          execStmt(stmt.body, loopScope);
          if (flow === 'break') {
            flow = 'none';
            break;
          }
          if (flow === 'continue') {
            flow = 'none';
          } else if (flow === 'return') {
            break;
          }
          if (stmt.update) execStmt(stmt.update, loopScope);
        }
        return;
      }
    }
  };

  const rootScope = createScope(env, null, false);
  for (let i = 0; i < compiled.body.length; i++) {
    execStmt(compiled.body[i], rootScope);
    if (flow !== 'none') break;
  }
}

function computeAppend(base: string, mutated: unknown): string {
  const next = typeof mutated === 'string' ? mutated : '';
  if (!next || next === base) return '';
  if (next.startsWith(base)) {
    return next.slice(base.length).trim();
  }
  return next.trim();
}

/**
 * Runs a dynamic lore script inside a pure, zero-eval AST interpreter.
 * Never calls `new Function` or `eval` — sandbox escapes, DOM/network/storage access,
 * and infinite loops are structurally impossible.
 */
export function runLoreScript(input: LoreScriptInput): LoreScriptResult {
  const emptyResult = (error: string | null, logs: string[] = []): LoreScriptResult => ({
    personalityAppend: '',
    scenarioAppend: '',
    variablePatch: {},
    deletedVars: [],
    activatedLoreIds: [],
    suppressedLoreIds: [],
    logs,
    error,
  });

  const code = input.scriptCode.trim();
  if (!code) {
    return emptyResult(null);
  }
  if (code.length > MAX_SCRIPT_LENGTH) {
    return emptyResult(
      `Script exceeds the ${MAX_SCRIPT_LENGTH.toLocaleString()} character safety limit.`
    );
  }

  let compiled: CompiledScript;
  try {
    compiled = getCompiledScript(code);
  } catch (err) {
    return emptyResult(err instanceof Error ? err.message : 'Script failed to parse.');
  }

  const basePersonality = input.characterPersonality ?? '';
  const baseScenario = input.characterScenario ?? '';
  const lastMsg = input.messages[input.messages.length - 1]?.content ?? '';
  const lastUserMsg = findLastMessageByRole(input.messages, 'user')?.content ?? lastMsg;

  const safeInitialVars = cloneSafeStringRecord(input.chatVariables);
  const varsObj: Record<string, unknown> = Object.create(null);
  for (const [k, v] of Object.entries(safeInitialVars)) {
    varsObj[k] = v;
  }

  const activatedLoreSet = new Set<string>();
  const suppressedLoreSet = new Set<string>();
  const toasts: LoreScriptToastEvent[] = [];
  const audioCues: TackRoomAudioCueName[] = [];
  const themeTokenPatch: Record<string, string> = {};
  let openHudTab: string | undefined;

  const safeEventPayload: Record<string, string> = Object.create(null);
  if (input.eventPayload) {
    for (const [k, v] of Object.entries(input.eventPayload)) {
      if (!isSafeKey(k) || isUnsafeObjectKey(k)) continue;
      safeEventPayload[k] = String(v).slice(0, 400);
    }
  }

  const safeMessages = compiled.usesMessages
    ? input.messages.map((m) => ({
        role: m.role,
        content: m.content,
        message: m.content,
      }))
    : [];
  const lastMessages = compiled.usesMessages
    ? safeMessages.slice(-10)
    : compiled.usesLastMessages
      ? input.messages.slice(-10).map((m) => ({
          role: m.role,
          content: m.content,
          message: m.content,
        }))
      : [];

  const validToastTones = new Set<LoreScriptToastEvent['tone']>([
    'accent',
    'emerald',
    'amber',
    'danger',
    'indigo',
  ]);

  const contextObj = {
    chat: {
      last_message: lastMsg,
      last_user_message: lastUserMsg,
      last_messages: lastMessages,
      messages: safeMessages,
      message_count: input.messages.length,
    },
    character: {
      name: input.characterName,
      description: input.characterDescription ?? '',
      personality: basePersonality,
      scenario: baseScenario,
    },
    event: {
      name: input.hookEvent ?? 'onPrompt',
      payload: safeEventPayload,
    },
    vars: varsObj,
    ui: {
      toast: (msg: unknown, tone?: unknown) => {
        if (toasts.length >= 4) return;
        const clean = String(msg ?? '').trim().slice(0, 280);
        if (!clean) return;
        const tRaw = String(tone ?? 'accent').trim().toLowerCase();
        const safeTone = validToastTones.has(tRaw as LoreScriptToastEvent['tone'])
          ? (tRaw as LoreScriptToastEvent['tone'])
          : 'accent';
        toasts.push({ message: clean, tone: safeTone });
      },
      openHudTab: (tab: unknown) => {
        const clean = String(tab ?? '').trim().slice(0, 48);
        if (clean) openHudTab = clean;
      },
    },
    audio: {
      cue: (name: unknown) => {
        if (audioCues.length >= 3) return;
        const clean = String(name ?? '').trim().toLowerCase();
        if (isValidAudioCue(clean)) audioCues.push(clean);
      },
    },
    theme: {
      setToken: (name: unknown, val: unknown) => {
        if (Object.keys(themeTokenPatch).length >= 12) return;
        const key = String(name ?? '').trim();
        if (!ALLOWED_MODULE_THEME_TOKENS.has(key)) return;
        const safeVal = sanitizeThemeTokenValue(val);
        if (safeVal) themeTokenPatch[key] = safeVal;
      },
    },
    dice: {
      roll: (expr: unknown) => {
        const clean = String(expr ?? '1d20').trim().slice(0, 32) || '1d20';
        const res = rollDiceExpression({ expression: clean, source: 'command' });
        return {
          total: res.total,
          text: formatDiceRollOutcomeText(res),
          ok: true,
        };
      },
    },
    lore: {
      activate: (id: unknown) => {
        const s = String(id ?? '').trim().slice(0, 128);
        if (!s || isUnsafeObjectKey(s)) return;
        suppressedLoreSet.delete(s);
        activatedLoreSet.add(s);
      },
      suppress: (id: unknown) => {
        const s = String(id ?? '').trim().slice(0, 128);
        if (!s || isUnsafeObjectKey(s)) return;
        activatedLoreSet.delete(s);
        suppressedLoreSet.add(s);
      },
    },
  };

  const logs: string[] = [];
  const safeConsole = {
    log: (...args: unknown[]) => {
      if (logs.length < 50) logs.push(args.map((a) => String(a)).join(' '));
    },
    warn: (...args: unknown[]) => {
      if (logs.length < 50) logs.push(`[warn] ${args.map((a) => String(a)).join(' ')}`);
    },
    error: (...args: unknown[]) => {
      if (logs.length < 50) logs.push(`[error] ${args.map((a) => String(a)).join(' ')}`);
    },
    info: (...args: unknown[]) => {
      if (logs.length < 50) logs.push(args.map((a) => String(a)).join(' '));
    },
  };

  const env: Record<string, unknown> = Object.create(null);
  env.context = contextObj;
  env.console = safeConsole;
  env.Math = SAFE_MATH;
  env.Object = SAFE_OBJECT;
  env.Array = SAFE_ARRAY;
  env.Number = Number;
  env.String = String;
  env.Boolean = Boolean;
  env.parseInt = Number.parseInt;
  env.parseFloat = Number.parseFloat;
  env.isNaN = Number.isNaN;
  env.isFinite = Number.isFinite;
  env.RegExp = createSafeRegExp;

  try {
    executeCompiled(compiled, env);

    const variablePatch: Record<string, string> = {};
    const deletedVars: string[] = [];
    for (const k of Object.keys(varsObj)) {
      if (!isSafeKey(k) || isUnsafeObjectKey(k)) continue;
      const val = varsObj[k];
      if (val === null || val === undefined) {
        if (Object.hasOwn(safeInitialVars, k)) deletedVars.push(k);
        continue;
      }
      const strVal = String(val).slice(0, 4000);
      if (!Object.hasOwn(safeInitialVars, k) || safeInitialVars[k] !== strVal) {
        variablePatch[k] = strVal;
      }
    }

    return {
      personalityAppend: computeAppend(basePersonality, contextObj.character.personality),
      scenarioAppend: computeAppend(baseScenario, contextObj.character.scenario),
      variablePatch,
      deletedVars,
      activatedLoreIds: Array.from(activatedLoreSet),
      suppressedLoreIds: Array.from(suppressedLoreSet),
      ...(toasts.length > 0 ? { toasts } : {}),
      ...(audioCues.length > 0 ? { audioCues } : {}),
      ...(openHudTab ? { openHudTab } : {}),
      ...(Object.keys(themeTokenPatch).length > 0 ? { themeTokenPatch } : {}),
      logs,
      error: null,
    };
  } catch (err) {
    return emptyResult(
      err instanceof Error ? err.message : 'Script execution blocked or failed.',
      logs
    );
  }
}
