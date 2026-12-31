import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_EXPERIENCE_CONFIG,
  EXPERIENCE_PRESETS,
  applyExperiencePresetToSettings,
  applySavedExperienceToSettings,
  computeExperienceCssVars,
  matchingExperiencePresetId,
  normalizeAvatarBorderStyle,
  normalizeAvatarFitMode,
  normalizeExperienceConfig,
  normalizeSavedExperiences,
  parseImportedExperience,
  serializeExperiencePreset,
} from './experiences';
import { DEFAULT_USER_SETTINGS } from '../services/storage/themes';
import { sanitizeCustomCssForPrivacy } from '../services/storage/cssPrivacy';
import { classifyProxyErrorStatus } from '../../server/http';
import { isAllowedRequestHost } from '../../server/security';
import { hasCrossParagraphDisplayRule } from '../components/StreamingMessageBody';

test('Experience presets normalize, match, and compile to lightweight CSS vars', () => {
  assert.equal(EXPERIENCE_PRESETS.length, 6);
  for (const preset of EXPERIENCE_PRESETS) {
    assert.equal(matchingExperiencePresetId(preset.config), preset.id);
    const vars = computeExperienceCssVars(preset.config);
    assert.ok(vars['--exp-measure']);
    assert.ok(vars['--exp-msg-gap']);
    assert.ok(vars['--exp-msg-pad-y']);
    assert.ok(vars['--exp-msg-pad-x']);
  }

  // Applying a preset updates compactChatMode and config cleanly
  const compact = EXPERIENCE_PRESETS.find((p) => p.id === 'compact-relay')!;
  const updated = applyExperiencePresetToSettings(DEFAULT_USER_SETTINGS, compact);
  assert.equal(updated.experiencePresetId, 'compact-relay');
  assert.equal(updated.compactChatMode, true);
  assert.equal(updated.experienceConfig?.compactComposer, true);

  // Zen Sanctuary enables ultraZenMode cleanly
  const zen = EXPERIENCE_PRESETS.find((p) => p.id === 'zen-sanctuary')!;
  const zenSettings = applyExperiencePresetToSettings(DEFAULT_USER_SETTINGS, zen);
  assert.equal(zenSettings.ultraZenMode, true);

  // Custom accent override rejects invalid CSS strings
  assert.equal(
    normalizeExperienceConfig({ accentOverride: 'red; background: url(https://evil.test)' }).accentOverride,
    ''
  );
  assert.equal(
    normalizeExperienceConfig({ accentOverride: '#3B82F6' }).accentOverride,
    '#3b82f6'
  );

  // Accent vars emit cleanly when valid
  const customVars = computeExperienceCssVars({
    ...DEFAULT_EXPERIENCE_CONFIG,
    accentOverride: '#3b82f6',
  });
  assert.equal(customVars['--accent'], '#3b82f6');
});

test('Saved Experiences export/import round-trips safely and rejects malformed payloads', () => {
  const saved = normalizeSavedExperiences([
    {
      id: 'exp_test_1',
      label: 'Midnight Novel',
      config: {
        measure: 'narrow',
        density: 'airy',
        corners: 'soft',
        surface: 'glass',
        texture: 'paper',
        motion: 'subtle',
        compactComposer: true,
        accentOverride: '#10b981',
      },
      avatarFitMode: 'fit',
      avatarBorderStyle: 'accent',
      proseFontSize: 17,
      proseLineHeight: 1.9,
      createdAt: 1700000000000,
    },
  ]);
  assert.equal(saved.length, 1);

  const json = serializeExperiencePreset(saved[0]);
  const imported = parseImportedExperience(json);
  assert.ok(imported);
  assert.equal(imported.label, 'Midnight Novel');
  assert.equal(imported.config.surface, 'glass');
  assert.equal(imported.avatarFitMode, 'fit');
  assert.equal(imported.avatarBorderStyle, 'accent');

  const applied = applySavedExperienceToSettings(DEFAULT_USER_SETTINGS, imported);
  assert.equal(applied.avatarFitMode, 'fit');
  assert.equal(applied.avatarBorderStyle, 'accent');
  assert.equal(applied.proseFontSize, 17);
  assert.equal(applied.proseLineHeight, 1.9);

  assert.equal(parseImportedExperience('not json'), null);
  assert.equal(parseImportedExperience('{"format":"wrong"}'), null);
  assert.equal(normalizeAvatarFitMode('invalid'), 'fill');
  assert.equal(normalizeAvatarBorderStyle('invalid'), 'subtle');
});

