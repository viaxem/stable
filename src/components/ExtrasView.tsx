import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  FlaskConical,
  PenTool,
  Plus,
  Regex,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  QuickReplyItem,
  RegexPlacement,
  RegexRule,
  UserSettings,
} from '../types/sable';
import { makeId } from '../core/chatTree';
import { applyRegexRules, isSafeRegexPattern } from '../core/prose';
import {
  CHAT_WINDOW_PRESETS,
  DEFAULT_CHAT_WINDOW_SIZE,
  normalizeChatWindowSize,
} from '../core/chatWindow';
import { SegmentedControl, SegmentedToggle } from './SegmentedToggle';

type ExtrasSection = 'features' | 'commands' | 'regex' | 'scratchpad';

const ExtrasWhiteboard = lazy(() =>
  import('./ExtrasWhiteboard').then((m) => ({ default: m.ExtrasWhiteboard }))
);

interface ExtrasViewProps {
  settings: UserSettings;
  onUpdateSettings: (next: UserSettings) => void;
  onNotify: (msg: string) => void;
  isOutrider?: boolean;
}

const PLACEMENT_OPTIONS: Array<{ id: RegexPlacement; label: string }> = [
  { id: 'user_input', label: 'User Input' },
  { id: 'ai_output', label: 'AI Output' },
  { id: 'prompt', label: 'Prompt Only' },
  { id: 'display', label: 'Display Only' },
];

const BUILTIN_COMMANDS = [
  { trigger: '*\\impersonate', desc: 'Draft the next reply from your active persona.' },
  { trigger: '*\\checkpoint [label]', desc: 'Pin a checkpoint marker on the latest message.' },
  { trigger: '*\\respawn', desc: 'Auto-fork timeline and rewind back to checkpoint.' },
  { trigger: '*\\continue', desc: 'Prompt the active character to keep writing.' },
  { trigger: '*\\summarize', desc: 'Update the chat Rolling Memory Summary via AI.' },
  { trigger: '*\\guide <hint>', desc: 'Queue a one-shot direction hint for the next reply.' },
  { trigger: '*\\track <Key: Value>', desc: 'Add or update an entry in the Scene State Tracker.' },
  { trigger: '*\\side <question>', desc: 'Ask the isolated OOC story assistant a question.' },
];

const PRESET_COMMANDS: Array<Omit<QuickReplyItem, 'id'>> = [
  {
    label: 'Nudge Scene',
    command: '*The air shifts slightly as the moment stretches on.*',
    autoSend: true,
  },
  {
    label: 'Time Skip',
    command: '*A quiet hour passes before either of them speaks again.*',
    autoSend: true,
  },
  {
    label: 'Whisper',
    command: '*leans in close and drops their voice to a whisper* ',
    autoSend: false,
  },
  {
    label: 'Scene Cut',
    command: '---\n*Later that evening...*\n',
    autoSend: false,
  },
];

function getCommandTrigger(item: QuickReplyItem): string {
  const raw = item.command.trim();
  const firstWord = raw.split(/\s+/)[0] ?? '';
  if (firstWord.startsWith('*\\')) return firstWord;
  const slug = item.label.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'custom';
  return `*\\${slug}`;
}

type FeatureToggleKey =
  | 'showFindButton'
  | 'showOocButton'
  | 'showCommandPaletteButton'
  | 'showGuidedBeatBar'
  | 'showSidebarButton'
  | 'showChatTreeTab'
  | 'showMemoryTab'
  | 'showTokensTab'
  | 'showCardGalleryButton'
  | 'showChatLorebookPanel'
  | 'showCompareSwipesButton'
  | 'showBubbleNames'
  | 'showTimestamps'
  | 'showMessageIds'
  | 'showGenStats'
  | 'autoScrollOnStream'
  | 'sendOnEnter'
  | 'compactChatMode'
  | 'colorfulEditing'
  | 'formatInMonospace'
  | 'stripOocTags'
  | 'italicizeActions'
  | 'stripSpeakerPrefix'
  | 'wrapCodeBlocks'
  | 'enableTts'
  | 'enableVoiceAndAudio'
  | 'forbidExternalMedia'
  | 'cacheExternalImagesOffline'
  | 'showBrandLogo'
  | 'hideNavLabels'
  | 'enableSwipeTabSwitch'
  | 'showExtrasScratchpad';

