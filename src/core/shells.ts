import type {
  OutriderProviderTab,
  OutriderSettingsCategory,
  OutriderSystemTab,
  ShellId,
  ShellPrefs,
  UserSettings,
} from '../types/stable';

export interface ShellDefinition {
  id: ShellId;
  label: string;
  tagline: string;
  summary: string;
  meta: string;
  highlights: string[];
  flagship?: boolean;
  isDefault?: boolean;
}

export const DEFAULT_SHELL_PREFS: ShellPrefs = {
  railCollapsed: false,
  chatCastOpen: true,
  chatInspectorOpen: true,
  charactersDossierOpen: true,
  systemSubTab: 'sampling',
  providerSubTab: 'profile',
  settingsCategory: 'appearance',
};

export const SHELL_DEFINITIONS: ShellDefinition[] = [
  {
    id: 'stable',
    label: 'Stable',
    tagline: 'Classic Single-Column',
    summary: 'The original top-bar navigation with clean full-width single-column screens.',
    meta: 'Top bar · Familiar vertical scroll',
    highlights: ['Original navigation bar', 'Single focused workspace', 'Preserved 1:1'],
    isDefault: true,
  },
  {
    id: 'outrider',
    label: 'Outrider',
    tagline: 'Reimagined Studio',
    summary: 'Every single screen rebuilt from the ground up into fast multi-pane desktop studios with live dossiers, bentos, and a 3-pane Lorebook IDE.',
    meta: 'Spine rail · Split panes · Live inspectors',
    highlights: [
      'Characters dossier & instant branch launch',
      'Chat stage + Cast drawer + Live token inspector',
      '3-column Lorebook IDE & Personas wardrobe',
      'Categorized System, Provider & Settings bentos',
    ],
    flagship: true,
  },
];

const LEGACY_SHELL_IDS = new Set([
  'farrier',
  'arena',
  'almanac',
  'bridle',
  'double-stall',
]);

const VALID_SYSTEM_TABS = new Set<OutriderSystemTab>([
  'sampling',
  'prompts',
  'handling',
  'order',
  'all',
]);

const VALID_PROVIDER_TABS = new Set<OutriderProviderTab>([
  'profile',
  'reasoning',
  'template',
  'reset',
]);

const VALID_SETTINGS_CATS = new Set<OutriderSettingsCategory>([
  'appearance',
  'voice',
  'optimization',
  'cache',
  'reset',
]);

export function normalizeShellId(v: unknown): ShellId {
  if (v === 'outrider') return 'outrider';
  if (typeof v === 'string' && LEGACY_SHELL_IDS.has(v)) return 'outrider';
  return 'stable';
}

export function normalizeShellPrefs(raw: unknown): ShellPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SHELL_PREFS };
  }
  const obj = raw as Record<string, unknown>;
  const legacyRoster = typeof obj.rosterOpen === 'boolean' ? obj.rosterOpen : true;
  const legacyInspector = typeof obj.inspectorOpen === 'boolean' ? obj.inspectorOpen : true;

  const systemSubTab =
    typeof obj.systemSubTab === 'string' && VALID_SYSTEM_TABS.has(obj.systemSubTab as OutriderSystemTab)
      ? (obj.systemSubTab as OutriderSystemTab)
      : DEFAULT_SHELL_PREFS.systemSubTab;

  const providerSubTab =
    typeof obj.providerSubTab === 'string' && VALID_PROVIDER_TABS.has(obj.providerSubTab as OutriderProviderTab)
      ? (obj.providerSubTab as OutriderProviderTab)
      : DEFAULT_SHELL_PREFS.providerSubTab;

  const settingsCategory =
    typeof obj.settingsCategory === 'string' && VALID_SETTINGS_CATS.has(obj.settingsCategory as OutriderSettingsCategory)
      ? (obj.settingsCategory as OutriderSettingsCategory)
      : DEFAULT_SHELL_PREFS.settingsCategory;

  return {
    railCollapsed: Boolean(obj.railCollapsed),
    chatCastOpen: typeof obj.chatCastOpen === 'boolean' ? obj.chatCastOpen : legacyRoster,
    chatInspectorOpen: typeof obj.chatInspectorOpen === 'boolean' ? obj.chatInspectorOpen : legacyInspector,
    charactersDossierOpen: obj.charactersDossierOpen !== false,
    systemSubTab,
    providerSubTab,
    settingsCategory,
  };
}

