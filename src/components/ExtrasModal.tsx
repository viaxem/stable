import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  PenTool,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type { QuickReplyItem, UserSettings } from '../types/stable';
import { makeId } from '../core/chatTree';
import { SegmentedToggle } from './SegmentedToggle';
import { BetaLabel } from './BetaLabel';

type ExtrasModalSection = 'features' | 'commands' | 'scratchpad';

const ExtrasWhiteboard = lazy(() =>
  import('./ExtrasWhiteboard').then((m) => ({ default: m.ExtrasWhiteboard }))
);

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

type ExtraToggleKey =
  | 'showFindButton'
  | 'showOocButton'
  | 'showGuidedBeatBar'
  | 'autoScrollOnStream'
  | 'sendOnEnter'
  | 'colorfulEditing'
  | 'italicizeActions'
  | 'stripSpeakerPrefix'
  | 'stripOocTags'
  | 'wrapCodeBlocks'
  | 'formatInMonospace'
  | 'forbidExternalMedia'
  | 'showBrandLogo'
  | 'hideNavLabels'
  | 'enableSwipeTabSwitch'
  | 'showExtrasScratchpad';

interface ExtraToggleSpec {
  key: ExtraToggleKey;
  label: string;
  description: string;
  defaultOn: boolean;
  beta?: boolean;
}

const EXTRA_GROUPS: Array<{ title: string; items: ExtraToggleSpec[] }> = [
  {
    title: 'Chatbox & Input',
    items: [
      {
        key: 'showFindButton',
        label: 'Find button',
        description: 'Show the magnifying glass icon in the chat header (Ctrl+F always works).',
        defaultOn: true,
      },
      {
        key: 'showOocButton',
        label: 'OOC mode button',
        description: 'Show the out-of-character toggle in the chat header.',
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
    title: 'Media & Workspace',
    items: [
      {
        key: 'forbidExternalMedia',
        label: 'Forbid external media',
        description: 'Block external images, GIFs, and videos in messages and Creator Notes.',
        defaultOn: true,
      },
      {
        key: 'showBrandLogo',
        label: 'Stable emblem in header',
        description: 'Display the minimalist horse-head logo beside the app title.',
        defaultOn: true,
      },
      {
        key: 'hideNavLabels',
        label: 'Icon-only navigation bar',
        description: 'Center top bar icons without text labels (tooltips stay active).',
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
        label: 'Scratchpad canvas',
        description: 'Enable the lazy-loaded infinite whiteboard inside Extras and chat menu.',
        defaultOn: false,
        beta: true,
      },
    ],
  },
];

interface ExtrasModalProps {
  settings: UserSettings;
  onUpdateSettings: (next: UserSettings) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

export const ExtrasModal: React.FC<ExtrasModalProps> = ({
  settings,
  onUpdateSettings,
  onNotify,
  onClose,
}) => {
  const [section, setSection] = useState<ExtrasModalSection>('features');
  const [cmdLabel, setCmdLabel] = useState('');
  const [cmdBody, setCmdBody] = useState('');
  const [cmdAutoSend, setCmdAutoSend] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const customCommands = settings.quickReplies ?? [];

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

  const tabs: Array<{ id: ExtrasModalSection; label: string; icon: React.ReactNode }> = [
    { id: 'features', label: 'Toggles', icon: <SlidersHorizontal className="w-3.5 h-3.5" /> },
    { id: 'commands', label: '*\\ Commands', icon: <Terminal className="w-3.5 h-3.5" /> },
    ...(settings.showExtrasScratchpad
      ? [{ id: 'scratchpad' as const, label: 'Scratchpad', icon: <PenTool className="w-3.5 h-3.5" /> }]
      : []),
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Extras"
      data-stable-region="modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[var(--bg-active)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent)] shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                <span>Extras</span>
                <BetaLabel title="Experimental and miscellaneous workspace switches." />
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Stuff i dont know where to put yet
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close extras window"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="flex items-center gap-1 px-5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/60 shrink-0 overflow-x-auto">
          {tabs.map((tab) => {
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[var(--bg-active)] text-[var(--accent)] border border-[var(--accent)]/40'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {section === 'features' && (
            <>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] px-4 py-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    Auto-summarize interval (turns)
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Automatically update Rolling Memory every N messages (0 disables).
                  </div>
                </div>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={settings.autoSummarizeEvery ?? 0}
                  onChange={(e) => {
                    const n = Math.max(0, Math.min(100, Math.floor(Number(e.target.value) || 0)));
                    onUpdateSettings({ ...settings, autoSummarizeEvery: n });
                  }}
                  className="w-20 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular text-[var(--text-primary)] text-right shrink-0"
                />
              </div>

              {EXTRA_GROUPS.map((group) => (
                <section key={group.title} className="space-y-2">
                  <h3 className="text-xs font-semibold text-[var(--text-secondary)]">
                    {group.title}
                  </h3>
                  <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)]">
                    {group.items.map((item) => {
                      const val = settings[item.key];
                      const checked = typeof val === 'boolean' ? val : item.defaultOn;
                      return (
                        <div
                          key={item.key}
                          className="flex items-center justify-between gap-3 px-4 py-3"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5">
                              <span>{item.label}</span>
                              {item.beta && <BetaLabel />}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] leading-snug">
                              {item.description}
                            </div>
                          </div>
                          <SegmentedToggle
                            checked={checked}
                            onChange={(next) =>
                              onUpdateSettings({
                                ...settings,
                                [item.key]: next,
                              })
                            }
                            ariaLabel={item.label}
                          />
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </>
          )}

          {section === 'commands' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {BUILTIN_COMMANDS.map((cmd) => (
                  <div
                    key={cmd.trigger}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 flex flex-col gap-0.5"
                  >
                    <code className="font-mono text-[11px] font-semibold text-[var(--accent)]">
                      {cmd.trigger}
                    </code>
                    <span className="text-[11px] text-[var(--text-muted)]">{cmd.desc}</span>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                    Create Custom <code className="font-mono text-[var(--accent)]">*\</code> Command
                  </h3>
                  <button
                    type="button"
                    onClick={handleInstallStarterCommands}
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    Add Starters
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={cmdLabel}
                    onChange={(e) => setCmdLabel(e.target.value)}
                    placeholder="Label"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={cmdBody}
                    onChange={(e) => setCmdBody(e.target.value)}
                    placeholder="Text, macro ({{user}}), or *\action"
                    className="sm:col-span-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs font-mono text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <span>Send immediately</span>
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
                    className="min-h-[36px] inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>
              </div>

              {customCommands.length > 0 && (
                <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)]">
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
                        onClick={() =>
                          onUpdateSettings({
                            ...settings,
                            quickReplies: customCommands.filter((q) => q.id !== qr.id),
                          })
                        }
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

          {section === 'scratchpad' && settings.showExtrasScratchpad && (
            <Suspense
              fallback={
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-8 text-center text-xs text-[var(--text-muted)]">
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
