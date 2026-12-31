import type { ShellId, ShellPrefs, ShellSplitView, UserSettings } from '../types/stable';

export interface ShellDefinition {
  id: ShellId;
  label: string;
  tagline: string;
  summary: string;
  meta: string;
  flagship?: boolean;
  isDefault?: boolean;
}

export const DEFAULT_SHELL_PREFS: ShellPrefs = {
  rosterOpen: true,
  railCollapsed: false,
  inspectorOpen: true,
  splitRatio: 44,
  splitPaneView: 'characters',
  arenaPortraitVisible: true,
  almanacNotesOpen: true,
};

export const SHELL_DEFINITIONS: ShellDefinition[] = [
  {
    id: 'stable',
    label: 'Stable',
    tagline: 'Default Studio',
    summary: 'Classic single-screen top navigation with full viewport focus on the active tab.',
    meta: 'Top bar · Single view',
    isDefault: true,
  },
  {
    id: 'farrier',
    label: 'Farrier',
    tagline: 'Studio Workbench',
    summary: 'Left workspace rail, live searchable character & thread roster, and toggleable context inspector.',
    meta: '3-pane · Live roster · Inspector',
    flagship: true,
  },
  {
    id: 'arena',
    label: 'Arena',
    tagline: 'Cinema Stage',
    summary: 'Side portrait stage, airy spotlight reading column, and a translucent floating bottom dock.',
    meta: 'Portrait rail · Floating dock',
  },
  {
    id: 'almanac',
    label: 'Almanac',
    tagline: 'Editorial Salon',
    summary: 'Quiet masthead header, 65–72ch book-page canvas, and an asymmetric margin-notes column.',
    meta: 'Masthead · Margin notes',
  },
  {
    id: 'bridle',
    label: 'Bridle',
    tagline: 'Command Deck',
    summary: 'Ultra-thin single-line command strip built for keyboard navigation and maximum vertical space.',
    meta: 'Minimal chrome · Keyboard-first',
  },
  {
    id: 'double-stall',
    label: 'Double Stall',
    tagline: 'Split Theater',
    summary: 'Side-by-side studio with a draggable divider: browse library or lore while chatting live.',
    meta: 'Dual pane · Resizable split',
  },
];

const VALID_SHELL_IDS = new Set<ShellId>([
  'stable',
  'farrier',
  'arena',
  'almanac',
  'bridle',
  'double-stall',
]);

const VALID_SPLIT_VIEWS = new Set<ShellSplitView>([
  'characters',
  'personas',
  'lorebooks',
  'api',
  'system',
  'settings',
]);

export function normalizeShellId(v: unknown): ShellId {
  return typeof v === 'string' && VALID_SHELL_IDS.has(v as ShellId)
    ? (v as ShellId)
    : 'stable';
}

export function normalizeShellPrefs(raw: unknown): ShellPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SHELL_PREFS };
  }
  const obj = raw as Record<string, unknown>;
  const rawRatio = typeof obj.splitRatio === 'number' && Number.isFinite(obj.splitRatio)
    ? obj.splitRatio
    : DEFAULT_SHELL_PREFS.splitRatio;
  const splitPaneView =
    typeof obj.splitPaneView === 'string' && VALID_SPLIT_VIEWS.has(obj.splitPaneView as ShellSplitView)
      ? (obj.splitPaneView as ShellSplitView)
      : DEFAULT_SHELL_PREFS.splitPaneView;
  return {
    rosterOpen: obj.rosterOpen !== false,
    railCollapsed: Boolean(obj.railCollapsed),
    inspectorOpen: obj.inspectorOpen !== false,
    splitRatio: Math.max(25, Math.min(75, Math.round(rawRatio))),
    splitPaneView,
    arenaPortraitVisible: obj.arenaPortraitVisible !== false,
    almanacNotesOpen: obj.almanacNotesOpen !== false,
  };
}

export function computeShellCssVars(
  shellId: ShellId,
  prefs: ShellPrefs
): Record<string, string> {
  const vars: Record<string, string> = {
    '--shell-rail-w': prefs.railCollapsed ? '56px' : '176px',
    '--shell-roster-w': prefs.rosterOpen ? '252px' : '0px',
    '--shell-inspector-w': prefs.inspectorOpen ? '284px' : '0px',
    '--shell-header-h': shellId === 'bridle' ? '36px' : shellId === 'almanac' ? '52px' : '44px',
    '--shell-dock-h': '56px',
    '--shell-split-ratio': `${prefs.splitRatio}%`,
    '--shell-gap': shellId === 'bridle' ? '0px' : '1px',
    '--shell-bg-rail': 'var(--bg-header)',
    '--shell-bg-inspector': 'var(--bg-surface)',
    '--shell-border': 'var(--border-subtle)',
  };
  return vars;
}