export function computeShellCssVars(
  shellId: ShellId,
  prefs: ShellPrefs
): Record<string, string> {
  return {
    '--shell-rail-w': prefs.railCollapsed ? '58px' : '192px',
    '--shell-roster-w': prefs.chatCastOpen ? '252px' : '0px',
    '--shell-inspector-w': prefs.chatInspectorOpen ? '292px' : '0px',
    '--shell-master-w': '272px',
    '--shell-dossier-w': prefs.charactersDossierOpen ? '348px' : '0px',
    '--shell-header-h': shellId === 'outrider' ? '44px' : '48px',
    '--shell-gap': shellId === 'outrider' ? '1px' : '0px',
    '--shell-bg-rail': 'var(--bg-header)',
    '--shell-bg-inspector': 'var(--bg-surface)',
    '--shell-border': 'var(--border-subtle)',
  };
}

export function applyShellToDocument(
  root: HTMLElement,
  settings: Pick<UserSettings, 'shellId' | 'shellPrefs' | 'customCssDisabled'>
): void {
  const shellId = normalizeShellId(settings.shellId);
  const prefs = normalizeShellPrefs(settings.shellPrefs);
  root.dataset.stableShell = shellId;
  root.dataset.shellRail = prefs.railCollapsed ? 'collapsed' : 'expanded';
  root.dataset.shellCast = prefs.chatCastOpen ? 'open' : 'closed';
  root.dataset.shellInspector = prefs.chatInspectorOpen ? 'open' : 'closed';
  root.dataset.shellDossier = prefs.charactersDossierOpen ? 'open' : 'closed';

  // Clean up removed legacy dataset attributes
  delete root.dataset.shellRoster;
  delete root.dataset.shellNotes;
  delete root.dataset.shellPortrait;

  if (settings.customCssDisabled) {
    root.dataset.cssPaused = 'true';
  } else {
    delete root.dataset.cssPaused;
  }

  const vars = computeShellCssVars(shellId, prefs);
  for (const [key, val] of Object.entries(vars)) {
    root.style.setProperty(key, val);
  }
}

export function getShellDefinition(id: ShellId): ShellDefinition {
  return SHELL_DEFINITIONS.find((s) => s.id === id) ?? SHELL_DEFINITIONS[0];
}

export interface ShellCssHookEntry {
  selector: string;
  role: string;
}