type FeatureControlItem =
  | {
      kind?: 'toggle';
      key: FeatureToggleKey;
      label: string;
      description: string;
      defaultOn: boolean;
    }
  | {
      kind: 'bubbleTools';
      key: 'bubbleToolsMode';
      label: string;
      description: string;
    }
  | {
      kind: 'number';
      key: 'autoSummarizeEvery';
      label: string;
      description: string;
    }
  | {
      kind: 'select';
      key: 'chatWindowSize';
      label: string;
      description: string;
    };

interface FeatureGroupSpec {
  title: string;
  items: FeatureControlItem[];
}

const FEATURE_GROUPS: FeatureGroupSpec[] = [
  {
    title: 'Chatbox & Input',
    items: [
      {
        key: 'showFindButton',
        label: 'Find button',
        description: 'Show the in-chat search icon and bar in the header.',
        defaultOn: true,
      },
      {
        key: 'showOocButton',
        label: 'OOC mode button',
        description: 'Show the out-of-character toggle in the chat header.',
        defaultOn: true,
      },
      {
        key: 'showCommandPaletteButton',
        label: 'Command palette button',
        description: 'Show the header quick-jump button (Ctrl+K still works).',
        defaultOn: true,
      },
      {
        key: 'showGuidedBeatBar',
        label: 'Guided beat bar',
        description: 'Show quick scene nudge, time skip, and reply chips above the composer.',
        defaultOn: false,
      },
      {
        key: 'autoScrollOnStream',
        label: 'Auto-scroll while streaming',
        description: 'Follow new tokens automatically; pauses if you scroll up to read.',
        defaultOn: true,
      },
      {
        key: 'sendOnEnter',
        label: 'Send on Enter key',
        description: 'Press Enter to send (Shift+Enter inserts a newline).',
        defaultOn: true,
      },
      {
        kind: 'number',
        key: 'autoSummarizeEvery',
        label: 'Auto-summarize interval (turns)',
        description: 'Automatically update Rolling Memory every N messages (0 disables).',
      },
      {
        kind: 'select',
        key: 'chatWindowSize',
        label: 'Visible messages per chat',
        description: 'Sliding render window around your viewport (20 up/down by default, or All).',
      },
    ],
  },
  {
    title: 'Sidebar',
    items: [
      {
        key: 'showSidebarButton',
        label: 'Sidebar button',
        description: 'Show the top-right sidebar icon (tapping avatar/title still opens sidebar).',
        defaultOn: true,
      },
      {
        key: 'showChatTreeTab',
        label: 'Chat Tree tab',
        description: 'Mount the branching timeline tree inside the chat sidebar.',
        defaultOn: true,
      },
      {
        key: 'showMemoryTab',
        label: 'Memory tab',
        description: 'Show Rolling Memory summary, scene tracker, and recall controls.',
        defaultOn: true,
      },
      {
        key: 'showTokensTab',
        label: 'Token Breakdown & counters',
        description: 'Show token counts, context meter readout, and breakdown tab.',
        defaultOn: true,
      },
      {
        key: 'showCardGalleryButton',
        label: 'Card Gallery button',
        description: 'Show the Gallery button on character info inside the sidebar.',
        defaultOn: true,
      },
      {
        key: 'showChatLorebookPanel',
        label: 'Lorebooks & Scripts panel',
        description: 'Show per-chat lorebook and script toggles inside Character Info.',
        defaultOn: true,
      },
    ],
  },
  {
    title: 'Messages & Bubbles',
    items: [
      {
        key: 'showBubbleNames',
        label: 'Chat bubble names',
        description: 'Display speaker names above chat bubbles.',
        defaultOn: true,
      },
      {
        kind: 'bubbleTools',
        key: 'bubbleToolsMode',
        label: 'Chat bubble tools',
        description: 'Default shows inline buttons. Gestures uses press-and-hold / right-click menu plus horizontal swipe to switch swipes.',
      },
      {
        key: 'showCompareSwipesButton',
        label: 'Compare swipes button',
        description: 'Show the side-by-side swipe comparison icon on assistant replies.',
        defaultOn: true,
      },
      {
        key: 'showTimestamps',
        label: 'Message timestamps',
        description: 'Display send time beside speaker names.',
        defaultOn: false,
      },
      {
        key: 'showMessageIds',
        label: 'Message IDs',
        description: 'Display numeric index badges (#0, #1, …) on each turn.',
        defaultOn: false,
      },
      {
        key: 'showGenStats',
        label: 'Generation stats',
        description: 'Display tok/s, token count, and TTFT micro-line on AI replies.',
        defaultOn: false,
      },
      {
        key: 'compactChatMode',
        label: 'Compact spacing',
        description: 'Tighten vertical spacing between turns for dense reading.',
        defaultOn: false,
      },
    ],
  },
  {
    title: 'Text & Formatting',
    items: [
      {
        key: 'colorfulEditing',
        label: 'Colorful message editing',
        description: 'Highlight quotes, actions, bold, and code while editing raw text.',
        defaultOn: true,
      },
      {
        key: 'italicizeActions',
        label: 'Italicize *asterisk* actions',
        description: 'Render *action text* wrapped in asterisks using italic styling.',
        defaultOn: true,
      },
      {
        key: 'stripSpeakerPrefix',
        label: 'Strip "{char}:" speaker prefix',
        description: 'Automatically strip leading "Name:" or "{char}:" prefixes from AI replies.',
        defaultOn: true,
      },
      {
        key: 'stripOocTags',
        label: 'Hide <...> and ~~~...~~~ tags',
        description: 'Hide <ooc: ...>, <thinking>, and ~~~hidden~~~ blocks from visible prose.',
        defaultOn: true,
      },
      {
        key: 'wrapCodeBlocks',
        label: 'Wrap long code blocks',
        description: 'Soft-wrap fenced code blocks inside chat so they do not scroll sideways.',
        defaultOn: true,
      },
      {
        key: 'formatInMonospace',
        label: 'Format inside monospace',
        description: 'Parse *italics*, **bold**, and "quotes" inside inline and fenced code blocks.',
        defaultOn: false,
      },
    ],
  },
  {
    title: 'Audio & Media',
    items: [
      {
        key: 'enableVoiceAndAudio',
        label: 'Voice dictation (mic)',
        description: 'Show the microphone button inside the chat composer.',
        defaultOn: false,
      },
      {
        key: 'enableTts',
        label: 'Read-Aloud (TTS)',
        description: 'Show speak/stop buttons on messages.',
        defaultOn: false,
      },
      {
        key: 'forbidExternalMedia',
        label: 'Forbid external media',
        description: 'Block external images, GIFs, and videos in messages and Creator Notes.',
        defaultOn: true,
      },
      {
        key: 'cacheExternalImagesOffline',
        label: 'Cache viewed external images offline',
        description: 'Keep viewed external images in a bounded LRU offline cache when allowed.',
        defaultOn: false,
      },
    ],
  },
  {
    title: 'Workspace',
    items: [
      {
        key: 'showBrandLogo',
        label: 'Stable emblem in header',
        description: 'Display the minimalist horse-head logo beside the app title.',
        defaultOn: true,
      },
      {
        key: 'hideNavLabels',
        label: 'Icon-only navigation bar',
        description: 'Hide text labels on top bar tabs while keeping tooltips and accessible labels.',
        defaultOn: false,
      },
      {
        key: 'enableSwipeTabSwitch',
        label: 'Swipe empty space to switch tabs',
        description: 'Allow horizontal swipe gestures on top-level screens.',
        defaultOn: false,
      },
      {
        key: 'showExtrasScratchpad',
        label: 'Scratchpad canvas (beta)',
        description: 'Enable the lazy-loaded infinite whiteboard inside Extras and chat menu.',
        defaultOn: false,
      },
    ],
  },
];

