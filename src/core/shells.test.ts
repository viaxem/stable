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

test('SHELL_DEFINITIONS exposes only Stable (default) and Outrider (flagship)', () => {
  assert.equal(SHELL_DEFINITIONS.length, 2);
  const ids = SHELL_DEFINITIONS.map((s) => s.id);
  assert.deepEqual(ids, ['stable', 'outrider']);
  assert.equal(getShellDefinition('stable').isDefault, true);
  assert.equal(getShellDefinition('outrider').flagship, true);
});

test('normalizeShellId migrates legacy shells to outrider and unknown values to stable', () => {
  assert.equal(normalizeShellId('invalid'), 'stable');
  assert.equal(normalizeShellId(''), 'stable');
  assert.equal(normalizeShellId('stable'), 'stable');
  assert.equal(normalizeShellId('outrider'), 'outrider');
  for (const legacy of ['farrier', 'arena', 'almanac', 'bridle', 'double-stall']) {
    assert.equal(normalizeShellId(legacy), 'outrider');
  }
});

test('normalizeShellPrefs migrates legacy flags and validates Outrider sub-tabs', () => {
  const migrated = normalizeShellPrefs({
    railCollapsed: 1,
    rosterOpen: false,
    inspectorOpen: false,
    charactersDossierOpen: false,
    systemSubTab: 'order',
    providerSubTab: 'reasoning',
    settingsCategory: 'cache',
  });
  assert.equal(migrated.railCollapsed, true);
  assert.equal(migrated.chatCastOpen, false);
  assert.equal(migrated.chatInspectorOpen, false);
  assert.equal(migrated.charactersDossierOpen, false);
  assert.equal(migrated.systemSubTab, 'order');
  assert.equal(migrated.providerSubTab, 'reasoning');
  assert.equal(migrated.settingsCategory, 'cache');

  const invalid = normalizeShellPrefs({
    systemSubTab: 'nope',
    providerSubTab: 'nope',
    settingsCategory: 'nope',
  });
  assert.equal(invalid.systemSubTab, DEFAULT_SHELL_PREFS.systemSubTab);
  assert.equal(invalid.providerSubTab, DEFAULT_SHELL_PREFS.providerSubTab);
  assert.equal(invalid.settingsCategory, DEFAULT_SHELL_PREFS.settingsCategory);
});

test('computeShellCssVars and applyShellToDocument sync root dataset and clear legacy attrs', () => {
  const vars = computeShellCssVars('outrider', {
    ...DEFAULT_SHELL_PREFS,
    railCollapsed: true,
    chatCastOpen: false,
    chatInspectorOpen: true,
    charactersDossierOpen: false,
  });
  assert.equal(vars['--shell-rail-w'], '58px');
  assert.equal(vars['--shell-roster-w'], '0px');
  assert.equal(vars['--shell-inspector-w'], '292px');
  assert.equal(vars['--shell-dossier-w'], '0px');
  assert.equal(vars['--shell-header-h'], '44px');

  const stableVars = computeShellCssVars('stable', DEFAULT_SHELL_PREFS);
  assert.equal(stableVars['--shell-header-h'], '48px');
  assert.equal(stableVars['--shell-gap'], '0px');

  const props = new Map<string, string>();
  const mockRoot = {
    dataset: {
      shellRoster: 'open',
      shellNotes: 'open',
      shellPortrait: 'shown',
    } as Record<string, string | undefined>,
    style: {
      setProperty: (k: string, v: string) => props.set(k, v),
      removeProperty: (k: string) => props.delete(k),
    },
  } as unknown as HTMLElement;

  applyShellToDocument(mockRoot, {
    shellId: 'outrider',
    shellPrefs: {
      ...DEFAULT_SHELL_PREFS,
      railCollapsed: false,
      chatCastOpen: true,
      chatInspectorOpen: false,
      charactersDossierOpen: true,
    },
    customCssDisabled: true,
  });
  assert.equal(mockRoot.dataset.stableShell, 'outrider');
  assert.equal(mockRoot.dataset.shellRail, 'expanded');
  assert.equal(mockRoot.dataset.shellCast, 'open');
  assert.equal(mockRoot.dataset.shellInspector, 'closed');
  assert.equal(mockRoot.dataset.shellDossier, 'open');
  assert.equal(mockRoot.dataset.shellRoster, undefined);
  assert.equal(mockRoot.dataset.shellNotes, undefined);
  assert.equal(mockRoot.dataset.shellPortrait, undefined);
  assert.equal(mockRoot.dataset.cssPaused, 'true');
  assert.equal(props.get('--shell-rail-w'), '192px');

  applyShellToDocument(mockRoot, {
    shellId: 'stable',
    shellPrefs: DEFAULT_SHELL_PREFS,
    customCssDisabled: false,
  });
  assert.equal(mockRoot.dataset.stableShell, 'stable');
  assert.equal(mockRoot.dataset.cssPaused, undefined);
  assert.equal(props.get('--shell-header-h'), '48px');
});

test('storage normalization migrates legacy shellId and preserves Outrider prefs safely', () => {
  const hydrated = normalizeLoadedStoreState({
    settings: {
      ...DEFAULT_USER_SETTINGS,
      shellId: 'double-stall' as unknown as typeof DEFAULT_USER_SETTINGS.shellId,
      shellPrefs: {
        ...DEFAULT_SHELL_PREFS,
        systemSubTab: 'handling',
        providerSubTab: 'template',
        settingsCategory: 'voice',
        chatCastOpen: false,
      },
      customCssDisabled: true,
    },
  });
  assert.equal(hydrated.settings.shellId, 'outrider');
  assert.equal(hydrated.settings.shellPrefs?.systemSubTab, 'handling');
  assert.equal(hydrated.settings.shellPrefs?.providerSubTab, 'template');
  assert.equal(hydrated.settings.shellPrefs?.settingsCategory, 'voice');
  assert.equal(hydrated.settings.shellPrefs?.chatCastOpen, false);
  assert.equal(hydrated.settings.customCssDisabled, true);
});

test('CSS Blueprint exposes Outrider region hooks, shell vars, and starter recipes', () => {
  assert.ok(SHELL_CSS_HOOKS.length >= 10);
  assert.ok(SHELL_CSS_VARS.length >= 5);
  assert.ok(SHELL_CSS_STARTERS.length >= 3);
  assert.ok(SHELL_CSS_HOOKS.some((h) => h.selector.includes('outrider')));
  assert.ok(SHELL_CSS_HOOKS.some((h) => h.selector.includes('data-outrider-pane')));
  assert.ok(SHELL_CSS_VARS.some((v) => v.name === '--shell-rail-w'));
});
