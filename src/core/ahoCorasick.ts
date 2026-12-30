/**
 * Pure, single-pass, flat TypedArray Aho-Corasick multi-pattern finite-state automaton
 * (Aho & Corasick, CACM 1975).
 *
 * Compiles thousands of literal keywords into contiguous `Int32Array`/`Uint16Array`
 * buffers with:
 *  - Direct 128-slot ASCII lookup tables for hot/high-fanout states (root + depth-1 + fanout >= 4)
 *  - Packed CSR sorted sparse edge arrays for low-fanout and full UTF-16 Unicode transitions
 *  - Contiguous CSR output lists and compressed dictionary failure links
 *
 * Zero heap allocations and zero `Map` lookups during `scan()`, running in
 * O(corpusLength + totalMatches), independent of keyword count.
 */

export interface AutomatonPattern<T = number> {
  /** Normalized needle to match (lowercased if automaton is case-insensitive). */
  needle: string;
  /** Caller-defined payload (e.g., entry/key metadata index). */
  payload: T;
  /** When true, validate Unicode word boundaries around `[start, end)` on hit. */
  wholeWord?: boolean;
}

const ASCII_SIZE = 128;
const DENSE_ROW_FANOUT = 4;

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

function isUnicodeWordCharAt(text: string, index: number): boolean {
  if (index < 0 || index >= text.length) return false;
  const code = text.charCodeAt(index);
  // Fast ASCII path
  if (code < 0x80) {
    return (
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code === 95
    );
  }
  // Handle UTF-16 surrogate pairs accurately
  if (code >= 0xdc00 && code <= 0xdfff && index > 0) {
    const hi = text.charCodeAt(index - 1);
    if (hi >= 0xd800 && hi <= 0xdbff) {
      return WORD_CHAR_RE.test(text.slice(index - 1, index + 1));
    }
  }
  if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
    return WORD_CHAR_RE.test(text.slice(index, index + 2));
  }
  return WORD_CHAR_RE.test(text[index]);
}

/**
 * Checks whether `[start, end)` inside `text` respects Unicode word boundaries,
 * matching the semantics of `(?<![\p{L}\p{N}_])needle(?![\p{L}\p{N}_])`.
 */
export function hasUnicodeWordBoundaries(text: string, start: number, end: number): boolean {
  if (start > 0 && isUnicodeWordCharAt(text, start - 1)) return false;
  if (end < text.length && isUnicodeWordCharAt(text, end)) return false;
  return true;
}

interface BuildNode {
  children: Map<number, number>;
  outputs: number[];
  depth: number;
}

export class AhoCorasickAutomaton<T = number> {
  private readonly payloads: T[] = [];
  private readonly wholeWords: Uint8Array;
  private readonly lengths: Uint32Array;
  private readonly fail: Int32Array;
  private readonly dictLink: Int32Array;
  // CSR output pattern lists
  private readonly outStart: Int32Array;
  private readonly outCount: Int32Array;
  private readonly outData: Int32Array;
  private readonly firstOut: Int32Array;
  // Hybrid transitions: dense ASCII table for hot nodes + CSR sorted sparse UTF-16 edges
  private readonly denseRowOf: Int32Array;
  private readonly denseAscii: Int32Array;
  private readonly rootAscii: Int32Array;
  private readonly edgeStart: Int32Array;
  private readonly edgeCount: Int32Array;
  private readonly edgeChars: Uint16Array;
  private readonly edgeTargets: Int32Array;
  private readonly hasNonAsciiEdges: Uint8Array;
  readonly patternCount: number;

