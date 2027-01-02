import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  MessageSquareText,
  Monitor,
  Moon,
  Play,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Smartphone,
  Square,
  Sun,
  Tablet,
  Users,
} from 'lucide-react';
import type { ThemeId, UserSettings } from '../../types/sable';
import { sanitizeCustomCssForPrivacy } from '../../services/storage/cssPrivacy';
import { isLightTheme } from '../../services/storage/themes';
import {
  compileForgeWidgetToHudMarkup,
  describeForgeElement,
  type ForgeInspectorTarget,
  type ForgeWidgetDef,
} from '../../core/forge';
import { ProseText } from '../ProseText';
import { HudBlock } from '../HudBlock';

type PreviewScene = 'chat' | 'cards' | 'controls';
type PreviewViewport = 'desktop' | 'tablet' | 'mobile';

interface PreviewMessage {
  id: string;
  role: 'user' | 'assistant';
  speaker: string;
  swipes: string[];
  activeSwipe: number;
  isStreaming?: boolean;
}

interface VirtualStablePreviewProps {
  draftCss: string;
  previewTheme: ThemeId;
  onChangePreviewTheme: (theme: ThemeId) => void;
  baseSettings: UserSettings;
  widgets: ForgeWidgetDef[];
  activeWidgetId: string | null;
  mockVars: Record<string, string>;
  onUpdateMockVar: (key: string, value: string) => void;
  onInspectTarget: (target: ForgeInspectorTarget) => void;
}

const STREAM_SAMPLE_TEXT = `*Rain needles the iron pier as she turns the brass lantern down a notch.* "You're late—and the tide won't wait for excuses."

She slides a folded ledger across the wet crate. \`SEAL #04-A\` is cracked along the wax edge.

> Trust shifts fast when lanterns burn low.

*For a heartbeat, she listens to the harbor foghorn before meeting your gaze.* "Read page three. Then tell me if we're still on the same side."`;

const INITIAL_PREVIEW_MESSAGES: PreviewMessage[] = [
  {
    id: 'pv-1',
    role: 'assistant',
    speaker: 'Mara Vance',
    activeSwipe: 0,
    swipes: [
      `*A lantern flickers along the damp timber wharf.* "Quiet night for a meeting—which usually means trouble." She adjusts the strap of her weathered satchel and gestures toward the covered boathouse.`,
      `*Harbor mist curls around the pylons.* "Good, you weren't followed." Mara taps the brass compass in her palm twice and looks up with a guarded smile.`,
    ],
  },
  {
    id: 'pv-2',
    role: 'user',
    speaker: 'You',
    activeSwipe: 0,
    swipes: [
      `*I step out from beneath the archway, keeping my hands visible.* "Only brought what you asked for. Did the dockmaster check the manifest?"`,
    ],
  },
];

const SAMPLE_CHARACTERS = [
  { name: 'Mara Vance', role: 'Harbor Broker', meta: 'Mystery · 4.2k tokens', initials: 'MV', hue: '#d97a5c' },
  { name: 'Kaelen Thorne', role: 'Orbital Cartographer', meta: 'Sci-Fi · 2.8k tokens', initials: 'KT', hue: '#60a5fa' },
  { name: 'Sora Takahashi', role: 'Tea House Chronicler', meta: 'Slice of Life · 1.9k tokens', initials: 'ST', hue: '#34d399' },
  { name: 'Archivist Nine', role: 'Glass Vault Keeper', meta: 'Fantasy · 5.1k tokens', initials: 'A9', hue: '#a78bfa' },
];

const VIEWPORT_WIDTHS: Record<PreviewViewport, string> = {
  desktop: '100%',
  tablet: '768px',
  mobile: '390px',
};

/**
 * Isolated same-origin iframe Portal rendering real Stable classes and components
 * against ephemeral mock state and ONLY the Forge draft stylesheet.
 */