export function applyShellToDocument(
  root: HTMLElement,
  settings: Pick<UserSettings, 'shellId' | 'shellPrefs' | 'customCssDisabled'>
): void {
  const shellId = normalizeShellId(settings.shellId);
  const prefs = normalizeShellPrefs(settings.shellPrefs);
  root.dataset.stableShell = shellId;
  root.dataset.shellRail = prefs.railCollapsed ? 'collapsed' : 'expanded';
  root.dataset.shellRoster = prefs.rosterOpen ? 'open' : 'closed';
  root.dataset.shellInspector = prefs.inspectorOpen ? 'open' : 'closed';
  root.dataset.shellNotes = prefs.almanacNotesOpen ? 'open' : 'closed';
  root.dataset.shellPortrait = prefs.arenaPortraitVisible ? 'open' : 'closed';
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
  { selector: '[data-stable-shell="farrier"]', role: 'Root shell selector (stable, farrier, arena, almanac, bridle, double-stall)' },
  { selector: '[data-stable-region="header"]', role: 'Top header bar, breadcrumb strip, or Almanac masthead' },
  { selector: '[data-stable-region="nav"]', role: 'Primary navigation tabs, Farrier rail, or Arena floating dock' },
  { selector: '[data-stable-region="roster"]', role: 'Farrier live searchable character & thread sidebar' },
  { selector: '[data-stable-region="stage"]', role: 'Central active view canvas' },
  { selector: '[data-stable-region="inspector"]', role: 'Farrier right live context, persona, lore & token panel' },
  { selector: '[data-stable-region="portrait-rail"]', role: 'Arena left theatrical speaker portrait stage' },
  { selector: '[data-stable-region="margin-notes"]', role: 'Almanac right-hand literary margin notes column' },
  { selector: '[data-stable-region="split-pane"]', role: 'Double Stall left companion pane & resize divider' },
  { selector: '[data-stable-region="chat-header"]', role: 'Active chat header bar & Chatbox Studio trigger' },
  { selector: '[data-stable-region="chat-scroll"]', role: 'Message stream viewport' },
  { selector: '[data-stable-region="composer"]', role: 'Message composer dock & send controls' },
  { selector: '[data-stable-region="modal"]', role: 'All dialog overlays (Customize, Chatbox Studio, Editors)' },
];

export const SHELL_CSS_VARS: Array<{ name: string; description: string }> = [
  { name: '--shell-rail-w', description: 'Farrier left navigation rail width (56px collapsed / 176px expanded)' },
  { name: '--shell-roster-w', description: 'Farrier live character & thread roster width (default 252px)' },
  { name: '--shell-inspector-w', description: 'Farrier right context inspector width (default 284px)' },
  { name: '--shell-header-h', description: 'Top header / command strip / masthead height' },
  { name: '--shell-dock-h', description: 'Arena floating bottom navigation dock height' },
  { name: '--shell-split-ratio', description: 'Double Stall companion pane percentage (25%–75%)' },
  { name: '--shell-bg-rail', description: 'Surface color for rails, docks, and companion sidebars' },
  { name: '--shell-bg-inspector', description: 'Surface color for inspector and margin-notes columns' },
  { name: '--shell-border', description: 'Hairline divider color between shell panes' },
  { name: '--exp-measure', description: 'Chatbox Studio reading column max-width' },
  { name: '--exp-msg-gap', description: 'Chatbox Studio vertical spacing between messages' },
  { name: '--exp-radius', description: 'Chatbox Studio corner radius override' },
];

export const SHELL_CSS_STARTERS: Array<{ id: string; label: string; snippet: string }> = [
  {
    id: 'wide-workbench',
    label: 'Wide Farrier Panes',
    snippet: `:root[data-stable-shell="farrier"] {\n  --shell-roster-w: 300px;\n  --shell-inspector-w: 340px;\n}`,
  },
  {
    id: 'floating-arena',
    label: 'Glass Arena Dock',
    snippet: `[data-stable-shell="arena"] [data-stable-region="nav"] {\n  backdrop-filter: blur(18px) saturate(1.4);\n  border-radius: 9999px;\n  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.32);\n}`,
  },
  {
    id: 'hairline-chrome',
    label: 'Ultra-Crisp Flat Chrome',
    snippet: `[data-stable-region="header"],\n[data-stable-region="roster"],\n[data-stable-region="inspector"] {\n  background: var(--bg-app);\n  border-color: var(--border-strong);\n}`,
  },
  {
    id: 'editorial-serif',
    label: 'Almanac Book Focus',
    snippet: `[data-stable-shell="almanac"] [data-stable-region="chat-scroll"] {\n  font-family: Georgia, "Times New Roman", serif;\n  letter-spacing: 0.005em;\n}`,
  },
];