test('StreamingMessageBody keeps /m line-anchored regexes on incremental paragraph cache', () => {
  // Paragraph-safe line-anchored /m rule stays incremental
  assert.equal(
    hasCrossParagraphDisplayRule([
      { id: '1', name: 'line', pattern: '^>\\s*', flags: 'gm', replacement: '', placements: ['display'], enabled: true },
    ]),
    false
  );
  // Escaped literals do not trigger cross-paragraph fallback
  assert.equal(
    hasCrossParagraphDisplayRule([
      { id: '2', name: 'price', pattern: '\\$\\d+', flags: 'g', replacement: '', placements: ['display'], enabled: true },
    ]),
    false
  );
  // Whole-message anchors without /m disable incremental split
  assert.equal(
    hasCrossParagraphDisplayRule([
      { id: '3', name: 'start', pattern: '^Intro', flags: 'g', replacement: '', placements: ['display'], enabled: true },
    ]),
    true
  );
  // DotAll /s and explicit newlines disable incremental split
  assert.equal(
    hasCrossParagraphDisplayRule([
      { id: '4', name: 'dotall', pattern: 'a.+b', flags: 'gs', replacement: '', placements: ['display'], enabled: true },
    ]),
    true
  );
  assert.equal(
    hasCrossParagraphDisplayRule([
      { id: '5', name: 'newline', pattern: 'foo\\nbar', flags: 'g', replacement: '', placements: ['display'], enabled: true },
    ]),
    true
  );
  // Prompt-only rules do not affect display streaming
  assert.equal(
    hasCrossParagraphDisplayRule([
      { id: '6', name: 'promptOnly', pattern: 'a.+b', flags: 'gs', replacement: '', placements: ['prompt'], enabled: true },
    ]),
    false
  );
});

test('CSS privacy filter strips multiline @import statements without leaking trailing URLs', () => {
  const input = `@import\nurl("https://evil.example/leak.css");\n.keep { color: red; }`;
  const out = sanitizeCustomCssForPrivacy(input, true);
  assert.ok(!out.includes('evil.example'), `Expected evil.example to be stripped, got: ${out}`);
  assert.ok(out.includes('.keep { color: red; }'));

  const inputQuoted = `@import\r\n  "https://tracker.example/font.css"\r\n.safe { opacity: 1; }`;
  const outQuoted = sanitizeCustomCssForPrivacy(inputQuoted, true);
  assert.ok(!outQuoted.includes('tracker.example'), `Expected tracker.example to be stripped, got: ${outQuoted}`);
  assert.ok(outQuoted.includes('.safe { opacity: 1; }'));
});

test('classifyProxyErrorStatus maps timeouts to 504, network errors to 502, and validation to 400', () => {
  const timeoutErr = new Error('Upstream connection timed out.');
  timeoutErr.name = 'TimeoutError';
  assert.equal(classifyProxyErrorStatus(timeoutErr), 504);

  const econnRefused = Object.assign(new Error('connect ECONNREFUSED 1.2.3.4:443'), {
    code: 'ECONNREFUSED',
  });
  assert.equal(classifyProxyErrorStatus(econnRefused), 502);

  assert.equal(classifyProxyErrorStatus(new Error('Upstream redirects are blocked for security.')), 502);
  assert.equal(classifyProxyErrorStatus(new Error('Local/private host blocked by policy.')), 400);
});

test('isAllowedRequestHost does not trust arbitrary *.run.app when APP_URL and ALLOWED_HOSTS are unset', () => {
  const prevAppUrl = process.env.APP_URL;
  const prevKService = process.env.K_SERVICE;
  try {
    process.env.K_SERVICE = 'stable-svc';
    delete process.env.APP_URL;
    assert.equal(isAllowedRequestHost('attacker-app.europe-west2.run.app'), false);

    process.env.APP_URL = 'https://ais-dev-demo123.europe-west2.run.app';
    assert.equal(isAllowedRequestHost('ais-dev-demo123.europe-west2.run.app'), true);
    assert.equal(isAllowedRequestHost('attacker-app.europe-west2.run.app'), false);
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevKService === undefined) delete process.env.K_SERVICE;
    else process.env.K_SERVICE = prevKService;
  }
});