export const SHELL_CSS_HOOKS: ShellCssHookEntry[] = [
  { selector: '[data-stable-shell="outrider"]', role: 'Root selector for Outrider studio mode (use "stable" for classic)' },
  { selector: '[data-stable-region="nav"]', role: 'Outrider left workspace spine rail or classic top nav bar' },
  { selector: '[data-stable-region="header"]', role: 'Top session breadcrumb & quick-cast jump bar' },
  { selector: '[data-stable-region="stage"]', role: 'Primary active workspace viewport' },
  { selector: '[data-outrider-pane="roster"]', role: 'Characters master gallery & filter bar' },
  { selector: '[data-outrider-pane="dossier"]', role: 'Characters live right-hand dossier & thread launcher' },
  { selector: '[data-outrider-pane="chat-cast"]', role: 'Chat left collapsible cast, thread & bookmark drawer' },
  { selector: '[data-outrider-pane="chat-inspector"]', role: 'Chat right live token budget, lore & quick-switch inspector' },
  { selector: '[data-outrider-pane="system-nav"]', role: 'System sticky left section switcher rail' },
  { selector: '[data-outrider-pane="system-bento"]', role: 'System 2-column sampling parameter grid' },
  { selector: '[data-outrider-pane="provider-deck"]', role: 'Provider left switchboard & active profile column' },
  { selector: '[data-outrider-pane="lore-library"]', role: 'Lorebooks column 1 library tree & global settings' },
  { selector: '[data-outrider-pane="lore-index"]', role: 'Lorebooks column 2 searchable entry index' },
  { selector: '[data-outrider-pane="lore-editor"]', role: 'Lorebooks column 3 live entry or script editor' },
  { selector: '[data-outrider-pane="personas-rail"]', role: 'Personas left searchable wardrobe list' },
  { selector: '[data-outrider-pane="personas-editor"]', role: 'Personas right full-pane workbench editor' },
  { selector: '[data-outrider-pane="settings-rail"]', role: 'Settings left category navigation rail' },
  { selector: '[data-stable-region="chat-scroll"]', role: 'Active message stream scroll viewport' },
  { selector: '[data-stable-region="composer"]', role: 'Chat composer dock & send controls' },
  { selector: '[data-stable-region="modal"]', role: 'All dialog overlays (Customize, Chatbox Studio, Editors)' },
];

export const SHELL_CSS_VARS: Array<{ name: string; description: string }> = [
  { name: '--shell-rail-w', description: 'Outrider left workspace spine width (58px collapsed / 192px expanded)' },
  { name: '--shell-roster-w', description: 'Outrider chat cast & branch drawer width (default 252px)' },
  { name: '--shell-inspector-w', description: 'Outrider chat live context inspector width (default 292px)' },
  { name: '--shell-master-w', description: 'Master list rail width in Personas, Lorebooks & Provider (default 272px)' },
  { name: '--shell-dossier-w', description: 'Characters right live dossier spotlight width (default 348px)' },
  { name: '--shell-header-h', description: 'Top session breadcrumb bar height (default 44px)' },
  { name: '--shell-gap', description: 'Structural hairline seam between studio panes' },
  { name: '--shell-bg-rail', description: 'Surface background for rails and navigation spines' },
  { name: '--shell-bg-inspector', description: 'Surface background for inspectors and dossier panes' },
  { name: '--shell-border', description: 'Hairline divider color between panes' },
  { name: '--exp-measure', description: 'Chatbox Studio reading column max-width' },
  { name: '--exp-msg-gap', description: 'Chatbox Studio vertical spacing between messages' },
  { name: '--exp-radius', description: 'Chatbox Studio corner radius override' },
];

export const SHELL_CSS_STARTERS: Array<{ id: string; label: string; snippet: string }> = [
  {
    id: 'wide-outrider',
    label: 'Wider Outrider Studio',
    snippet: `:root[data-stable-shell="outrider"] {\n  --shell-rail-w: 212px;\n  --shell-dossier-w: 400px;\n  --shell-inspector-w: 340px;\n  --shell-master-w: 300px;\n}`,
  },
  {
    id: 'glass-breadcrumb',
    label: 'Translucent Session Bar',
    snippet: `[data-stable-shell="outrider"] [data-stable-region="header"] {\n  background: color-mix(in srgb, var(--bg-header) 80%, transparent);\n  backdrop-filter: blur(14px);\n}`,
  },
  {
    id: 'crisp-atlas',
    label: 'High-Contrast IDE Borders',
    snippet: `[data-stable-shell="outrider"] [data-outrider-pane] {\n  border-color: var(--border-strong);\n}`,
  },
  {
    id: 'flat-dossier',
    label: 'Seamless Flat Surface',
    snippet: `[data-stable-shell="outrider"] [data-outrider-pane="dossier"],\n[data-stable-shell="outrider"] [data-outrider-pane="chat-inspector"] {\n  background: var(--bg-app);\n}`,
  },
];
