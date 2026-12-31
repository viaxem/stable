import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_SHELL_PREFS,
  SHELL_CSS_HOOKS,
  SHELL_CSS_STARTERS,
  SHELL_CSS_VARS,
  SHELL_DEFINITIONS,
  applyShellToDocument,
  computeShellCssVars,
  getShellDefinition,
  normalizeShellId,
  normalizeShellPrefs,
} from './shells';
import { DEFAULT_USER_SETTINGS, normalizeLoadedStoreState } from '../services/storage';

test('SHELL_DEFINITIONS exposes 6 unique Saddles with Stable default and Farrier featured', () => {
  assert.equal(SHELL_DEFINITIONS.length, 6);
  const ids = new Set(SHELL_DEFINITIONS.map((s) => s.id));
  assert.deepEqual(
    ids,
    new Set(['stable', 'farrier', 'arena', 'almanac', 'bridle', 'double-stall'])
  );
  assert.equal(getShellDefinition('stable').isDefault, true);
  assert.equal(getShellDefinition('farrier').flagship, true);
});

test('normalizeShellId and normalizeShellPrefs clamp splitRatio and reject invalid values', () => {
  assert.equal(normalizeShellId('invalid'), 'stable');
  assert.equal(normalizeShellId('arena'), 'arena');
  const clampedLow = normalizeShellPrefs({ splitRatio: 5, splitPaneView: 'bad-view' });
  assert.equal(clampedLow.splitRatio, 25);
  assert.equal(clampedLow.splitPaneView, DEFAULT_SHELL_PREFS.splitPaneView);
  const clampedHigh = normalizeShellPrefs({ splitRatio: 98, railCollapsed: 1, rosterOpen: false });
  assert.equal(clampedHigh.splitRatio, 75);
  assert.equal(clampedHigh.railCollapsed, true);
  assert.equal(clampedHigh.rosterOpen, false);
});

test('computeShellCssVars and applyShellToDocument sync root dataset and CSS custom properties', () => {
  const vars = computeShellCssVars('farrier', {
    ...DEFAULT_SHELL_PREFS,
    railCollapsed: true,
    rosterOpen: false,
    inspectorOpen: true,
    splitRatio: 38,
  });
  assert.equal(vars['--shell-rail-w'], '56px');
  assert.equal(vars['--shell-roster-w'], '0px');
  assert.equal(vars['--shell-inspector-w'], '284px');
  assert.equal(vars['--shell-split-ratio'], '38%');

  const props = new Map<string, string>();
  const mockRoot = {
    dataset: {} as Record<string, string | undefined>,
    style: {
      setProperty: (k: string, v: string) => props.set(k, v),
      removeProperty: (k: string) => props.delete(k),
    },
  } as unknown as HTMLElement;

  applyShellToDocument(mockRoot, {
    shellId: 'bridle',
    shellPrefs: DEFAULT_SHELL_PREFS,
    customCssDisabled: true,
  });
  assert.equal(mockRoot.dataset.stableShell, 'bridle');
  assert.equal(mockRoot.dataset.cssPaused, 'true');
  assert.equal(props.get('--shell-header-h'), '36px');

  applyShellToDocument(mockRoot, {
    shellId: 'arena',
    shellPrefs: DEFAULT_SHELL_PREFS,
    customCssDisabled: false,
  });
  assert.equal(mockRoot.dataset.stableShell, 'arena');
  assert.equal(mockRoot.dataset.cssPaused, undefined);
});

test('storage normalization persists shellId, shellPrefs, and customCssDisabled safely', () => {
  const hydrated = normalizeLoadedStoreState({
    settings: {
      ...DEFAULT_USER_SETTINGS,
      shellId: 'double-stall',
      shellPrefs: {
        ...DEFAULT_SHELL_PREFS,
        splitRatio: 60,
        almanacNotesOpen: false,
      },
      customCssDisabled: true,
    },
  });
  assert.equal(hydrated.settings.shellId, 'double-stall');
  assert.equal(hydrated.settings.shellPrefs?.splitRatio, 60);
  assert.equal(hydrated.settings.shellPrefs?.almanacNotesOpen, false);
  assert.equal(hydrated.settings.customCssDisabled, true);
});

test('CSS Blueprint exposes region selectors, shell vars, and starter recipes', () => {
  assert.ok(SHELL_CSS_HOOKS.length >= 12);
  assert.ok(SHELL_CSS_VARS.length >= 10);
  assert.ok(SHELL_CSS_STARTERS.length >= 4);
  assert.ok(SHELL_CSS_HOOKS.some((h) => h.selector.includes('farrier')));
  assert.ok(SHELL_CSS_VARS.some((v) => v.name === '--shell-split-ratio'));
});
