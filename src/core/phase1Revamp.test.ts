import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCrc32, buildZipArchive } from './zipExport';
import { resolveLegacyAvatarCornerRadius } from './experiences';
import { normalizeLoadedStoreState } from '../services/storage/normalization';

test('zipExport computeCrc32 matches standard IEEE vector', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(computeCrc32(bytes), 0xcbf43926);
  assert.equal(computeCrc32(new Uint8Array(0)), 0x00000000);
});

test('zipExport buildZipArchive writes valid PKZIP structure and sanitizes paths', async () => {
  const zip = await buildZipArchive(
    [
      { path: '../evil/./Cargo.toml', content: '[package]\nname = "stable-server"\n' },
      { path: 'src\\main.rs', content: 'fn main() { println!("hello"); }\n'.repeat(12) },
    ],
    { rootFolder: 'stable-rust', now: new Date('2026-06-15T12:00:00Z'), forceStore: true }
  );

  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Local file header signature at byte 0
  assert.equal(dv.getUint32(0, true), 0x04034b50);

  // Locate EOCD at end (22 bytes, no comment)
  const eocdOffset = zip.length - 22;
  assert.equal(dv.getUint32(eocdOffset, true), 0x06054b50);
  assert.equal(dv.getUint16(eocdOffset + 8, true), 2); // total entries on disk
  assert.equal(dv.getUint16(eocdOffset + 10, true), 2); // total entries

  const centralOffset = dv.getUint32(eocdOffset + 16, true);
  assert.equal(dv.getUint32(centralOffset, true), 0x02014b50);

  // Ensure path traversal segments were stripped and rootFolder applied
  const textView = new TextDecoder().decode(zip);
  assert.ok(textView.includes('stable-rust/evil/Cargo.toml'));
  assert.ok(textView.includes('stable-rust/src/main.rs'));
  assert.ok(!textView.includes('../'));
  assert.ok(!textView.includes('src\\main.rs'));
});

test('zipExport buildZipArchive compresses repetitive content with deflate-raw when supported', async () => {
  const big = 'stable-rust-blueprint-line\n'.repeat(200);
  const stored = await buildZipArchive([{ path: 'a.txt', content: big }], { forceStore: true });
  const deflated = await buildZipArchive([{ path: 'a.txt', content: big }]);
  const dv = new DataView(deflated.buffer, deflated.byteOffset, deflated.byteLength);
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  if (typeof CompressionStream !== 'undefined') {
    assert.ok(deflated.length < stored.length, 'expected deflated zip to be smaller than STORE');
    assert.equal(dv.getUint16(8, true), 8, 'expected deflate compression method 8');
  }
});

test('resolveLegacyAvatarCornerRadius maps legacy shapes and clamps explicit values', () => {
  assert.equal(resolveLegacyAvatarCornerRadius('circle', undefined), 50);
  assert.equal(resolveLegacyAvatarCornerRadius('square', undefined), 0);
  assert.equal(resolveLegacyAvatarCornerRadius('squircle', undefined), 30);
  assert.equal(resolveLegacyAvatarCornerRadius('rectangle', undefined), 12);
  assert.equal(resolveLegacyAvatarCornerRadius('arch', undefined), 28);
  assert.equal(resolveLegacyAvatarCornerRadius('diamond', undefined), 18);
  assert.equal(resolveLegacyAvatarCornerRadius('rounded', undefined), 20);
  assert.equal(resolveLegacyAvatarCornerRadius('square', 99), 50);
  assert.equal(resolveLegacyAvatarCornerRadius('circle', -10), 0);
  assert.equal(resolveLegacyAvatarCornerRadius('rectangle', 24.6), 25);
});

test('normalizeLoadedStoreState migrates legacy avatar shapes and sanitizes studio colors', () => {
  const migratedCircle = normalizeLoadedStoreState({
    settings: { avatarShape: 'circle' },
  });
  assert.equal(migratedCircle.settings.avatarShape, 'square');
  assert.equal(migratedCircle.settings.avatarCornerRadius, 50);

  const migratedSquircle = normalizeLoadedStoreState({
    settings: { avatarShape: 'squircle' },
  });
  assert.equal(migratedSquircle.settings.avatarShape, 'square');
  assert.equal(migratedSquircle.settings.avatarCornerRadius, 30);

  const migratedRect = normalizeLoadedStoreState({
    settings: { avatarShape: 'rectangle', avatarCornerRadius: 16 },
  });
  assert.equal(migratedRect.settings.avatarShape, 'rectangle');
  assert.equal(migratedRect.settings.avatarCornerRadius, 16);

  const migratedNone = normalizeLoadedStoreState({
    settings: { avatarShape: 'none' },
  });
  assert.equal(migratedNone.settings.avatarShape, 'none');

  const overridesInput = JSON.parse(
    '{"settings":{"themeColorOverrides":{"midnight":{"primary":"#ff5500","secondary":"#abc","tertiary":"not-a-hex","text":"#f5efea"},"__proto__":{"primary":"#000000"}},"customFormatSwatches":{"quoteColor":["#7ab8f5","#7AB8F5","bad","#123"],"__proto__":["#fff"]}}}'
  );
  const sanitized = normalizeLoadedStoreState(overridesInput);
  assert.deepEqual(sanitized.settings.themeColorOverrides, {
    midnight: {
      primary: '#ff5500',
      secondary: '#abc',
      text: '#f5efea',
    },
  });
  assert.deepEqual(sanitized.settings.customFormatSwatches, {
    quoteColor: ['#7ab8f5', '#123'],
  });
});
