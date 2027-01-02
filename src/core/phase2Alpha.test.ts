import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import {
  bpeMergePieceCount,
  countTokensBestEffort,
  detectTokenizerFamily,
  parseTiktokenRankTable,
  registerTokenizerTable,
  resolveTokenizerFamily,
} from './bpeTokenizer';
import {
  MAX_STSCRIPT_LOOP_ITERS,
  evaluateSafeMath,
  executeStScript,
  parseStScript,
  parseVarAssignment,
} from './stScript';
import {
  VN_BACKDROPS,
  detectMoodFromText,
  resolveBackdropStyle,
  resolveMoodSprite,
} from './vnExpressions';
import {
  KOKORO_VOICES,
  PIPER_VOICES,
  canAttemptOpenAiTts,
  clampChatterboxExaggeration,
  encodePcmFloatToWav,
  formatFriendlyTtsError,
  piperTextToPhonemeIds,
  resolveKokoroDownloadPlan,
  resolveKokoroSynthPlan,
  resolveVoiceCascade,
  splitIntoSentences,
} from './voicePipeline';

describe('v0.1.2-alpha Phase 2 tests', () => {
  describe('Exact BPE tokenizer engine', () => {
    it('detects model families accurately and honors explicit overrides', () => {
      assert.equal(detectTokenizerFamily('gpt-4o-mini'), 'o200k');
      assert.equal(detectTokenizerFamily('gpt-4.1'), 'o200k');
      assert.equal(detectTokenizerFamily('claude-sonnet-4'), 'claude');
      assert.equal(detectTokenizerFamily('gemini-2.5-flash'), 'gemma');
      assert.equal(detectTokenizerFamily('meta-llama/Llama-3.3-70B-Instruct'), 'llama3');
      assert.equal(detectTokenizerFamily('gpt-4-turbo'), 'cl100k');
      assert.equal(resolveTokenizerFamily('gpt-4o', 'cl100k'), 'cl100k');
    });

    it('parses .tiktoken rank tables and runs greedy BPE merges safely on Unicode/CJK', () => {
      const sample = [
        `${btoa('h')} 0`,
        `${btoa('e')} 1`,
        `${btoa('l')} 2`,
        `${btoa('o')} 3`,
        `${btoa('he')} 4`,
        `${btoa('ll')} 5`,
        `${btoa('hello')} 6`,
        'invalid-line',
      ].join('\n');
      const { ranks, vocabSize } = parseTiktokenRankTable(sample);
      assert.equal(vocabSize, 7);
      assert.equal(bpeMergePieceCount('hello', ranks), 1);

      // Register synthetic table to confirm exact-bpe mode switches on
      registerTokenizerTable('o200k', ranks, sample.length);
      const exactRes = countTokensBestEffort('hello world', 'gpt-4o', 'auto');
      assert.equal(exactRes.mode, 'exact-bpe');
      assert.ok(exactRes.tokens >= 2);

      // Unicode / CJK / emoji safety
      const uniRes = countTokensBestEffort('こんにちは 🌸 café', 'claude-sonnet-4', 'auto');
      assert.ok(uniRes.tokens > 0);
      assert.equal(uniRes.family, 'claude');
    });
  });

  describe('Turbocharged STscript zero-eval runtime', () => {
    it('evaluates safe math expressions without eval', () => {
      assert.equal(evaluateSafeMath('(2 + 3) * 4 - 1'), 19);
      assert.equal(evaluateSafeMath('2 ^ 5'), 32);
      assert.equal(evaluateSafeMath('10 / 0'), null);
      assert.equal(evaluateSafeMath('alert(1)'), null);
    });

    it('rejects prototype-polluting variable keys', () => {
      assert.equal(parseVarAssignment('__proto__ bad'), null);
      assert.equal(parseVarAssignment('constructor=evil'), null);
      assert.equal(parseVarAssignment('prototype foo'), null);
      assert.deepEqual(parseVarAssignment('mood=tense'), { key: 'mood', value: 'tense' });
    });

    it('runs /if, /elif, /else, /let, /calc, /inc, /times, /while, /mood, /bg, /ask, and pipes', async () => {
      const vars = new Map<string, string>();
      const globals = new Map<string, string>();
      const moods: string[] = [];
      const bgs: string[] = [];
      const notes: string[] = [];
      const spoken: string[] = [];

      const mkHandlers = () => ({
        send: () => {},
        continueReply: () => {},
        impersonate: () => {},
        setVar: (k: string, v: string) => void vars.set(k, v),
        getVar: (k: string) => vars.get(k),
        deleteVar: (k: string) => void vars.delete(k),
        setGlobalVar: (k: string, v: string) => void globals.set(k, v),
        getGlobalVar: (k: string) => globals.get(k),
        setNote: (t: string) => void notes.push(t),
        swipe: () => {},
        searchLore: () => ['dragon'],
        notify: (m: string) => void notes.push(m),
        askUser: async () => 'Arthur',
        setMood: (m: string) => void moods.push(m),
        setBackdrop: (b: string) => void bgs.push(b),
        speak: (l: string) => void spoken.push(l),
        sleep: async () => {},
      });

      const res1 = await executeStScript(
        '/let bonus 3 | /calc 12 + {{var::bonus}} | /if {{pipe}} >= 15 {: /mood happy :} | /else {: /mood sad :}',
        mkHandlers()
      );
      assert.equal(res1.handled, true);
      assert.deepEqual(moods, ['happy']);

      const res2 = await executeStScript(
        '/setvar count 0 | /times 4 {: /inc count :} | /getvar count',
        mkHandlers()
      );
      assert.equal(res2.lastOutput, '4');

      const res3 = await executeStScript(
        '/ask Who enters? | /setglobal hero {{pipe}} | /bg forest | /speak Welcome {{getglobal::hero}}',
        mkHandlers()
      );
      assert.equal(res3.handled, true);
      assert.equal(globals.get('hero'), 'Arthur');
      assert.deepEqual(bgs, ['forest']);
      assert.deepEqual(spoken, ['Welcome Arthur']);

      // ReDoS safety & string transforms
      const res4 = await executeStScript(
        '/echo "  foo bar foo  " | /trim | /replace foo baz | /regex (a+)+$ x',
        mkHandlers()
      );
      assert.equal(res4.lastOutput, 'baz bar baz');

      // Infinite loop guard caps cleanly at MAX_STSCRIPT_LOOP_ITERS
      const loopRes = await executeStScript('/while 1 == 1 {: /inc spin :}', mkHandlers());
      assert.ok(loopRes.abortedReason?.includes(String(MAX_STSCRIPT_LOOP_ITERS)));

      // Plain prose starting with / returns null
      assert.equal(parseStScript('/shrug hello'), null);
    });
  });

  describe('Visual Novel Expressions & Stage', () => {
    it('detects explicit mood tags first, then lexical cues, else neutral', () => {
      assert.equal(detectMoodFromText('<mood=angry> *She stares.*'), 'angry');
      assert.equal(detectMoodFromText('[mood: custom] hello', ['custom']), 'custom');
      assert.equal(detectMoodFromText('*She smiles and chuckles warmly.*'), 'happy');
      assert.equal(detectMoodFromText('*He blushes and looks away shyly.*'), 'embarrassed');
      assert.equal(detectMoodFromText('The table is oak.'), 'neutral');
    });

    it('resolves backdrop presets, safe image URLs, and sprite fallbacks', () => {
      assert.ok(resolveBackdropStyle('dusk').background);
      assert.equal(
        resolveBackdropStyle('https://cdn.example.com/bg.png').imageUrl,
        'https://cdn.example.com/bg.png'
      );
      assert.equal(
        resolveBackdropStyle('javascript:alert(1)').background,
        VN_BACKDROPS[0].cssBackground
      );
      assert.equal(
        resolveMoodSprite({ neutral: 'idb-asset://n', happy: 'idb-asset://h' }, 'happy', 'fallback'),
        'idb-asset://h'
      );
      assert.equal(
        resolveMoodSprite({ neutral: 'idb-asset://n' }, 'angry', 'fallback'),
        'idb-asset://n'
      );
      assert.equal(resolveMoodSprite(undefined, 'angry', 'fallback'), 'fallback');
    });
  });

  describe('Smart Voice Pipeline', () => {
    it('splits sentences cleanly without breaking abbreviations and resolves cascade order', () => {
      const parts = splitIntoSentences(
        '<mood=happy> Dr. Watson smiled. "Are you ready?" he asked! Yes indeed.'
      );
      assert.deepEqual(parts, [
        'Dr. Watson smiled.',
        '"Are you ready?"',
        'he asked!',
        'Yes indeed.',
      ]);

      const cascade = resolveVoiceCascade({
        ttsProvider: 'kokoro',
        ttsCascade: ['kokoro', 'piper', 'chatterbox', 'openai', 'browser'],
        ttsAutoFallback: true,
      });
      assert.deepEqual(cascade, ['kokoro', 'piper', 'chatterbox', 'openai', 'browser']);

      const noFallback = resolveVoiceCascade({
        ttsProvider: 'chatterbox',
        ttsCascade: ['kokoro', 'piper', 'chatterbox', 'openai', 'browser'],
        ttsAutoFallback: false,
      });
      assert.deepEqual(noFallback, ['chatterbox']);

      assert.equal(clampChatterboxExaggeration(99), 2);
      assert.equal(clampChatterboxExaggeration(0.01), 0.25);
      assert.equal(clampChatterboxExaggeration(0.75), 0.75);

      // Never attempt remote OpenAI TTS without an API key (allow loopback local servers)
      assert.equal(canAttemptOpenAiTts('https://api.openai.com/v1', ''), false);
      assert.equal(canAttemptOpenAiTts('https://api.openai.com/v1', 'sk-test'), true);
      assert.equal(canAttemptOpenAiTts('http://127.0.0.1:8880/v1', ''), true);
      assert.equal(canAttemptOpenAiTts('http://localhost:8000/v1', ''), true);
      assert.equal(canAttemptOpenAiTts('', 'sk-test'), false);

      // Unwrap nested upstream JSON error payloads into plain text
      assert.equal(
        formatFriendlyTtsError('{"error":{"message":"You didn\'t provide an API key."}}'),
        "You didn't provide an API key."
      );
      assert.equal(
        formatFriendlyTtsError('Kokoro assets are cached locally.'),
        'Kokoro assets are cached locally.'
      );
    });

    it('encodes mono float PCM to a valid RIFF/WAVE header and maps Piper phoneme IDs cleanly', () => {
      const wav = encodePcmFloatToWav(new Float32Array([-1.5, 0, 1.5]), 24000);
      assert.equal(wav.byteLength, 44 + 6);
      const view = new DataView(wav);
      const magic = String.fromCharCode(
        view.getUint8(0),
        view.getUint8(1),
        view.getUint8(2),
        view.getUint8(3)
      );
      assert.equal(magic, 'RIFF');
      assert.equal(view.getUint32(24, true), 24000);
      assert.equal(view.getInt16(44, true), -32768);
      assert.equal(view.getInt16(46, true), 0);
      assert.equal(view.getInt16(48, true), 32767);

      const ids = piperTextToPhonemeIds(['hi'], {
        _: [0],
        '^': [1],
        $: [2],
        h: [10],
        i: [11],
      });
      assert.deepEqual(ids, [1, 0, 10, 0, 11, 0, 2]);

      assert.ok(KOKORO_VOICES.length >= 16);
      for (const pv of PIPER_VOICES) {
        assert.ok(pv.jsonConfigUrl?.endsWith('.onnx.json'));
      }

      // WebGPU vs WASM execution plan resolution
      assert.deepEqual(resolveKokoroDownloadPlan('auto', true), { device: 'webgpu', dtype: 'fp32' });
      assert.deepEqual(resolveKokoroDownloadPlan('auto', false), { device: 'wasm', dtype: 'q8' });
      assert.deepEqual(resolveKokoroDownloadPlan('wasm', true), { device: 'wasm', dtype: 'q8' });

      assert.equal(resolveKokoroSynthPlan('auto', true, { hasFp32: false, hasQ8: false }), null);
      assert.deepEqual(resolveKokoroSynthPlan('auto', true, { hasFp32: true, hasQ8: false }), {
        device: 'webgpu',
        dtype: 'fp32',
      });
      // Already-cached Q8 stays on WASM without surprise 326 MB re-download
      assert.deepEqual(resolveKokoroSynthPlan('auto', true, { hasFp32: false, hasQ8: true }), {
        device: 'wasm',
        dtype: 'q8',
      });
      assert.deepEqual(resolveKokoroSynthPlan('wasm', true, { hasFp32: true, hasQ8: false }), {
        device: 'wasm',
        dtype: 'fp32',
      });
    });
  });

  describe('Canonical version check', () => {
    it('package.json and Rust Cargo.toml both match 0.1.2-alpha', () => {
      const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string };
      assert.equal(pkg.version, '0.1.2-alpha');
      const cargo = fs.readFileSync('rust-server/Cargo.toml', 'utf8');
      assert.match(cargo, /version\s*=\s*"0\.1\.2-alpha"/);
    });
  });
});