export const VirtualStablePreview: React.FC<VirtualStablePreviewProps> = ({
  draftCss,
  previewTheme,
  onChangePreviewTheme,
  baseSettings,
  widgets,
  activeWidgetId,
  mockVars,
  onUpdateMockVar,
  onInspectTarget,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [mountNode, setMountNode] = useState<HTMLElement | null>(null);
  const [scene, setScene] = useState<PreviewScene>('chat');
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');
  const [inspectMode, setInspectMode] = useState(false);
  const [hoverSelector, setHoverSelector] = useState<string | null>(null);
  const [messages, setMessages] = useState<PreviewMessage[]>(INITIAL_PREVIEW_MESSAGES);
  const [composerText, setComposerText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [sampleToggles, setSampleToggles] = useState({ a: true, b: false, c: true });
  const streamTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hoverElRef = useRef<HTMLElement | null>(null);

  const sanitizedCss = useMemo(
    () => sanitizeCustomCssForPrivacy(draftCss, baseSettings.forbidExternalMedia),
    [draftCss, baseSettings.forbidExternalMedia]
  );

  const previewSettings = useMemo<UserSettings>(
    () => ({
      ...baseSettings,
      theme: previewTheme,
      customCss: '',
      customCssDisabled: false,
    }),
    [baseSettings, previewTheme]
  );

  const lightMode = isLightTheme(previewTheme);

  const toggleLightDark = () => {
    if (previewTheme === 'layout-default') onChangePreviewTheme('layout-default-light');
    else if (previewTheme === 'layout-default-light') onChangePreviewTheme('layout-default');
    else if (lightMode) onChangePreviewTheme(previewTheme.replace(/-light$/, '') as ThemeId);
    else onChangePreviewTheme(`${previewTheme}-light` as ThemeId);
  };

  // Bootstrap blank iframe document and clone parent app styles (excluding live custom CSS)
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;

    const initDoc = () => {
      const doc = iframe.contentDocument;
      if (!doc) return;
      doc.open();
      doc.write(
        '<!doctype html><html><head><meta charset="utf-8" /></head><body style="margin:0;padding:0;overflow:hidden;"><div id="virtual-stable-root"></div></body></html>'
      );
      doc.close();

      doc.documentElement.setAttribute('data-theme', previewTheme);
      doc.documentElement.setAttribute('data-stable-shell', baseSettings.shellId || 'stable');
      if (lightMode) {
        doc.documentElement.classList.remove('dark');
      } else {
        doc.documentElement.classList.add('dark');
      }

      // Mirror parent stylesheets (Tailwind + theme vars + fonts), skipping live user custom CSS
      const parentNodes = document.head.querySelectorAll('link[rel="stylesheet"], style');
      parentNodes.forEach((node) => {
        if (node instanceof HTMLStyleElement && node.id === 'stable-user-custom-css') {
          return;
        }
        const clone = node.cloneNode(true);
        doc.head.appendChild(clone);
      });

      const draftStyle = doc.createElement('style');
      draftStyle.id = 'forge-draft-css';
      draftStyle.textContent = sanitizedCss;
      doc.head.appendChild(draftStyle);

      const inspectStyle = doc.createElement('style');
      inspectStyle.id = 'forge-inspect-style';
      inspectStyle.textContent = `
        [data-forge-hover="1"] {
          outline: 2px solid var(--accent, #d97a5c) !important;
          outline-offset: -1px !important;
          cursor: crosshair !important;
        }
      `;
      doc.head.appendChild(inspectStyle);

      const rootEl = doc.getElementById('virtual-stable-root');
      if (rootEl) setMountNode(rootEl);
    };

    initDoc();
    return () => {
      setMountNode(null);
    };
    // Run once on mount; CSS & theme updates are synced via dedicated effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync draft CSS into iframe
  useEffect(() => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    let draftStyle = doc.getElementById('forge-draft-css') as HTMLStyleElement | null;
    if (!draftStyle) {
      draftStyle = doc.createElement('style');
      draftStyle.id = 'forge-draft-css';
      doc.head.appendChild(draftStyle);
    }
    draftStyle.textContent = sanitizedCss;
  }, [sanitizedCss]);

  // Sync theme & shell attributes onto iframe root
  useEffect(() => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    const html = doc.documentElement;
    html.setAttribute('data-theme', previewTheme);
    html.setAttribute('data-stable-shell', baseSettings.shellId || 'stable');
    if (lightMode) {
      html.classList.remove('dark');
    } else {
      html.classList.add('dark');
    }
  }, [previewTheme, lightMode, baseSettings.shellId]);

  // Wire Click-to-Inspect listeners inside the iframe
  useEffect(() => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc || !inspectMode) {
      if (hoverElRef.current) {
        hoverElRef.current.removeAttribute('data-forge-hover');
        hoverElRef.current = null;
      }
      setHoverSelector(null);
      return;
    }

    const handleMove = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || target === doc.body || target === doc.documentElement) return;
      if (hoverElRef.current && hoverElRef.current !== target) {
        hoverElRef.current.removeAttribute('data-forge-hover');
      }
      hoverElRef.current = target;
      target.setAttribute('data-forge-hover', '1');
      const info = describeForgeElement(target);
      setHoverSelector(`${info.selector} · ${info.role}`);
    };

    const handleClick = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const target = e.target as HTMLElement | null;
      if (!target) return;
      onInspectTarget(describeForgeElement(target));
      setInspectMode(false);
    };

    const handleLeave = () => {
      if (hoverElRef.current) {
        hoverElRef.current.removeAttribute('data-forge-hover');
        hoverElRef.current = null;
      }
      setHoverSelector(null);
    };

    doc.addEventListener('mousemove', handleMove, true);
    doc.addEventListener('click', handleClick, true);
    doc.addEventListener('mouseleave', handleLeave, true);
    return () => {
      doc.removeEventListener('mousemove', handleMove, true);
      doc.removeEventListener('click', handleClick, true);
      doc.removeEventListener('mouseleave', handleLeave, true);
      if (hoverElRef.current) {
        hoverElRef.current.removeAttribute('data-forge-hover');
        hoverElRef.current = null;
      }
    };
  }, [inspectMode, onInspectTarget]);

  const stopStream = useCallback(() => {
    if (streamTimerRef.current) {
      clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    setIsStreaming(false);
    setMessages((prev) =>
      prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
    );
  }, []);

  useEffect(() => stopStream, [stopStream]);

  const startSimulatedStream = useCallback(() => {
    stopStream();
    setScene('chat');
    const streamId = `pv-stream-${Date.now()}`;
    const tokens = STREAM_SAMPLE_TEXT.split(/(\s+)/);
    let cursor = 0;

    setMessages((prev) => [
      ...prev.filter((m) => !m.id.startsWith('pv-stream-')),
      { id: streamId, role: 'assistant', speaker: 'Mara Vance', activeSwipe: 0, swipes: [''], isStreaming: true },
    ]);
    setIsStreaming(true);

    streamTimerRef.current = setInterval(() => {
      cursor += 2;
      const chunk = tokens.slice(0, cursor).join('');
      const done = cursor >= tokens.length;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === streamId ? { ...m, swipes: [chunk], isStreaming: !done } : m
        )
      );
      if (done) {
        if (streamTimerRef.current) {
          clearInterval(streamTimerRef.current);
          streamTimerRef.current = null;
        }
        setIsStreaming(false);
      }
    }, 36);
  }, [stopStream]);

  const handleSendMock = () => {
    const clean = composerText.trim();
    if (!clean) return;
    setComposerText('');
    setMessages((prev) => [
      ...prev,
      { id: `pv-u-${Date.now()}`, role: 'user', speaker: 'You', activeSwipe: 0, swipes: [clean] },
    ]);
  };

  const handleSwipe = (msgId: string, delta: -1 | 1) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== msgId || m.swipes.length <= 1) return m;
        const nextIdx = (m.activeSwipe + delta + m.swipes.length) % m.swipes.length;
        return { ...m, activeSwipe: nextIdx };
      })
    );
  };

  const activeWidget = widgets.find((w) => w.id === activeWidgetId) ?? null;
  const hudWidgets = widgets.filter((w) => w.mountSlot === 'hud-bar');
  const messageCardWidgets = widgets.filter((w) => w.mountSlot === 'message-card');
  const composerWidgets = widgets.filter((w) => w.mountSlot === 'composer-strip');

  const previewMarkup = (
    <div
      className="stable-shell flex flex-col w-full h-screen overflow-hidden"
      style={{
        background: 'var(--bg-app)',
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-sans, "DM Sans", sans-serif)',
      }}
    >
      {/* Virtual Header */}
      <header
        data-stable-region="header"
        className="stable-header shrink-0 px-3 h-11 flex items-center justify-between gap-3 border-b"
        style={{ background: 'var(--bg-header)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="text-sm font-semibold tracking-tight whitespace-nowrap"
            style={{ fontFamily: 'var(--font-display, "Fraunces", serif)' }}
          >
            Stable
          </span>
          <span className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
            · Mara Vance
          </span>
        </div>
        <nav data-stable-region="nav" className="stable-nav flex items-center gap-1">
          {(['chat', 'cards', 'controls'] as PreviewScene[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setScene(s)}
              className={`stable-nav-tab px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                scene === s ? 'stable-nav-tab-active' : ''
              }`}
              style={{
                color: scene === s ? 'var(--accent)' : 'var(--text-muted)',
                borderBottom: scene === s ? '2px solid var(--accent)' : '2px solid transparent',
              }}
            >
              {s === 'chat' ? 'Chat' : s === 'cards' ? 'Characters' : 'Controls'}
            </button>
          ))}
        </nav>
      </header>

      {/* Optional Mounted HUD Bar Widgets */}
      {scene === 'chat' && hudWidgets.length > 0 && (
        <div
          className="stable-hud shrink-0 px-3 py-2 border-b flex flex-wrap gap-2 items-stretch"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          {(activeWidget && activeWidget.mountSlot === 'hud-bar' ? [activeWidget] : hudWidgets.slice(0, 1)).map((w) => (
            <div key={w.id} className="flex-1 min-w-[200px]">
              <HudBlock
                rawContent={compileForgeWidgetToHudMarkup(w, mockVars)}
                label={w.name}
                variables={mockVars}
                forbidExternalMedia={baseSettings.forbidExternalMedia}
                defaultOpen
              />
            </div>
          ))}
        </div>
      )}

      {/* Scene Body */}
      {scene === 'chat' && (
        <div
          data-stable-region="chat-scroll"
          className="stable-chat-scroll flex-1 overflow-y-auto px-3 py-4"
          style={{ background: 'var(--bg-app)' }}
        >
          <div
            className="stable-chat-column mx-auto flex flex-col max-w-2xl"
            style={{ gap: 'var(--forge-msg-gap, 14px)' }}
          >
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              const bodyText = msg.swipes[msg.activeSwipe] ?? '';
              return (
                <div key={msg.id} className={`flex flex-col gap-1 ${isUser ? 'items-end' : 'items-start'}`}>
                  <div className="flex items-center gap-2 px-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    <span className="stable-msg-name font-medium">{msg.speaker}</span>
                    {msg.swipes.length > 1 && (
                      <div className="inline-flex items-center gap-1 tabular-nums">
                        <button
                          type="button"
                          onClick={() => handleSwipe(msg.id, -1)}
                          aria-label="Previous swipe"
                          className="p-0.5 hover:opacity-80"
                        >
                          <ChevronLeft className="w-3 h-3" />
                        </button>
                        <span>
                          {msg.activeSwipe + 1}/{msg.swipes.length}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleSwipe(msg.id, 1)}
                          aria-label="Next swipe"
                          className="p-0.5 hover:opacity-80"
                        >
                          <ChevronRight className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                    {msg.isStreaming && <span style={{ color: 'var(--accent)' }}>Streaming…</span>}
                  </div>
                  <div
                    className={
                      isUser
                        ? 'stable-msg-user px-3.5 py-2.5 rounded-2xl border max-w-[85%]'
                        : 'stable-msg-assistant px-3.5 py-2.5 rounded-2xl border max-w-[88%]'
                    }
                    style={{
                      background: isUser ? 'var(--bg-active)' : 'var(--bg-surface-2)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <ProseText text={bodyText} settings={previewSettings} />
                  </div>
                </div>
              );
            })}

            {/* Inline Message Card Widgets */}
            {messageCardWidgets.length > 0 && (
              <div className="stable-hud w-full max-w-[88%]">
                {(activeWidget && activeWidget.mountSlot === 'message-card'
                  ? [activeWidget]
                  : messageCardWidgets.slice(0, 1)
                ).map((w) => (
                  <HudBlock
                    key={w.id}
                    rawContent={compileForgeWidgetToHudMarkup(w, mockVars)}
                    label={w.name}
                    variables={mockVars}
                    forbidExternalMedia={baseSettings.forbidExternalMedia}
                    defaultOpen
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {scene === 'cards' && (
        <div
          className="flex-1 overflow-y-auto p-4"
          style={{ background: 'var(--bg-app)' }}
        >
          <div className="max-w-3xl mx-auto space-y-3">
            <div className="flex items-center justify-between">
              <h2
                className="text-base font-semibold"
                style={{ fontFamily: 'var(--font-display, "Fraunces", serif)' }}
              >
                Characters
              </h2>
              <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {SAMPLE_CHARACTERS.length} sample cards
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {SAMPLE_CHARACTERS.map((ch) => (
                <div
                  key={ch.name}
                  className="stable-char-card rounded-xl border p-3 flex items-center gap-3 transition-colors"
                  style={{
                    background: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div
                    className="w-12 h-12 rounded-xl flex items-center justify-center text-sm font-semibold text-white shrink-0"
                    style={{ background: ch.hue }}
                  >
                    {ch.initials}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold truncate">{ch.name}</div>
                    <div className="text-[12px] truncate" style={{ color: 'var(--text-secondary)' }}>
                      {ch.role}
                    </div>
                    <div className="text-[11px] tabular-nums mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {ch.meta}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {scene === 'controls' && (
        <div
          className="flex-1 overflow-y-auto p-4"
          style={{ background: 'var(--bg-app)' }}
        >
          <div
            className="stable-modal-panel max-w-lg mx-auto rounded-2xl border p-5 space-y-4"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <div>
              <h2
                className="text-base font-semibold"
                style={{ fontFamily: 'var(--font-display, "Fraunces", serif)' }}
              >
                UI Controls &amp; Surfaces
              </h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Test switches, inputs, buttons, and modal surfaces live against your stylesheet.
              </p>
            </div>
            <div className="space-y-2.5">
              {(
                [
                  { key: 'a', label: 'Streaming auto-scroll' },
                  { key: 'b', label: 'Compact message density' },
                  { key: 'c', label: 'Show reasoning summaries' },
                ] as const
              ).map((item) => {
                const on = sampleToggles[item.key];
                return (
                  <div
                    key={item.key}
                    className="flex items-center justify-between py-2 border-b"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <span className="text-xs font-medium">{item.label}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={on}
                      onClick={() => setSampleToggles((prev) => ({ ...prev, [item.key]: !prev[item.key] }))}
                      className={`stable-switch relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                        on ? 'stable-switch-on' : ''
                      }`}
                      style={{
                        background: on ? 'var(--accent)' : 'var(--bg-input)',
                        border: '1px solid var(--border-strong)',
                      }}
                    >
                      <span
                        className="stable-switch-thumb inline-block h-4 w-4 rounded-full transition-transform"
                        style={{
                          background: on ? 'var(--accent-fg)' : 'var(--text-muted)',
                          transform: on ? 'translateX(22px)' : 'translateX(3px)',
                        }}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="space-y-2">
              <label className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Sample text input
              </label>
              <input
                type="text"
                defaultValue="Harbor Lantern — Chapter 03"
                className="w-full rounded-lg border px-3 py-2 text-xs focus:outline-none"
                style={{
                  background: 'var(--bg-input)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                className="px-3 py-1.5 rounded-lg border text-xs font-medium"
                style={{
                  background: 'var(--bg-surface-2)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-secondary)',
                }}
              >
                Secondary
              </button>
              <button
                type="button"
                className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                style={{
                  background: 'var(--accent)',
                  color: 'var(--accent-fg)',
                }}
              >
                Primary Action
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Composer Dock + Optional Composer Strip Widget */}
      {scene === 'chat' && (
        <footer
          data-stable-region="composer"
          className="stable-composer-dock shrink-0 px-3 py-2.5 border-t space-y-2"
          style={{ background: 'var(--bg-app)', borderColor: 'var(--border-subtle)' }}
        >
          {composerWidgets.length > 0 && (
            <div className="max-w-2xl mx-auto flex flex-wrap gap-1.5">
              {(activeWidget && activeWidget.mountSlot === 'composer-strip'
                ? [activeWidget]
                : composerWidgets.slice(0, 1)
              ).flatMap((w) =>
                w.blocks.map((b) => {
                  const varVal = b.varKey ? mockVars[b.varKey] : undefined;
                  const isInteractive = b.kind === 'button' || b.kind === 'toggle';
                  const displayLabel =
                    b.kind === 'counter' || b.kind === 'badge' || b.kind === 'text'
                      ? `${b.label}${varVal !== undefined ? `: ${varVal}${b.unit ? ` ${b.unit}` : ''}` : ''}`
                      : b.kind === 'toggle'
                        ? `${b.label}: ${varVal === 'true' || varVal === '1' ? 'On' : 'Off'}`
                        : b.label;
                  if (b.kind === 'divider') {
                    return (
                      <span
                        key={b.id}
                        aria-hidden="true"
                        className="w-px self-stretch my-0.5"
                        style={{ background: 'var(--border-subtle)' }}
                      />
                    );
                  }
                  if (!isInteractive) {
                    return (
                      <span
                        key={b.id}
                        className="px-2.5 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap tabular-nums"
                        style={{
                          background: 'var(--bg-input)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        {displayLabel}
                      </span>
                    );
                  }
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => {
                        if (b.kind === 'toggle' && b.varKey) {
                          const on = varVal === 'true' || varVal === '1';
                          onUpdateMockVar(b.varKey, on ? 'false' : 'true');
                        } else if (b.kind === 'button' && b.actionCommand?.startsWith('/dec ')) {
                          const key = b.actionCommand.split(' ')[1];
                          if (key) {
                            const cur = Number(mockVars[key] ?? 0) || 0;
                            onUpdateMockVar(key, String(Math.max(0, cur - 1)));
                          }
                        } else if (b.kind === 'button' && b.actionCommand?.startsWith('/inc ')) {
                          const key = b.actionCommand.split(' ')[1];
                          if (key) {
                            const cur = Number(mockVars[key] ?? 0) || 0;
                            onUpdateMockVar(key, String(cur + 1));
                          }
                        } else if (b.kind === 'button' && b.actionCommand?.startsWith('/send ')) {
                          setComposerText(b.actionCommand.slice(6));
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors tabular-nums"
                      style={{
                        background: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {displayLabel}
                    </button>
                  );
                })
              )}
            </div>
          )}
          <form
            className="stable-composer-box max-w-2xl mx-auto flex items-center gap-2 rounded-xl border px-2.5 py-1.5"
            style={{ background: 'var(--bg-input)', borderColor: 'var(--border-strong)' }}
            onSubmit={(e) => {
              e.preventDefault();
              handleSendMock();
            }}
          >
            <input
              type="text"
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              placeholder="Type a preview message…"
              className="flex-1 bg-transparent text-xs focus:outline-none min-w-0"
              style={{ color: 'var(--text-primary)' }}
            />
            <button
              type="submit"
              aria-label="Send preview message"
              className="inline-flex items-center justify-center w-7 h-7 rounded-lg shrink-0"
              style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </footer>
      )}
    </div>
  );

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-input)]">
      {/* Preview Toolbar */}
      <div className="shrink-0 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'chat', label: 'Chat', icon: MessageSquareText },
              { id: 'cards', label: 'Cards', icon: Users },
              { id: 'controls', label: 'Controls', icon: SlidersHorizontal },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setScene(item.id)}
                className={`h-7 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  scene === item.id
                    ? 'bg-[var(--bg-active)] text-[var(--accent)] border border-[var(--border-strong)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                }`}
              >
                <Icon className="w-3 h-3" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {/* Viewport width switcher */}
          <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
            {(
              [
                { id: 'desktop', icon: Monitor, title: 'Desktop width' },
                { id: 'tablet', icon: Tablet, title: 'Tablet (768px)' },
                { id: 'mobile', icon: Smartphone, title: 'Mobile (390px)' },
              ] as const
            ).map((vp) => {
              const Icon = vp.icon;
              return (
                <button
                  key={vp.id}
                  type="button"
                  title={vp.title}
                  aria-label={vp.title}
                  onClick={() => setViewport(vp.id)}
                  className={`p-1 rounded transition-colors ${
                    viewport === vp.id
                      ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}
          </div>

          <button
            type="button"
            title={lightMode ? 'Switch preview to Dark' : 'Switch preview to Light'}
            aria-label="Toggle preview light or dark mode"
            onClick={toggleLightDark}
            className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
          >
            {lightMode ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={isStreaming ? stopStream : startSimulatedStream}
            className={`h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              isStreaming
                ? 'border-[var(--danger)]/50 bg-[var(--danger-bg)] text-[var(--danger)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:border-[var(--accent)]'
            }`}
          >
            {isStreaming ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3 text-[var(--accent)]" />}
            {isStreaming ? 'Stop' : 'Stream'}
          </button>

          <button
            type="button"
            data-testid="forge-inspect-btn"
            aria-pressed={inspectMode}
            onClick={() => setInspectMode((v) => !v)}
            className={`h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              inspectMode
                ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Crosshair className="w-3 h-3" />
            Inspect
          </button>

          <button
            type="button"
            title="Reset preview messages"
            aria-label="Reset preview messages"
            onClick={() => {
              stopStream();
              setMessages(INITIAL_PREVIEW_MESSAGES);
            }}
            className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Inspect Banner */}
      {inspectMode && (
        <div className="shrink-0 px-3 py-1.5 bg-[var(--bg-active)] border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] flex items-center justify-between gap-2">
          <span className="truncate font-mono">
            {hoverSelector || 'Hover and click any element inside Virtual Stable to inspect its CSS selector.'}
          </span>
          <button
            type="button"
            onClick={() => setInspectMode(false)}
            className="text-[var(--accent)] hover:underline whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Iframe Frame Canvas */}
      <div className="flex-1 min-h-0 flex justify-center overflow-hidden p-2 sm:p-3 bg-[var(--bg-app)]">
        <div
          className="h-full rounded-xl border border-[var(--border-strong)] overflow-hidden transition-[width] duration-200 bg-[var(--bg-app)]"
          style={{ width: VIEWPORT_WIDTHS[viewport], maxWidth: '100%' }}
        >
          <iframe
            ref={iframeRef}
            title="Virtual Stable Live Preview"
            sandbox="allow-same-origin"
            className="w-full h-full border-0 block"
          />
          {mountNode && createPortal(previewMarkup, mountNode)}
        </div>
      </div>
    </div>
  );
};