  constructor(patterns: ReadonlyArray<AutomatonPattern<T>>) {
    const buildNodes: BuildNode[] = [{ children: new Map(), outputs: [], depth: 0 }];
    const wholeWordList: number[] = [];
    const lengthList: number[] = [];

    for (let i = 0; i < patterns.length; i++) {
      const p = patterns[i];
      if (!p.needle) continue;
      const patternId = this.payloads.length;
      this.payloads.push(p.payload);
      wholeWordList.push(p.wholeWord ? 1 : 0);
      lengthList.push(p.needle.length);

      let state = 0;
      for (let j = 0; j < p.needle.length; j++) {
        const ch = p.needle.charCodeAt(j);
        const node = buildNodes[state];
        let next = node.children.get(ch);
        if (next === undefined) {
          next = buildNodes.length;
          node.children.set(ch, next);
          buildNodes.push({
            children: new Map(),
            outputs: [],
            depth: node.depth + 1,
          });
        }
        state = next;
      }
      buildNodes[state].outputs.push(patternId);
    }

    const numStates = buildNodes.length;
    this.wholeWords = new Uint8Array(wholeWordList);
    this.lengths = new Uint32Array(lengthList);
    this.patternCount = this.payloads.length;

    // 1. Build BFS failure links and dictionary links directly into flat Int32Arrays
    const fail = new Int32Array(numStates);
    const dictLink = new Int32Array(numStates);
    dictLink.fill(-1);

    const queue = new Int32Array(numStates);
    let qHead = 0;
    let qTail = 0;
    for (const childState of buildNodes[0].children.values()) {
      fail[childState] = 0;
      dictLink[childState] = -1;
      queue[qTail++] = childState;
    }

    while (qHead < qTail) {
      const curr = queue[qHead++];
      const currFail = fail[curr];
      for (const [ch, nextState] of buildNodes[curr].children.entries()) {
        let f = currFail;
        while (f !== 0 && !buildNodes[f].children.has(ch)) {
          f = fail[f];
        }
        const target = buildNodes[f].children.get(ch) ?? 0;
        fail[nextState] = target;
        dictLink[nextState] =
          buildNodes[target].outputs.length > 0 ? target : dictLink[target];
        queue[qTail++] = nextState;
      }
    }

    // 2. Pack CSR output lists
    const outStart = new Int32Array(numStates);
    const outCount = new Int32Array(numStates);
    let totalOutputs = 0;
    for (let s = 0; s < numStates; s++) {
      totalOutputs += buildNodes[s].outputs.length;
    }
    const outData = new Int32Array(totalOutputs);
    const firstOut = new Int32Array(numStates);
    let outCursor = 0;
    for (let s = 0; s < numStates; s++) {
      const outs = buildNodes[s].outputs;
      outStart[s] = outCursor;
      outCount[s] = outs.length;
      firstOut[s] = outs.length > 0 ? s : dictLink[s];
      for (let k = 0; k < outs.length; k++) {
        outData[outCursor++] = outs[k];
      }
    }

    // 3. Pack hybrid transitions (dense ASCII rows for hot states, CSR sorted sparse for rest)
    const denseRowOf = new Int32Array(numStates);
    denseRowOf.fill(-1);
    const hasNonAsciiEdges = new Uint8Array(numStates);
    const denseStates: number[] = [];
    let totalSparseEdges = 0;

    for (let s = 0; s < numStates; s++) {
      const node = buildNodes[s];
      let asciiCount = 0;
      let nonAsciiCount = 0;
      for (const ch of node.children.keys()) {
        if (ch < ASCII_SIZE) asciiCount++;
        else nonAsciiCount++;
      }
      if (nonAsciiCount > 0) hasNonAsciiEdges[s] = 1;
      const shouldBeDense =
        s === 0 || node.depth <= 1 || asciiCount >= DENSE_ROW_FANOUT;
      if (shouldBeDense && asciiCount > 0) {
        denseRowOf[s] = denseStates.length;
        denseStates.push(s);
        totalSparseEdges += nonAsciiCount;
      } else {
        totalSparseEdges += asciiCount + nonAsciiCount;
      }
    }

    const denseAscii = new Int32Array(denseStates.length * ASCII_SIZE);
    denseAscii.fill(-1);
    const rootAscii = new Int32Array(ASCII_SIZE);
    // Root defaults missing ASCII transitions directly to 0 (self-loop), eliminating fail checks
    for (let r = 0; r < denseStates.length; r++) {
      const s = denseStates[r];
      const base = r * ASCII_SIZE;
      const children = buildNodes[s].children;
      if (s === 0) {
        for (const [ch, target] of children.entries()) {
          if (ch < ASCII_SIZE) {
            denseAscii[base + ch] = target;
            rootAscii[ch] = target;
          }
        }
      } else {
        for (const [ch, target] of children.entries()) {
          if (ch < ASCII_SIZE) {
            denseAscii[base + ch] = target;
          }
        }
      }
    }

    const edgeStart = new Int32Array(numStates);
    const edgeCount = new Int32Array(numStates);
    const edgeChars = new Uint16Array(totalSparseEdges);
    const edgeTargets = new Int32Array(totalSparseEdges);
    let edgeCursor = 0;

    for (let s = 0; s < numStates; s++) {
      const isDense = denseRowOf[s] !== -1;
      const sparse: Array<[number, number]> = [];
      for (const [ch, target] of buildNodes[s].children.entries()) {
        if (isDense && ch < ASCII_SIZE) continue;
        sparse.push([ch, target]);
      }
      if (sparse.length > 1) {
        sparse.sort((a, b) => a[0] - b[0]);
      }
      edgeStart[s] = edgeCursor;
      edgeCount[s] = sparse.length;
      for (let k = 0; k < sparse.length; k++) {
        edgeChars[edgeCursor] = sparse[k][0];
        edgeTargets[edgeCursor] = sparse[k][1];
        edgeCursor++;
      }
    }

    this.fail = fail;
    this.dictLink = dictLink;
    this.outStart = outStart;
    this.outCount = outCount;
    this.outData = outData;
    this.firstOut = firstOut;
    this.denseRowOf = denseRowOf;
    this.denseAscii = denseAscii;
    this.rootAscii = rootAscii;
    this.edgeStart = edgeStart;
    this.edgeCount = edgeCount;
    this.edgeChars = edgeChars;
    this.edgeTargets = edgeTargets;
    this.hasNonAsciiEdges = hasNonAsciiEdges;
  }