const ALL_TOGGLE_ITEMS = FEATURE_GROUPS.flatMap((g) =>
  g.items.filter(
    (item): item is Extract<FeatureControlItem, { kind?: 'toggle' }> =>
      !item.kind || item.kind === 'toggle'
  )
);

const MINIMAL_RP_OFF_KEYS: FeatureToggleKey[] = [
  'showFindButton',
  'showOocButton',
  'showCommandPaletteButton',
  'showGuidedBeatBar',
  'showChatTreeTab',
  'showMemoryTab',
  'showTokensTab',
  'showCardGalleryButton',
  'showChatLorebookPanel',
  'showCompareSwipesButton',
  'showTimestamps',
  'showMessageIds',
  'showGenStats',
  'enableTts',
  'enableVoiceAndAudio',
  'showExtrasScratchpad',
];

function isFeatureEnabled(
  settings: UserSettings,
  key: FeatureToggleKey,
  defaultOn: boolean
): boolean {
  const val = settings[key];
  return typeof val === 'boolean' ? val : defaultOn;
}

export const ExtrasView: React.FC<ExtrasViewProps> = ({
  settings,
  onUpdateSettings,
  onNotify,
  isOutrider = false,
}) => {
  const [section, setSection] = useState<ExtrasSection>('features');

  useEffect(() => {
    if (section === 'scratchpad' && !settings.showExtrasScratchpad) {
      setSection('features');
    }
  }, [section, settings.showExtrasScratchpad]);

  // Custom *\ command creator state
  const [cmdLabel, setCmdLabel] = useState('');
  const [cmdBody, setCmdBody] = useState('');
  const [cmdAutoSend, setCmdAutoSend] = useState(true);

  // Regex rule state
  const [rxName, setRxName] = useState('');
  const [rxPattern, setRxPattern] = useState('');
  const [rxFlags, setRxFlags] = useState('gi');
  const [rxReplacement, setRxReplacement] = useState('');
  const [rxPlacements, setRxPlacements] = useState<RegexPlacement[]>(['display']);

  // Live Regex Tester state
  const [rxTestInput, setRxTestInput] = useState(
    'OOC: quick check\n*smiles faintly* "Glad you made it back."'
  );
  const [rxTestPlacement, setRxTestPlacement] = useState<RegexPlacement>('display');

  const customCommands = settings.quickReplies ?? [];
  const regexRules = settings.regexRules ?? [];

  const handleAddCommand = () => {
    const label = cmdLabel.trim();
    const command = cmdBody.trim();
    if (!label || !command) return;
    const item: QuickReplyItem = {
      id: makeId('qr'),
      label,
      command,
      autoSend: cmdAutoSend,
    };
    onUpdateSettings({
      ...settings,
      quickReplies: [...customCommands, item],
    });
    setCmdLabel('');
    setCmdBody('');
    onNotify(`Added ${getCommandTrigger(item)}`);
  };

  const handleInstallStarterCommands = () => {
    const existing = new Set(customCommands.map((q) => q.label.toLowerCase()));
    const toAdd = PRESET_COMMANDS.filter((p) => !existing.has(p.label.toLowerCase())).map((p) => ({
      ...p,
      id: makeId('qr'),
    }));
    if (toAdd.length === 0) {
      onNotify('Starter commands already installed.');
      return;
    }
    onUpdateSettings({
      ...settings,
      quickReplies: [...customCommands, ...toAdd],
    });
    onNotify(`Added ${toAdd.length} custom *\\ commands`);
  };

  const handleDeleteCommand = (id: string) => {
    onUpdateSettings({
      ...settings,
      quickReplies: customCommands.filter((q) => q.id !== id),
    });
  };

  const rxSafe = !rxPattern.trim() || isSafeRegexPattern(rxPattern);

  const handleAddRegexRule = () => {
    const pattern = rxPattern.trim();
    if (!pattern) return;
    if (!isSafeRegexPattern(pattern)) {
      onNotify('Pattern rejected: unsafe or overly complex regex.');
      return;
    }
    const cleanFlags = rxFlags.replace(/[^gimsuy]/g, '') || 'gi';
    try {
      new RegExp(pattern, cleanFlags);
    } catch {
      onNotify('Invalid regular expression syntax.');
      return;
    }
    const rule: RegexRule = {
      id: makeId('rx'),
      name: rxName.trim() || pattern.slice(0, 24),
      pattern,
      flags: cleanFlags,
      replacement: rxReplacement,
      placements: rxPlacements.length > 0 ? rxPlacements : ['display'],
      enabled: true,
    };
    onUpdateSettings({
      ...settings,
      regexRules: [...regexRules, rule],
    });
    setRxName('');
    setRxPattern('');
    setRxReplacement('');
    onNotify(`Added regex rule "${rule.name}"`);
  };

  const toggleRxPlacement = (placement: RegexPlacement) => {
    setRxPlacements((prev) =>
      prev.includes(placement) ? prev.filter((p) => p !== placement) : [...prev, placement]
    );
  };

  const handleToggleRulePlacement = (ruleId: string, placement: RegexPlacement) => {
    onUpdateSettings({
      ...settings,
      regexRules: regexRules.map((r) => {
        if (r.id !== ruleId) return r;
        const has = r.placements.includes(placement);
        const next = has ? r.placements.filter((p) => p !== placement) : [...r.placements, placement];
        return { ...r, placements: next.length > 0 ? next : [placement] };
      }),
    });
  };

  const liveTestPreview = useMemo(() => {
    const activeRules = [...regexRules];
    const draftPattern = rxPattern.trim();
    let draftError: string | null = null;
    if (draftPattern) {
      if (!rxSafe) {
        draftError = 'Draft pattern blocked by ReDoS guard';
      } else {
        try {
          const cleanFlags = rxFlags.replace(/[^gimsuy]/g, '') || 'gi';
          new RegExp(draftPattern, cleanFlags);
          activeRules.push({
            id: '__draft__',
            name: 'Draft',
            pattern: draftPattern,
            flags: cleanFlags,
            replacement: rxReplacement,
            placements: rxPlacements.length > 0 ? rxPlacements : ['display'],
            enabled: true,
          });
        } catch {
          draftError = 'Draft regex syntax error';
        }
      }
    }
    return {
      output: applyRegexRules(rxTestInput, activeRules, rxTestPlacement),
      draftError,
    };
  }, [regexRules, rxPattern, rxFlags, rxReplacement, rxPlacements, rxSafe, rxTestInput, rxTestPlacement]);

  const sections: Array<{ id: ExtrasSection; label: string; icon: React.ReactNode }> = [
    { id: 'features', label: 'Features', icon: <SlidersHorizontal className="w-3.5 h-3.5" /> },
    { id: 'commands', label: '*\\ Commands', icon: <Terminal className="w-3.5 h-3.5" /> },
    { id: 'regex', label: 'Regex & Tester', icon: <Regex className="w-3.5 h-3.5" /> },
    ...(settings.showExtrasScratchpad
      ? [{ id: 'scratchpad' as const, label: 'Scratchpad (beta)', icon: <PenTool className="w-3.5 h-3.5" /> }]
      : []),
  ];

  const enabledFeatureCount = ALL_TOGGLE_ITEMS.filter((item) =>
    isFeatureEnabled(settings, item.key, item.defaultOn)
  ).length;

  const handleToggleFeature = (key: FeatureToggleKey, nextVal: boolean) => {
    onUpdateSettings({
      ...settings,
      [key]: nextVal,
    });
  };

  const handleMinimalRpPreset = () => {
    const patch: Partial<UserSettings> = {};
    for (const key of MINIMAL_RP_OFF_KEYS) {
      patch[key] = false;
    }
    onUpdateSettings({ ...settings, ...patch });
    onNotify('Minimal RP mode enabled — unused chrome unmounted');
  };

  const handleRestoreDefaults = () => {
    const patch: Partial<UserSettings> = {
      bubbleToolsMode: 'default',
      autoSummarizeEvery: 0,
      chatWindowSize: DEFAULT_CHAT_WINDOW_SIZE,
    };
    for (const item of ALL_TOGGLE_ITEMS) {
      patch[item.key] = item.defaultOn;
    }
    onUpdateSettings({ ...settings, ...patch });
    onNotify('Restored default feature visibility');
  };

  return (
    <div
      className={`stable-view stable-view-extras flex-1 min-h-0 bg-[var(--bg-app)] ${
        isOutrider
          ? 'flex flex-col md:flex-row overflow-hidden'
          : 'overflow-y-auto px-4 sm:px-6 py-4'
      }`}
    >
      {isOutrider && (
        <aside
          data-outrider-pane="extras-rail"
          aria-label="Extras sections"
          className="shrink-0 border-b md:border-b-0 md:border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] md:w-60 flex flex-col"
        >
          <div className="hidden md:flex items-center gap-2 px-4 py-3.5 border-b border-[var(--border-subtle)]">
            <Sparkles className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <div className="min-w-0">
              <div className="font-display text-sm font-semibold text-[var(--text-primary)] truncate">
                Extras Lab
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                {enabledFeatureCount}/{ALL_TOGGLE_ITEMS.length} modules active
              </div>
            </div>
          </div>
          <nav
            role="tablist"
            aria-label="Extras sections"
            className="flex md:flex-col gap-1 overflow-x-auto px-3 py-2.5 md:p-3 flex-1"
          >
            {sections.map((s) => {
              const active = section === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSection(s.id)}
                  className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors min-h-[38px] border ${
                    active
                      ? 'bg-[var(--bg-active)] text-[var(--text-primary)] border-[var(--accent)]/60'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border-transparent'
                  }`}
                >
                  <span className={active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}>
                    {s.icon}
                  </span>
                  <span>{s.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>
      )}

      <div
        className={
          isOutrider
            ? 'flex-1 min-w-0 min-h-0 overflow-y-auto px-4 sm:px-6 lg:px-8 py-5'
            : ''
        }
      >
        <div className={isOutrider ? 'max-w-5xl mx-auto space-y-5 pb-12' : 'max-w-4xl mx-auto space-y-5 pb-10'}>
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
            <div className="flex items-center gap-2">
              {!isOutrider && <Sparkles className="w-4 h-4 text-[var(--accent)]" />}
              <div>
                <h1 className="font-display text-xl font-semibold text-[var(--text-primary)]">
                  {isOutrider
                    ? sections.find((s) => s.id === section)?.label ?? 'Extras'
                    : 'Extras'}
                </h1>
                <p className="text-xs text-[var(--text-muted)]">
                  Toggle optional RP chrome (disabled features unmount completely), custom{' '}
                  <code className="font-mono text-[var(--accent)]">*\</code> commands, and regex rules.
                </p>
              </div>
            </div>
          </div>

          {/* Sub-navigation (Stable default only — Outrider uses left rail) */}
          {!isOutrider && (
            <div
              role="tablist"
              aria-label="Extras sections"
              className="flex items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] pb-2"
            >
              {sections.map((s) => {
                const active = section === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSection(s.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors min-h-[36px] ${
                      active
                        ? 'bg-[var(--bg-active)] text-[var(--text-primary)] border border-[var(--accent)]/60'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent'
                    }`}
                  >
                    {s.icon}
                    <span>{s.label}</span>
                  </button>
                );
              })}
            </div>
          )}

        {/* Features Hub */}
        {section === 'features' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Active modules: {enabledFeatureCount} / {ALL_TOGGLE_ITEMS.length}
                </div>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  Turn off anything you don&apos;t use to strip clutter and unmount its UI from the DOM.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="extras-preset-minimal-rp"
                  onClick={handleMinimalRpPreset}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                >
                  Minimal RP
                </button>
                <button
                  type="button"
                  data-testid="extras-preset-defaults"
                  onClick={handleRestoreDefaults}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                >
                  Defaults
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {FEATURE_GROUPS.map((group) => (
                <section
                  key={group.title}
                  aria-label={`${group.title} features`}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2.5"
                >
                  <h2 className="font-display text-xs font-semibold uppercase tracking-wide text-[var(--accent)]">
                    {group.title}
                  </h2>
                  <div className="divide-y divide-[var(--border-subtle)]/70">
                    {group.items.map((item) => {
                      if (item.kind === 'bubbleTools') {
                        return (
                          <div
                            key={item.key}
                            className="py-2.5 first:pt-1 last:pb-0 flex items-start justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-[var(--text-primary)]">
                                {item.label}
                              </div>
                              <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                                {item.description}
                              </p>
                            </div>
                            <SegmentedControl<'default' | 'gestures'>
                              value={settings.bubbleToolsMode === 'gestures' ? 'gestures' : 'default'}
                              options={[
                                { value: 'default', label: 'Default' },
                                { value: 'gestures', label: 'Gestures' },
                              ]}
                              onChange={(mode) =>
                                onUpdateSettings({ ...settings, bubbleToolsMode: mode })
                              }
                              ariaLabel={item.label}
                            />
                          </div>
                        );
                      }
                      if (item.kind === 'number') {
                        return (
                          <div
                            key={item.key}
                            className="py-2.5 first:pt-1 last:pb-0 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-[var(--text-primary)]">
                                {item.label}
                              </div>
                              <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                                {item.description}
                              </p>
                            </div>
                            <input
                              type="number"
                              min={0}
                              max={200}
                              aria-label={item.label}
                              value={settings.autoSummarizeEvery ?? 0}
                              onChange={(e) =>
                                onUpdateSettings({
                                  ...settings,
                                  autoSummarizeEvery: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className="w-16 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)] shrink-0 focus:border-[var(--accent)] focus:outline-none"
                            />
                          </div>
                        );
                      }
                      if (item.kind === 'select') {
                        return (
                          <div
                            key={item.key}
                            className="py-2.5 first:pt-1 last:pb-0 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-[var(--text-primary)]">
                                {item.label}
                              </div>
                              <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                                {item.description}
                              </p>
                            </div>
                            <select
                              aria-label={item.label}
                              value={String(normalizeChatWindowSize(settings.chatWindowSize ?? DEFAULT_CHAT_WINDOW_SIZE))}
                              onChange={(e) =>
                                onUpdateSettings({
                                  ...settings,
                                  chatWindowSize: normalizeChatWindowSize(e.target.value),
                                })
                              }
                              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)] shrink-0 focus:border-[var(--accent)] focus:outline-none"
                            >
                              {CHAT_WINDOW_PRESETS.map((opt) => (
                                <option key={opt.value} value={String(opt.value)}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      }
                      const on = isFeatureEnabled(settings, item.key, item.defaultOn);
                      return (
                        <div
                          key={item.key}
                          className="py-2.5 first:pt-1 last:pb-0 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-[var(--text-primary)]">
                              {item.label}
                            </div>
                            <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                              {item.description}
                            </p>
                          </div>
                          <SegmentedToggle
                            checked={on}
                            onChange={(checked) => handleToggleFeature(item.key, checked)}
                            ariaLabel={item.label}
                          />
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          </div>
        )}

        {/* Custom *\ Commands */}
        {section === 'commands' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Built-in Composer Commands
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {BUILTIN_COMMANDS.map((cmd) => (
                  <div
                    key={cmd.trigger}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 flex flex-col gap-0.5"
                  >
                    <code className="font-mono text-[11px] font-semibold text-[var(--accent)]">
                      {cmd.trigger}
                    </code>
                    <span className="text-[11px] text-[var(--text-muted)]">{cmd.desc}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                    Create Custom <code className="font-mono text-[var(--accent)]">*\</code> Commands
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    Type <code className="font-mono text-[var(--text-primary)]">*\</code> in the
                    chat composer to trigger any custom command below.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleInstallStarterCommands}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                >
                  Add Starters
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={cmdLabel}
                  onChange={(e) => setCmdLabel(e.target.value)}
                  placeholder="Label (e.g. Look Around)"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                <input
                  type="text"
                  value={cmdBody}
                  onChange={(e) => setCmdBody(e.target.value)}
                  placeholder="Text, macro ({{user}}, {{char}}), or *\action"
                  className="sm:col-span-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs font-mono text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <span>Send immediately when selected</span>
                  <SegmentedToggle
                    checked={cmdAutoSend}
                    onChange={setCmdAutoSend}
                    ariaLabel="Send immediately when selected"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddCommand}
                  disabled={!cmdLabel.trim() || !cmdBody.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] disabled:opacity-40"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Command
                </button>
              </div>
            </div>

            {customCommands.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] text-center py-6">
                No custom commands yet. Add one above or click Add Starters.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                {customCommands.map((qr) => (
                  <div key={qr.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="font-mono text-[11px] font-semibold text-[var(--accent)]">
                          {getCommandTrigger(qr)}
                        </code>
                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                          {qr.label}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              ...settings,
                              quickReplies: customCommands.map((c) =>
                                c.id === qr.id ? { ...c, autoSend: !c.autoSend } : c
                              ),
                            })
                          }
                          className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                        >
                          {qr.autoSend ? 'auto-send' : 'insert draft'}
                        </button>
                      </div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                        {qr.command}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteCommand(qr.id)}
                      aria-label={`Delete command ${qr.label}`}
                      className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--danger)]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Regex Rules & Live Tester */}
        {section === 'regex' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Regex Extensions
                </h2>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  ReDoS-guarded find &amp; replace rules applied to input, output, prompt, or display only.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  type="text"
                  value={rxName}
                  onChange={(e) => setRxName(e.target.value)}
                  placeholder="Rule name"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)]"
                />
                <input
                  type="text"
                  value={rxPattern}
                  onChange={(e) => setRxPattern(e.target.value)}
                  placeholder="Pattern (e.g. \\bOOC:\\s*)"
                  className={`sm:col-span-2 rounded-lg border bg-[var(--bg-input)] px-3 py-2 text-xs font-mono text-[var(--text-primary)] placeholder-[var(--text-muted)] ${
                    rxSafe ? 'border-[var(--border-subtle)]' : 'border-[var(--danger)]'
                  }`}
                />
                <input
                  type="text"
                  value={rxFlags}
                  onChange={(e) => setRxFlags(e.target.value)}
                  placeholder="gi"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs font-mono text-[var(--text-primary)]"
                />
              </div>

              <input
                type="text"
                value={rxReplacement}
                onChange={(e) => setRxReplacement(e.target.value)}
                placeholder="Replacement text (leave blank to strip matches)"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs font-mono text-[var(--text-primary)] placeholder-[var(--text-muted)]"
              />

              {!rxSafe && (
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--danger)]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Nested quantifiers or long patterns are blocked to prevent UI freezes.</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  {PLACEMENT_OPTIONS.map((opt) => (
                    <label
                      key={opt.id}
                      className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer"
                    >
                      <SegmentedToggle
                        ariaLabel={`Placement ${opt.label}`}
                        checked={rxPlacements.includes(opt.id)}
                        onChange={() => toggleRxPlacement(opt.id)}
                      />
                      {opt.label}
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleAddRegexRule}
                  disabled={!rxPattern.trim() || !rxSafe}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] disabled:opacity-40"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Rule
                </button>
              </div>
            </div>

            {regexRules.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] text-center py-4">
                No regex rules yet.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                {regexRules.map((rule) => (
                  <div key={rule.id} className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <SegmentedToggle
                          checked={rule.enabled}
                          onChange={(checked) =>
                            onUpdateSettings({
                              ...settings,
                              regexRules: regexRules.map((r) =>
                                r.id === rule.id ? { ...r, enabled: checked } : r
                              ),
                            })
                          }
                          ariaLabel={`Enable regex rule ${rule.name}`}
                        />
                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                          {rule.name}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings({
                            ...settings,
                            regexRules: regexRules.filter((r) => r.id !== rule.id),
                          })
                        }
                        aria-label={`Delete regex rule ${rule.name}`}
                        className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                      /{rule.pattern}/{rule.flags} → &ldquo;{rule.replacement}&rdquo;
                    </div>
                    <div className="flex flex-wrap gap-3">
                      {PLACEMENT_OPTIONS.map((opt) => (
                        <label
                          key={opt.id}
                          className="inline-flex items-center gap-1 text-[10px] text-[var(--text-secondary)] cursor-pointer"
                        >
                          <SegmentedToggle
                            ariaLabel={`Rule placement ${opt.label}`}
                            checked={rule.placements.includes(opt.id)}
                            onChange={() => handleToggleRulePlacement(rule.id, opt.id)}
                          />
                          {opt.label}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Live Regex Tester */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <FlaskConical className="w-4 h-4 text-[var(--accent)]" />
                  <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                    Live Regex Tester
                  </h3>
                </div>
                <select
                  aria-label="Test placement"
                  value={rxTestPlacement}
                  onChange={(e) => setRxTestPlacement(e.target.value as RegexPlacement)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1 text-[11px] text-[var(--text-primary)]"
                >
                  {PLACEMENT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      Simulate: {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              {liveTestPreview.draftError && (
                <div className="text-[11px] text-[var(--danger)]">{liveTestPreview.draftError}</div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                    Sample Input
                  </label>
                  <textarea
                    rows={4}
                    value={rxTestInput}
                    onChange={(e) => setRxTestInput(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 text-xs font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                    Transformed Output
                  </label>
                  <pre className="min-h-[96px] max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 text-xs font-mono text-[var(--text-secondary)]">
                    {liveTestPreview.output}
                  </pre>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Infinite Whiteboard Scratchpad (lazy-loaded) */}
        {section === 'scratchpad' && settings.showExtrasScratchpad && (
          <Suspense
            fallback={
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center text-xs text-[var(--text-muted)]">
                Loading scratchpad canvas...
              </div>
            }
          >
            <ExtrasWhiteboard onNotify={onNotify} />
          </Suspense>
        )}

        </div>
      </div>
    </div>
  );
};