  /**
   * Scans `text` in a single zero-allocation pass and invokes `onMatch(payload, start, end)`
   * for every matching pattern. If `wholeWord` is enabled on a pattern,
   * `boundarySource` (defaulting to `text`) is checked around `[start, end)`.
   */
  scan(
    text: string,
    onMatch: (payload: T, start: number, end: number) => void,
    boundarySource: string = text
  ): void {
    if (this.patternCount === 0 || !text) return;

    const fail = this.fail;
    const dictLink = this.dictLink;
    const outStart = this.outStart;
    const outCount = this.outCount;
    const outData = this.outData;
    const firstOut = this.firstOut;
    const denseRowOf = this.denseRowOf;
    const denseAscii = this.denseAscii;
    const rootAscii = this.rootAscii;
    const edgeStart = this.edgeStart;
    const edgeCount = this.edgeCount;
    const edgeChars = this.edgeChars;
    const edgeTargets = this.edgeTargets;
    const hasNonAsciiEdges = this.hasNonAsciiEdges;
    const lengths = this.lengths;
    const wholeWords = this.wholeWords;
    const payloads = this.payloads;
    const textLen = text.length;

    let state = 0;

    for (let i = 0; i < textLen; i++) {
      const ch = text.charCodeAt(i);

      if (state === 0 && ch < ASCII_SIZE) {
        state = rootAscii[ch];
      } else {
        let next = -1;
        while (true) {
          if (ch < ASCII_SIZE) {
            const row = denseRowOf[state];
            if (row !== -1) {
              next = denseAscii[(row << 7) + ch];
            } else {
              const cnt = edgeCount[state];
              if (cnt > 0) {
                const startIdx = edgeStart[state];
                if (cnt <= 6) {
                  for (let e = startIdx; e < startIdx + cnt; e++) {
                    const ec = edgeChars[e];
                    if (ec === ch) {
                      next = edgeTargets[e];
                      break;
                    }
                    if (ec > ch) break;
                  }
                } else {
                  let lo = startIdx;
                  let hi = startIdx + cnt - 1;
                  while (lo <= hi) {
                    const mid = (lo + hi) >>> 1;
                    const mc = edgeChars[mid];
                    if (mc === ch) {
                      next = edgeTargets[mid];
                      break;
                    }
                    if (mc < ch) lo = mid + 1;
                    else hi = mid - 1;
                  }
                }
              }
            }
          } else if (hasNonAsciiEdges[state] === 1) {
            const startIdx = edgeStart[state];
            const cnt = edgeCount[state];
            if (cnt <= 6) {
              for (let e = startIdx; e < startIdx + cnt; e++) {
                const ec = edgeChars[e];
                if (ec === ch) {
                  next = edgeTargets[e];
                  break;
                }
                if (ec > ch) break;
              }
            } else {
              let lo = startIdx;
              let hi = startIdx + cnt - 1;
              while (lo <= hi) {
                const mid = (lo + hi) >>> 1;
                const mc = edgeChars[mid];
                if (mc === ch) {
                  next = edgeTargets[mid];
                  break;
                }
                if (mc < ch) lo = mid + 1;
                else hi = mid - 1;
              }
            }
          }

          if (next !== -1 || state === 0) break;
          state = fail[state];
        }
        state = next === -1 ? 0 : next;
      }

      let outState = firstOut[state];
      if (outState !== -1) {
        const end = i + 1;
        do {
          const startOff = outStart[outState];
          const count = outCount[outState];
          for (let k = 0; k < count; k++) {
            const pid = outData[startOff + k];
            const start = end - lengths[pid];
            if (wholeWords[pid] === 1 && !hasUnicodeWordBoundaries(boundarySource, start, end)) {
              continue;
            }
            onMatch(payloads[pid], start, end);
          }
          outState = dictLink[outState];
        } while (outState !== -1);
      }
    }
  }
}
