export interface LayoutProseColors {
  proseColor: string;
  quoteColor: string;
  actionColor: string;
  boldColor: string;
  codeColor: string;
}

export interface CustomCssPreset {
  id:
    | 'studio-classic'
    | 'bubbles'
    | 'relay'
    | 'strife'
    | 'telegraph'
    | 'manuscript'
    | 'wireframe'
    | 'liquid-glass'
    | 'atelier-rail'
    | 'floating-dock'
    | 'vellum'
    | 'phosphor'
    | 'prism-grid'
    | 'soft-tactile'
    | 'velvet-stage'
    | 'obsidian-ink'
    | 'ribbon-ledger'
    | 'broadsheet'
    | 'cyberdeck'
    | 'split-deck'
    | 'gallery-zine';
  label: string;
  tagline: string;
  description: string;
  isAppClone?: boolean;
  defaultBubbleToolsMode?: 'default' | 'gestures';
  defaultFontId: string;
  defaultProseColors: {
    dark: LayoutProseColors;
    light: LayoutProseColors;
  };
  previewKind:
    | 'classic'
    | 'bubbles'
    | 'relay'
    | 'strife'
    | 'telegraph'
    | 'manuscript'
    | 'wireframe'
    | 'liquid'
    | 'rail'
    | 'dock'
    | 'vellum'
    | 'terminal'
    | 'prism'
    | 'tactile'
    | 'stage'
    | 'ink'
    | 'ledger'
    | 'broadsheet'
    | 'cyberdeck'
    | 'splitdeck'
    | 'zine';
  defaultPalette: {
    swatches: [string, string, string];
    isLight?: boolean;
  };
  lightPalette?: {
    swatches: [string, string, string];
  };
  css: string;
}

export const CUSTOM_CSS_PRESETS: readonly CustomCssPreset[] = [
  {
    id: 'studio-classic',
    label: 'Studio Classic',
    tagline: 'Clean default canvas',
    description: 'Balanced Stable workspace with crisp obsidian velvet cards, terracotta highlights, and zero layout overrides.',
    defaultFontId: 'system-ui',
    defaultProseColors: {
      dark: {
        proseColor: '#f5efea',
        quoteColor: '#60a5fa',
        actionColor: '#9b918c',
        boldColor: '#ffffff',
        codeColor: '#4ade80',
      },
      light: {
        proseColor: '#27272a',
        quoteColor: '#2563eb',
        actionColor: '#6b7280',
        boldColor: '#18181b',
        codeColor: '#15803d',
      },
    },
    previewKind: 'classic',
    defaultPalette: {
      swatches: ['#0b0a0c', '#141216', '#d97a5c'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#f6f3ee', '#ffffff', '#b8563a'],
    },
    css: '',
  },
  {
    id: 'bubbles',
    label: 'Bubbles',
    tagline: 'Centered portrait messenger',
    description:
      'Centered top contact portrait, sapphire and graphite speech bubbles with curved corner tails, crisp hairline bars, and rounded capsule composer.',
    isAppClone: true,
    defaultBubbleToolsMode: 'gestures',
    defaultFontId: 'helvetica',
    defaultProseColors: {
      dark: {
        proseColor: '#f4f4f5',
        quoteColor: '#64d2ff',
        actionColor: '#a1a1aa',
        boldColor: '#ffffff',
        codeColor: '#30d158',
      },
      light: {
        proseColor: '#111113',
        quoteColor: '#0051cc',
        actionColor: '#636366',
        boldColor: '#000000',
        codeColor: '#1b7f37',
      },
    },
    previewKind: 'bubbles',
    defaultPalette: {
      swatches: ['#000000', '#1c1c1e', '#0a84ff'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#ffffff', '#e9e9eb', '#007aff'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #000000;
  --bg-header: #111113;
  --bg-surface: #1c1c1e;
  --bg-surface-2: #262629;
  --bg-input: #0e0e10;
  --bg-hover: rgba(255, 255, 255, 0.08);
  --bg-active: #2c2c2e;
  --border-subtle: rgba(255, 255, 255, 0.12);
  --border-strong: rgba(255, 255, 255, 0.22);
  --text-primary: #ffffff;
  --text-secondary: #d1d1d6;
  --text-muted: #8e8e93;
  --accent: #0a84ff;
  --accent-hover: #409cff;
  --accent-fg: #ffffff;
  --accent-soft: #64d2ff;
  --danger: #ff453a;
  --danger-bg: #2c1517;
  --ring-avatar: rgba(255, 255, 255, 0.2);
  --scroll-thumb: rgba(255, 255, 255, 0.24);
  --clone-bubble-in: #262629;
  --clone-bubble-in-fg: #ffffff;
  --clone-bubble-out: #0a84ff;
  --clone-bubble-out-fg: #ffffff;
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #ffffff;
  --bg-header: #f5f5f7;
  --bg-surface: #f2f2f7;
  --bg-surface-2: #e9e9eb;
  --bg-input: #ffffff;
  --bg-hover: rgba(0, 0, 0, 0.05);
  --bg-active: #e5e5ea;
  --border-subtle: rgba(60, 60, 67, 0.14);
  --border-strong: rgba(60, 60, 67, 0.26);
  --text-primary: #000000;
  --text-secondary: #3c3c43;
  --text-muted: #6e6e73;
  --accent: #007aff;
  --accent-hover: #0062cc;
  --accent-fg: #ffffff;
  --accent-soft: #0051cc;
  --danger: #ff3b30;
  --danger-bg: #fff2f1;
  --ring-avatar: rgba(0, 0, 0, 0.1);
  --scroll-thumb: rgba(0, 0, 0, 0.2);
  --clone-bubble-in: #e9e9eb;
  --clone-bubble-in-fg: #000000;
  --clone-bubble-out: #007aff;
  --clone-bubble-out-fg: #ffffff;
}
.stable-header {
  background: color-mix(in srgb, var(--bg-header) 86%, transparent);
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
  border-bottom: 0.5px solid var(--border-subtle);
}
.stable-nav {
  gap: 0.2rem;
}
.stable-nav-tab {
  border-radius: 9999px;
  border-bottom: 0;
  height: 2.15rem;
  padding-inline: 0.75rem;
  font-weight: 500;
  transition: background-color 150ms ease, color 150ms ease;
}
.stable-nav-tab-active {
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent);
  border-bottom: 0;
}
.stable-chat-header,
.stable-chat-sidebar-header {
  background: color-mix(in srgb, var(--bg-header) 88%, transparent);
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
  border-bottom: 0.5px solid var(--border-subtle);
  padding-block: 0.45rem;
}
.stable-chat-scroll {
  background: var(--bg-app);
}
.stable-chat-column {
  max-width: 44rem;
}
.stable-msg-assistant,
.stable-msg-user {
  position: relative;
  border: 0;
  padding: 0.62rem 0.96rem;
  border-radius: 1.38rem;
  max-width: min(84%, 38rem);
  box-shadow: 0 1px 0.5px rgba(0, 0, 0, 0.08);
}
.stable-msg-assistant {
  background: var(--clone-bubble-in, var(--bg-surface-2));
  color: var(--clone-bubble-in-fg, var(--text-primary));
  border-bottom-left-radius: 0.38rem;
  margin-right: auto;
}
.stable-msg-user {
  background: linear-gradient(180deg, color-mix(in srgb, var(--clone-bubble-out, var(--accent)) 92%, #ffffff), var(--clone-bubble-out, var(--accent)));
  color: var(--clone-bubble-out-fg, #ffffff);
  border-bottom-right-radius: 0.38rem;
  margin-left: auto;
}
.stable-msg-user .stable-prose,
.stable-msg-user .stable-prose p,
.stable-msg-user .stable-prose span,
.stable-msg-user .stable-prose em,
.stable-msg-user .stable-prose strong {
  color: var(--clone-bubble-out-fg, #ffffff) !important;
}
.stable-msg-user .stable-prose code {
  color: #d9f3ff !important;
  background: rgba(255, 255, 255, 0.16);
  border-radius: 0.35rem;
  padding-inline: 0.25rem;
}
.stable-msg-user .stable-msg-name {
  color: color-mix(in srgb, var(--clone-bubble-out-fg, #ffffff) 82%, transparent);
}
.stable-msg-assistant::before,
.stable-msg-user::before {
  content: "";
  position: absolute;
  bottom: 0;
  width: 14px;
  height: 17px;
  pointer-events: none;
}
.stable-msg-assistant::before {
  left: -6px;
  background: var(--clone-bubble-in, var(--bg-surface-2));
  clip-path: path("M7 0 C7 9 4 14 0 17 C6 17 11 14.5 14 10.5 L14 0 Z");
}
.stable-msg-user::before {
  right: -6px;
  background: var(--clone-bubble-out, var(--accent));
  clip-path: path("M7 0 C7 9 10 14 14 17 C8 17 3 14.5 0 10.5 L0 0 Z");
}
.stable-msg-actions {
  border-radius: 9999px;
  background: color-mix(in srgb, var(--bg-surface) 92%, transparent);
  padding: 0.1rem 0.25rem;
}
.stable-composer-dock {
  background: color-mix(in srgb, var(--bg-app) 88%, transparent);
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  border-top: 0;
  padding: 0.5rem 0.9rem 0.8rem;
}
.stable-composer-box {
  border-radius: 9999px;
  border: 1px solid var(--border-strong);
  background: color-mix(in srgb, var(--bg-input) 94%, transparent);
  padding-inline: 0.6rem;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
}
.stable-composer-box:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent);
}
.stable-composer-box button[type="submit"],
.stable-composer-box button[aria-label*="Send"] {
  border-radius: 9999px;
  background: var(--accent);
  color: #ffffff;
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 1.15rem;
  border-color: var(--border-subtle);
}
.stable-char-card:hover,
.stable-picker-card:hover {
  border-color: var(--accent);
}
.stable-modal-panel {
  border-radius: 1.5rem;
  border: 1px solid var(--border-strong);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45);
}
.stable-switch {
  border-radius: 9999px;
  border-width: 0;
  background: color-mix(in srgb, var(--text-muted) 32%, transparent);
}
.stable-switch-on {
  background: #34c759;
}
.stable-switch-thumb {
  background: #ffffff;
  box-shadow: 0 2px 5px rgba(0, 0, 0, 0.28);
}
[role="menu"],
[role="listbox"] {
  border-radius: 1.05rem;
  border: 1px solid var(--border-strong);
}
:is(.stable-shell, .stable-modal-panel) :is(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="color"]), select) {
  border-radius: 0.8rem;
}
:is(.stable-shell, .stable-modal-panel) button[class*="bg-[var(--accent)]"]:not(.stable-picker-card) {
  border-radius: 9999px;
}`,
  },
  {
    id: 'relay',
    label: 'Relay',
    tagline: 'Wallpaper & tail messenger',
    description:
      'Signature geometric chat wallpaper, emerald outgoing and slate incoming bubbles with top corner tails, elevated headers, and floating capsule input.',
    isAppClone: true,
    defaultFontId: 'dm-sans',
    defaultProseColors: {
      dark: {
        proseColor: '#e9edef',
        quoteColor: '#53bdeb',
        actionColor: '#98a9b3',
        boldColor: '#ffffff',
        codeColor: '#06cf9c',
      },
      light: {
        proseColor: '#111b21',
        quoteColor: '#027eb5',
        actionColor: '#54656f',
        boldColor: '#0b141a',
        codeColor: '#006b54',
      },
    },
    previewKind: 'relay',
    defaultPalette: {
      swatches: ['#0b141a', '#202c33', '#00a884'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#efeae2', '#d9fdd3', '#008069'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #0b141a;
  --bg-header: #202c33;
  --bg-surface: #111b21;
  --bg-surface-2: #202c33;
  --bg-input: #2a3942;
  --bg-hover: rgba(255, 255, 255, 0.06);
  --bg-active: #2a3942;
  --border-subtle: rgba(134, 150, 160, 0.16);
  --border-strong: rgba(134, 150, 160, 0.28);
  --text-primary: #e9edef;
  --text-secondary: #cfd7dc;
  --text-muted: #8696a0;
  --accent: #00a884;
  --accent-hover: #06cf9c;
  --accent-fg: #0b141a;
  --accent-soft: #53bdeb;
  --danger: #f15c6d;
  --danger-bg: #2a171c;
  --ring-avatar: rgba(0, 168, 132, 0.3);
  --scroll-thumb: rgba(134, 150, 160, 0.32);
  --relay-in: #202c33;
  --relay-out: #005c4b;
  --relay-out-fg: #e9edef;
  --relay-dot: rgba(255, 255, 255, 0.04);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #efeae2;
  --bg-header: #f0f2f5;
  --bg-surface: #ffffff;
  --bg-surface-2: #f0f2f5;
  --bg-input: #ffffff;
  --bg-hover: rgba(11, 20, 26, 0.05);
  --bg-active: #d9fdd3;
  --border-subtle: rgba(11, 20, 26, 0.1);
  --border-strong: rgba(11, 20, 26, 0.2);
  --text-primary: #111b21;
  --text-secondary: #3b4a54;
  --text-muted: #667781;
  --accent: #008069;
  --accent-hover: #017561;
  --accent-fg: #ffffff;
  --accent-soft: #027eb5;
  --danger: #ea0038;
  --danger-bg: #fff0f3;
  --ring-avatar: rgba(0, 128, 105, 0.22);
  --scroll-thumb: rgba(11, 20, 26, 0.22);
  --relay-in: #ffffff;
  --relay-out: #d9fdd3;
  --relay-out-fg: #111b21;
  --relay-dot: rgba(11, 20, 26, 0.05);
}
.stable-header {
  background: var(--bg-header);
  border-bottom: 1px solid var(--border-subtle);
}
.stable-nav-tab {
  border-radius: 0;
  border-bottom: 3px solid transparent;
  font-weight: 500;
}
.stable-nav-tab-active {
  background: transparent;
  color: var(--accent);
  border-bottom: 3px solid var(--accent);
}
.stable-chat-scroll {
  background-color: var(--bg-app);
  background-image:
    radial-gradient(circle at 14px 14px, var(--relay-dot, rgba(255,255,255,0.04)) 1.8px, transparent 2.2px),
    radial-gradient(circle at 42px 30px, var(--relay-dot, rgba(255,255,255,0.035)) 2.4px, transparent 3px),
    linear-gradient(135deg, transparent 47%, var(--relay-dot, rgba(255,255,255,0.025)) 48%, transparent 50%);
  background-size: 56px 56px, 56px 56px, 40px 40px;
}
.stable-chat-header,
.stable-chat-sidebar-header {
  background: var(--bg-header);
  border-bottom: 1px solid var(--border-subtle);
}
.stable-chat-column {
  max-width: 52rem;
}
.stable-msg-assistant,
.stable-msg-user {
  position: relative;
  border: 0;
  border-radius: 0.55rem;
  padding: 0.55rem 0.85rem 0.65rem;
  max-width: min(86%, 43rem);
  box-shadow: 0 1px 0.75px rgba(11, 20, 26, 0.22);
}
.stable-msg-assistant {
  background: var(--relay-in, var(--bg-surface-2));
  border-top-left-radius: 0;
  margin-right: auto;
}
.stable-msg-user {
  background: var(--relay-out, color-mix(in srgb, var(--accent) 26%, var(--bg-surface)));
  color: var(--relay-out-fg, var(--text-primary));
  border-top-right-radius: 0;
  margin-left: auto;
}
.stable-msg-user .stable-msg-name::after {
  content: "  ✓✓";
  color: var(--accent-soft);
  font-weight: 700;
  letter-spacing: -0.14em;
  margin-left: 0.3rem;
}
.stable-msg-assistant::before,
.stable-msg-user::before {
  content: "";
  position: absolute;
  top: 0;
  width: 9px;
  height: 13px;
  pointer-events: none;
}
.stable-msg-assistant::before {
  left: -9px;
  background: var(--relay-in, var(--bg-surface-2));
  clip-path: polygon(100% 0, 0 0, 100% 100%);
}
.stable-msg-user::before {
  right: -9px;
  background: var(--relay-out, color-mix(in srgb, var(--accent) 26%, var(--bg-surface)));
  clip-path: polygon(0 0, 100% 0, 0 100%);
}
.stable-composer-dock {
  background: var(--bg-header);
  border-top: 0;
  padding: 0.48rem 0.8rem 0.62rem;
}
.stable-composer-box {
  border-radius: 1.6rem;
  border: 0;
  background: var(--bg-input);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
}
.stable-composer-box button[aria-label*="Send"] {
  border-radius: 9999px;
  background: var(--accent);
  color: var(--accent-fg);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 0.85rem;
  border-color: var(--border-subtle);
}
.stable-char-card:hover,
.stable-picker-card:hover {
  border-color: var(--accent);
}
.stable-modal-panel {
  border-radius: 1rem;
  border: 1px solid var(--border-strong);
  box-shadow: 0 22px 54px rgba(0, 0, 0, 0.4);
}
.stable-switch {
  border-radius: 9999px;
  border-width: 1.5px;
  border-color: var(--text-muted);
  background: transparent;
}
.stable-switch-on {
  border-color: var(--accent);
  background: var(--accent);
}
.stable-switch-thumb {
  background: var(--text-muted);
}
.stable-switch-on .stable-switch-thumb {
  background: var(--accent-fg);
}
[role="menu"],
[role="listbox"] {
  border-radius: 0.75rem;
  border: 1px solid var(--border-strong);
  background: var(--bg-header);
}`,
  },
  {
    id: 'strife',
    label: 'Strife',
    tagline: 'Tiered channel lounge',
    description:
      'Tiered slate workstation rail on desktop, #channel-style header chrome, cobalt highlights, flat full-bleed rows with floating hover toolbars, and wide dock.',
    isAppClone: true,
    defaultFontId: 'dm-sans',
    defaultProseColors: {
      dark: {
        proseColor: '#dbdee1',
        quoteColor: '#949cf7',
        actionColor: '#949ba4',
        boldColor: '#ffffff',
        codeColor: '#23a55a',
      },
      light: {
        proseColor: '#2e3338',
        quoteColor: '#4752c4',
        actionColor: '#5c5e66',
        boldColor: '#060607',
        codeColor: '#1a7f37',
      },
    },
    previewKind: 'strife',
    defaultPalette: {
      swatches: ['#313338', '#2b2d31', '#5865f2'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#ffffff', '#f2f3f5', '#5865f2'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #313338;
  --bg-header: #2b2d31;
  --bg-surface: #2b2d31;
  --bg-surface-2: #1e1f22;
  --bg-input: #383a40;
  --bg-hover: rgba(78, 80, 88, 0.36);
  --bg-active: #404249;
  --border-subtle: rgba(255, 255, 255, 0.07);
  --border-strong: rgba(255, 255, 255, 0.16);
  --text-primary: #dbdee1;
  --text-secondary: #b5bac1;
  --text-muted: #949ba4;
  --accent: #5865f2;
  --accent-hover: #4752c4;
  --accent-fg: #ffffff;
  --accent-soft: #949cf7;
  --danger: #f23f42;
  --danger-bg: #362023;
  --ring-avatar: rgba(88, 101, 242, 0.35);
  --scroll-thumb: #1a1b1e;
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #ffffff;
  --bg-header: #f2f3f5;
  --bg-surface: #f2f3f5;
  --bg-surface-2: #e3e5e8;
  --bg-input: #ebedef;
  --bg-hover: rgba(116, 127, 141, 0.14);
  --bg-active: #e3e5e8;
  --border-subtle: rgba(6, 6, 7, 0.09);
  --border-strong: rgba(6, 6, 7, 0.18);
  --text-primary: #2e3338;
  --text-secondary: #4e5058;
  --text-muted: #5c5e66;
  --accent: #5865f2;
  --accent-hover: #4752c4;
  --accent-fg: #ffffff;
  --accent-soft: #4752c4;
  --danger: #da373c;
  --danger-bg: #feecec;
  --ring-avatar: rgba(88, 101, 242, 0.28);
  --scroll-thumb: rgba(0, 0, 0, 0.2);
}
@media (min-width: 768px) {
  .stable-shell {
    flex-direction: row;
  }
  .stable-header {
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    width: 13rem;
    height: 100%;
    padding: 0.7rem 0.5rem;
    gap: 0.7rem;
    border-bottom: 0;
    border-right: 1px solid var(--border-subtle);
    background: var(--bg-surface-2);
    overflow-y: auto;
  }
  .stable-brand {
    padding: 0.2rem 0.45rem 0.6rem;
    border-bottom: 1px solid var(--border-subtle);
  }
  .stable-nav {
    flex-direction: column;
    align-items: stretch;
    width: 100%;
    flex: 1 1 0%;
    gap: 0.18rem;
  }
  .stable-nav-tab {
    width: 100%;
    justify-content: flex-start;
    height: 2.25rem;
    border-radius: 0.35rem;
    border-bottom: 0;
    padding-inline: 0.6rem;
  }
  .stable-nav-tab-active {
    background: var(--bg-active);
    color: var(--text-primary);
    border-bottom: 0;
  }
  .stable-main {
    flex: 1 1 0%;
    min-width: 0;
    height: 100%;
  }
}
.stable-chat-header,
.stable-chat-sidebar-header {
  background: var(--bg-app);
  border-bottom: 1px solid var(--border-subtle);
}
.stable-chat-column {
  max-width: 100%;
  padding-inline: 0.35rem;
}
.stable-chat-header h1::before,
.stable-chat-header h2::before {
  content: "# ";
  color: var(--text-muted);
  font-weight: 500;
}
.stable-msg-assistant,
.stable-msg-user {
  border: 0 !important;
  border-radius: 0.25rem !important;
  background: transparent !important;
  box-shadow: none !important;
  padding: 0.46rem 0.9rem !important;
  margin: 0 !important;
  max-width: 100% !important;
}
.stable-msg-assistant:hover,
.stable-msg-user:hover {
  background: var(--bg-hover) !important;
}
.stable-msg-user .stable-msg-name {
  color: var(--accent-soft);
}
.stable-msg-name {
  font-weight: 600;
}
.stable-msg-actions {
  border: 1px solid var(--border-subtle);
  background: var(--bg-header);
  border-radius: 0.4rem;
  padding: 0.12rem;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
}
.stable-composer-dock {
  background: var(--bg-app);
  border-top: 0;
  padding: 0.25rem 1rem 0.95rem;
}
.stable-composer-box {
  border: 0;
  border-radius: 0.55rem;
  background: var(--bg-input);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 0.5rem;
  border-color: var(--border-subtle);
}
.stable-char-card:hover,
.stable-picker-card:hover {
  background: var(--bg-active);
  border-color: var(--accent);
}
.stable-modal-panel {
  border-radius: 0.6rem;
  border: 1px solid var(--border-strong);
  box-shadow: 0 20px 56px rgba(0, 0, 0, 0.48);
}
.stable-switch {
  border-radius: 0.35rem;
  border-width: 0;
  background: #80848e;
}
.stable-switch-on {
  background: #23a55a;
}
.stable-switch-thumb {
  border-radius: 0.22rem;
  background: #ffffff;
}
[role="menu"],
[role="listbox"] {
  border-radius: 0.4rem;
  background: var(--bg-surface-2);
  border: 1px solid var(--border-subtle);
}
:is(.stable-shell, .stable-modal-panel) button[class*="bg-[var(--accent)]"]:not(.stable-picker-card) {
  border-radius: 0.3rem;
}`,
  },
  {
    id: 'telegraph',
    label: 'Telegraph',
    tagline: 'Dusk & spring messenger',
    description:
      'Atmospheric dusk or spring wallpaper gradient, asymmetric cloud bubbles, cerulean accents, soft floating cards, and rounded compose dock.',
    isAppClone: true,
    defaultFontId: 'lexend',
    defaultProseColors: {
      dark: {
        proseColor: '#f5f5f5',
        quoteColor: '#64b5ef',
        actionColor: '#9eb1c4',
        boldColor: '#ffffff',
        codeColor: '#7ce38b',
      },
      light: {
        proseColor: '#111827',
        quoteColor: '#1d6ec9',
        actionColor: '#52606d',
        boldColor: '#000000',
        codeColor: '#15803d',
      },
    },
    previewKind: 'telegraph',
    defaultPalette: {
      swatches: ['#0e1621', '#182533', '#5288c1'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#c8dfc8', '#effdde', '#3390ec'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #0e1621;
  --bg-header: #17212b;
  --bg-surface: #17212b;
  --bg-surface-2: #182533;
  --bg-input: #17212b;
  --bg-hover: rgba(255, 255, 255, 0.06);
  --bg-active: #2b5278;
  --border-subtle: rgba(255, 255, 255, 0.08);
  --border-strong: rgba(255, 255, 255, 0.16);
  --text-primary: #f5f5f5;
  --text-secondary: #c9d5e2;
  --text-muted: #7e8d9c;
  --accent: #5288c1;
  --accent-hover: #679fd9;
  --accent-fg: #ffffff;
  --accent-soft: #64b5ef;
  --danger: #e55959;
  --danger-bg: #2e1b1f;
  --ring-avatar: rgba(100, 181, 239, 0.28);
  --scroll-thumb: rgba(255, 255, 255, 0.2);
  --tg-in: #182533;
  --tg-out: #2b5278;
  --tg-bg: radial-gradient(circle at 20% 20%, #162638 0%, #0e1621 55%, #0c131d 100%);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #dce8d4;
  --bg-header: #ffffff;
  --bg-surface: #ffffff;
  --bg-surface-2: #f4f4f5;
  --bg-input: #ffffff;
  --bg-hover: rgba(0, 0, 0, 0.05);
  --bg-active: #effdde;
  --border-subtle: rgba(0, 0, 0, 0.08);
  --border-strong: rgba(0, 0, 0, 0.16);
  --text-primary: #111827;
  --text-secondary: #374151;
  --text-muted: #6b7280;
  --accent: #3390ec;
  --accent-hover: #247dd6;
  --accent-fg: #ffffff;
  --accent-soft: #1d6ec9;
  --danger: #e53935;
  --danger-bg: #ffebee;
  --ring-avatar: rgba(51, 144, 236, 0.22);
  --scroll-thumb: rgba(0, 0, 0, 0.2);
  --tg-in: #ffffff;
  --tg-out: #effdde;
  --tg-bg: linear-gradient(155deg, #c9e2c1 0%, #e1eccb 48%, #c6dfda 100%);
}
.stable-header {
  background: var(--bg-header);
  border-bottom: 1px solid var(--border-subtle);
}
.stable-nav-tab {
  border-radius: 0.75rem;
  border-bottom: 0;
  height: 2.15rem;
}
.stable-nav-tab-active {
  background: color-mix(in srgb, var(--accent) 20%, transparent);
  color: var(--accent-soft);
  border-bottom: 0;
}
.stable-chat-scroll {
  background-color: var(--bg-app);
  background-image: var(--tg-bg, none);
}
.stable-chat-header,
.stable-chat-sidebar-header {
  background: var(--bg-header);
  border-bottom: 1px solid var(--border-subtle);
}
.stable-chat-column {
  max-width: 48rem;
}
.stable-msg-assistant,
.stable-msg-user {
  border: 0;
  padding: 0.62rem 0.94rem;
  max-width: min(85%, 40rem);
  box-shadow: 0 1px 2.5px rgba(0, 0, 0, 0.16);
}
.stable-msg-assistant {
  background: var(--tg-in, var(--bg-surface-2));
  border-radius: 1.1rem 1.1rem 1.1rem 0.28rem;
  margin-right: auto;
}
.stable-msg-user {
  background: var(--tg-out, var(--bg-active));
  border-radius: 1.1rem 1.1rem 0.28rem 1.1rem;
  margin-left: auto;
}
.stable-msg-actions {
  border-radius: 0.75rem;
  background: color-mix(in srgb, var(--bg-header) 92%, transparent);
}
.stable-composer-dock {
  background: transparent;
  border-top: 0;
  padding: 0.45rem 0.85rem 0.75rem;
}
.stable-composer-box {
  border-radius: 1.4rem;
  border: 1px solid var(--border-subtle);
  background: var(--bg-input);
  box-shadow: 0 6px 22px rgba(0, 0, 0, 0.18);
}
.stable-composer-box button[aria-label*="Send"] {
  border-radius: 9999px;
  background: var(--accent);
  color: #ffffff;
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 1rem;
  border-color: var(--border-subtle);
}
.stable-modal-panel {
  border-radius: 1.15rem;
  border: 1px solid var(--border-strong);
  box-shadow: 0 22px 58px rgba(0, 0, 0, 0.42);
}
.stable-switch {
  border-radius: 9999px;
  border-width: 1.5px;
  border-color: var(--border-strong);
  background: var(--bg-surface-2);
}
.stable-switch-on {
  border-color: var(--accent);
  background: var(--accent);
}
.stable-switch-thumb {
  background: var(--bg-header);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.26);
}
[role="menu"],
[role="listbox"] {
  border-radius: 0.85rem;
  border: 1px solid var(--border-subtle);
}`,
  },
  {
    id: 'manuscript',
    label: 'Manuscript',
    tagline: 'Literary novel edition',
    description:
      'Pure editorial book reading column with quiet serif prose, borderless chapter-rule turn breaks, generous measure, and zero chat-bubble noise.',
    isAppClone: true,
    defaultFontId: 'bookerly',
    defaultProseColors: {
      dark: {
        proseColor: '#f1e9dc',
        quoteColor: '#e2c896',
        actionColor: '#a89a87',
        boldColor: '#fffaf0',
        codeColor: '#98c379',
      },
      light: {
        proseColor: '#241e18',
        quoteColor: '#8b5e34',
        actionColor: '#736556',
        boldColor: '#120e0b',
        codeColor: '#3f6212',
      },
    },
    previewKind: 'manuscript',
    defaultPalette: {
      swatches: ['#151210', '#1e1a16', '#c9a66b'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#f8f3e9', '#fdfbf7', '#8b5e34'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #151210;
  --bg-header: #1a1613;
  --bg-surface: #1e1a16;
  --bg-surface-2: #26211c;
  --bg-input: #1a1613;
  --bg-hover: rgba(255, 244, 224, 0.05);
  --bg-active: #2e261f;
  --border-subtle: rgba(232, 213, 181, 0.12);
  --border-strong: rgba(232, 213, 181, 0.24);
  --text-primary: #f1e9dc;
  --text-secondary: #d4c6b2;
  --text-muted: #9a8d7d;
  --accent: #c9a66b;
  --accent-hover: #dab980;
  --accent-fg: #151210;
  --accent-soft: #e2c896;
  --danger: #e07a5f;
  --danger-bg: #2d1b18;
  --ring-avatar: rgba(201, 166, 107, 0.3);
  --scroll-thumb: rgba(232, 213, 181, 0.24);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #f8f3e9;
  --bg-header: #f2ebdd;
  --bg-surface: #fdfbf7;
  --bg-surface-2: #f1e9da;
  --bg-input: #fdfbf7;
  --bg-hover: rgba(45, 36, 26, 0.05);
  --bg-active: #ede3d1;
  --border-subtle: rgba(45, 36, 26, 0.12);
  --border-strong: rgba(45, 36, 26, 0.24);
  --text-primary: #241e18;
  --text-secondary: #4a3f35;
  --text-muted: #7c6f62;
  --accent: #8b5e34;
  --accent-hover: #734c28;
  --accent-fg: #fdfbf7;
  --accent-soft: #8b5e34;
  --danger: #b44132;
  --danger-bg: #faecea;
  --ring-avatar: rgba(139, 94, 52, 0.25);
  --scroll-thumb: rgba(45, 36, 26, 0.24);
}
.stable-shell {
  background: var(--bg-app);
}
.stable-header {
  background: var(--bg-header);
  border-bottom: 1px solid var(--border-subtle);
}
.stable-nav-tab {
  font-family: Georgia, "Palatino Linotype", serif;
  border-radius: 0;
  border-bottom: 1.5px solid transparent;
}
.stable-nav-tab-active {
  background: transparent;
  color: var(--accent);
  border-bottom: 1.5px solid var(--accent);
}
.stable-chat-column {
  max-width: 44rem;
}
.stable-msg-assistant,
.stable-msg-user {
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  padding: 1.25rem 0.25rem !important;
  border-bottom: 1px solid var(--border-subtle) !important;
}
.stable-msg-name {
  font-family: Georgia, serif;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  font-size: 0.7rem;
  color: var(--accent);
}
.stable-prose {
  line-height: 1.85;
}
.stable-composer-dock {
  background: var(--bg-app);
  border-top: 1px solid var(--border-subtle);
  padding-block: 0.65rem;
}
.stable-composer-box {
  border-radius: 0.35rem;
  border: 1px solid var(--border-strong);
  background: var(--bg-surface);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 0.25rem;
  border-color: var(--border-subtle);
  box-shadow: none;
}
.stable-modal-panel {
  border-radius: 0.35rem;
  border: 1px solid var(--border-strong);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.38);
}`,
  },
  {
    id: 'wireframe',
    label: 'Wireframe',
    tagline: 'CAD blueprint schematic',
    description:
      'Translucent drafting blueprint over dual-scale coordinate grids, dashed 1px skeletons, L-bracket corner ticks, and precision mono geometry.',
    defaultFontId: 'jetbrains-mono',
    defaultProseColors: {
      dark: {
        proseColor: '#e0f2fe',
        quoteColor: '#38bdf8',
        actionColor: '#7aa2cc',
        boldColor: '#ffffff',
        codeColor: '#fbbf24',
      },
      light: {
        proseColor: '#0c2340',
        quoteColor: '#0284c7',
        actionColor: '#47688a',
        boldColor: '#04101d',
        codeColor: '#b45309',
      },
    },
    previewKind: 'wireframe',
    defaultPalette: {
      swatches: ['#060b12', '#0b1320', '#38bdf8'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#edf6fd', '#ffffff', '#0284c7'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #060b12;
  --bg-header: #08101b;
  --bg-surface: #0b1320;
  --bg-surface-2: #0f192b;
  --bg-input: #050a11;
  --bg-hover: rgba(56, 189, 248, 0.08);
  --bg-active: #0d2238;
  --border-subtle: rgba(56, 189, 248, 0.24);
  --border-strong: rgba(56, 189, 248, 0.58);
  --text-primary: #e0f2fe;
  --text-secondary: #93c5fd;
  --text-muted: #5b82a8;
  --accent: #38bdf8;
  --accent-hover: #7dd3fc;
  --accent-fg: #04101d;
  --accent-soft: #7dd3fc;
  --danger: #fb7185;
  --danger-bg: #26101b;
  --ring-avatar: rgba(56, 189, 248, 0.45);
  --scroll-thumb: rgba(56, 189, 248, 0.35);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #edf6fd;
  --bg-header: #e0effb;
  --bg-surface: #ffffff;
  --bg-surface-2: #e6f2fc;
  --bg-input: #f8fcff;
  --bg-hover: rgba(2, 132, 199, 0.08);
  --bg-active: #d1e9fb;
  --border-subtle: rgba(2, 132, 199, 0.24);
  --border-strong: rgba(2, 132, 199, 0.55);
  --text-primary: #0c2340;
  --text-secondary: #1e4b7a;
  --text-muted: #4b749e;
  --accent: #0284c7;
  --accent-hover: #0369a1;
  --accent-fg: #ffffff;
  --accent-soft: #0369a1;
  --danger: #dc2626;
  --danger-bg: #fee2e2;
  --ring-avatar: rgba(2, 132, 199, 0.4);
  --scroll-thumb: rgba(2, 132, 199, 0.32);
}
.stable-shell,
.stable-modal-panel {
  font-family: var(--font-mono), ui-monospace, monospace;
}
.stable-shell {
  background-color: var(--bg-app);
  background-image:
    linear-gradient(to right, color-mix(in srgb, var(--accent) 12%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in srgb, var(--accent) 12%, transparent) 1px, transparent 1px),
    linear-gradient(to right, color-mix(in srgb, var(--accent) 4.5%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in srgb, var(--accent) 4.5%, transparent) 1px, transparent 1px);
  background-size: 96px 96px, 96px 96px, 24px 24px, 24px 24px;
}
.stable-view,
.stable-chat-main {
  background: transparent;
}
.stable-header,
.stable-chat-header,
.stable-chat-sidebar-header {
  background: color-mix(in srgb, var(--bg-header) 82%, transparent);
  border-bottom: 1px dashed var(--border-strong);
  backdrop-filter: blur(8px);
}
.stable-brand {
  border: 1px solid var(--border-strong);
  padding: 0.22rem 0.5rem;
  border-radius: 0;
}
.stable-nav-tab {
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: 0.72rem;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  border-radius: 0;
  border: 1px dashed transparent;
  height: 2.15rem;
}
.stable-nav-tab:hover {
  border-color: var(--border-subtle);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}
.stable-nav-tab-active {
  border: 1px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 15%, transparent);
  color: var(--accent);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 0;
  border: 1px dashed var(--border-strong);
  background-color: color-mix(in srgb, var(--bg-surface) 44%, transparent);
  background-image:
    linear-gradient(var(--accent), var(--accent)),
    linear-gradient(var(--accent), var(--accent)),
    linear-gradient(var(--accent), var(--accent)),
    linear-gradient(var(--accent), var(--accent)),
    linear-gradient(var(--accent), var(--accent)),
    linear-gradient(var(--accent), var(--accent)),
    linear-gradient(var(--accent), var(--accent)),
    linear-gradient(var(--accent), var(--accent));
  background-size: 9px 1px, 1px 9px, 9px 1px, 1px 9px, 9px 1px, 1px 9px, 9px 1px, 1px 9px;
  background-position: 0 0, 0 0, 100% 0, 100% 0, 0 100%, 0 100%, 100% 100%, 100% 100%;
  background-repeat: no-repeat;
  box-shadow: none;
}
.stable-char-card:hover,
.stable-picker-card:hover {
  border-style: solid;
  border-color: var(--accent);
  background-color: color-mix(in srgb, var(--accent) 9%, transparent);
}
.stable-msg-assistant {
  padding: 0.9rem 1.1rem;
  border-radius: 0;
  border: 1px dashed var(--border-subtle);
  background: color-mix(in srgb, var(--bg-surface) 42%, transparent);
}
.stable-msg-user {
  border-radius: 0;
  border: 1px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
.stable-msg-name,
.stable-prose {
  font-family: var(--font-mono), ui-monospace, monospace;
}
.stable-msg-name::before {
  content: "[";
  color: var(--accent);
}
.stable-msg-name::after {
  content: "]";
  color: var(--accent);
}
.stable-composer-dock {
  background: color-mix(in srgb, var(--bg-header) 82%, transparent);
  border-top: 1px dashed var(--border-strong);
}
.stable-composer-box {
  border-radius: 0;
  border: 1px solid var(--border-strong);
  background: color-mix(in srgb, var(--bg-app) 76%, transparent);
}
.stable-composer-box:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}
.stable-modal-panel {
  border-radius: 0;
  border: 1px solid var(--accent);
  background: color-mix(in srgb, var(--bg-app) 94%, transparent);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 12%, transparent), 0 24px 60px rgba(0, 0, 0, 0.5);
}
[role="menu"],
[role="listbox"] {
  border-radius: 0;
  border: 1px dashed var(--accent);
  background: color-mix(in srgb, var(--bg-app) 96%, transparent);
}
:is(.stable-shell, .stable-modal-panel) :is(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="color"]), textarea, select) {
  font-family: var(--font-mono), ui-monospace, monospace;
  border-radius: 0;
  border: 1px dashed var(--border-strong);
  background-color: color-mix(in srgb, var(--bg-app) 80%, transparent);
}
:is(.stable-shell, .stable-modal-panel) button[class*="px-3"],
:is(.stable-shell, .stable-modal-panel) button[class*="px-4"],
:is(.stable-shell, .stable-modal-panel) button[class*="px-5"],
:is(.stable-shell, .stable-modal-panel) button[class*="bg-[var(--accent)]"] {
  border-radius: 0;
}
::-webkit-scrollbar {
  width: 7px;
  height: 7px;
}
::-webkit-scrollbar-thumb {
  border-radius: 0;
  background: var(--border-strong);
}`,
  },
  {
    id: 'liquid-glass',
    label: 'Liquid Glass',
    tagline: 'Specular frosted capsule',
    description:
      'Aurora caustics, crisp frosted refraction header and composer pills, bright specular edge highlights, and airy floating cards.',
    defaultFontId: 'dm-sans',
    defaultProseColors: {
      dark: {
        proseColor: '#f0f9ff',
        quoteColor: '#5eead4',
        actionColor: '#8ab4d4',
        boldColor: '#ffffff',
        codeColor: '#93c5fd',
      },
      light: {
        proseColor: '#0c273b',
        quoteColor: '#0f766e',
        actionColor: '#4c6e85',
        boldColor: '#031521',
        codeColor: '#1d4ed8',
      },
    },
    previewKind: 'liquid',
    defaultPalette: {
      swatches: ['#050c17', '#0e1d30', '#5eead4'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#eaf6ff', '#ffffff', '#0d9488'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #050c17;
  --bg-header: #0a1626;
  --bg-surface: #0e1d30;
  --bg-surface-2: #14273f;
  --bg-input: #071220;
  --bg-hover: rgba(148, 226, 255, 0.08);
  --bg-active: #163047;
  --border-subtle: rgba(186, 230, 253, 0.16);
  --border-strong: rgba(186, 230, 253, 0.34);
  --text-primary: #f0f9ff;
  --text-secondary: #bae6fd;
  --text-muted: #7aa3c4;
  --accent: #5eead4;
  --accent-hover: #99f6e4;
  --accent-fg: #04131c;
  --accent-soft: #93c5fd;
  --danger: #fb7185;
  --danger-bg: #2a1220;
  --ring-avatar: rgba(186, 230, 253, 0.34);
  --scroll-thumb: rgba(186, 230, 253, 0.3);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #eaf6ff;
  --bg-header: #f4fbff;
  --bg-surface: #ffffff;
  --bg-surface-2: #dff1fd;
  --bg-input: #ffffff;
  --bg-hover: rgba(13, 148, 136, 0.08);
  --bg-active: #ccf0ec;
  --border-subtle: rgba(12, 74, 110, 0.14);
  --border-strong: rgba(12, 74, 110, 0.28);
  --text-primary: #0c273b;
  --text-secondary: #224a66;
  --text-muted: #587c96;
  --accent: #0d9488;
  --accent-hover: #0f766e;
  --accent-fg: #ffffff;
  --accent-soft: #2563eb;
  --danger: #e11d48;
  --danger-bg: #ffe4e6;
  --ring-avatar: rgba(13, 148, 136, 0.26);
  --scroll-thumb: rgba(12, 74, 110, 0.22);
}
.stable-shell {
  background-color: var(--bg-app);
  background-image:
    radial-gradient(ellipse 68% 52% at 12% 10%, color-mix(in srgb, var(--accent) 26%, transparent), transparent 62%),
    radial-gradient(ellipse 62% 50% at 88% 16%, color-mix(in srgb, var(--accent-soft) 22%, transparent), transparent 60%),
    radial-gradient(ellipse 70% 52% at 52% 96%, color-mix(in srgb, var(--accent) 16%, transparent), transparent 64%);
}
.stable-view,
.stable-chat-main {
  background: transparent;
}
.stable-header {
  margin: 0.6rem 0.85rem 0.25rem;
  height: auto;
  min-height: 2.9rem;
  padding: 0.22rem 0.65rem 0.22rem 0.9rem;
  border-radius: 9999px;
  border: 1px solid color-mix(in srgb, var(--text-primary) 22%, var(--border-subtle));
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--text-primary) 11%, var(--bg-surface) 74%),
    color-mix(in srgb, var(--bg-header) 62%, transparent)
  );
  backdrop-filter: blur(24px) saturate(200%);
  -webkit-backdrop-filter: blur(24px) saturate(200%);
  box-shadow:
    0 12px 32px color-mix(in srgb, #000000 24%, transparent),
    inset 0 1px 0 color-mix(in srgb, var(--text-primary) 42%, transparent);
}
.stable-nav {
  gap: 0.22rem;
}
.stable-nav-tab {
  height: 2.2rem;
  border-radius: 9999px;
  border-bottom: 0;
  padding-inline: 0.85rem;
}
.stable-nav-tab-active {
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--accent) 28%, var(--text-primary) 14%),
    color-mix(in srgb, var(--accent) 16%, transparent)
  );
  border-bottom: 0;
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, var(--text-primary) 48%, transparent),
    0 4px 14px color-mix(in srgb, var(--accent) 22%, transparent);
}
.stable-chat-header,
.stable-chat-sidebar-header {
  margin: 0.4rem 0.85rem 0;
  border-radius: 1.35rem;
  border: 1px solid color-mix(in srgb, var(--text-primary) 18%, var(--border-subtle));
  background: color-mix(in srgb, var(--bg-header) 68%, transparent);
  backdrop-filter: blur(20px) saturate(190%);
  -webkit-backdrop-filter: blur(20px) saturate(190%);
}
.stable-chat-sidebar {
  background: color-mix(in srgb, var(--bg-app) 88%, transparent);
  backdrop-filter: blur(24px);
  -webkit-backdrop-filter: blur(24px);
}
.stable-composer-dock {
  background: transparent;
  border-top: 0;
  padding-top: 0.35rem;
  padding-bottom: 0.8rem;
}
.stable-composer-box {
  border-radius: 1.7rem;
  border: 1px solid color-mix(in srgb, var(--text-primary) 24%, var(--border-subtle));
  background: color-mix(in srgb, var(--bg-surface) 78%, transparent);
  backdrop-filter: blur(24px) saturate(200%);
  -webkit-backdrop-filter: blur(24px) saturate(200%);
  box-shadow:
    0 14px 34px color-mix(in srgb, #000000 24%, transparent),
    inset 0 1px 0 color-mix(in srgb, var(--text-primary) 38%, transparent);
}
.stable-composer-box:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 1.3rem;
  border-color: color-mix(in srgb, var(--text-primary) 18%, var(--border-subtle));
  background: linear-gradient(
    162deg,
    color-mix(in srgb, var(--text-primary) 8%, var(--bg-surface) 90%),
    color-mix(in srgb, var(--bg-surface) 84%, var(--bg-app))
  );
  box-shadow:
    0 8px 20px color-mix(in srgb, #000000 18%, transparent),
    inset 0 1px 0 color-mix(in srgb, var(--text-primary) 26%, transparent);
}
.stable-char-card:hover,
.stable-picker-card:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--accent) 60%, var(--text-primary) 20%);
}
.stable-msg-assistant {
  padding: 0.95rem 1.2rem;
  border-radius: 1.4rem 1.4rem 1.4rem 0.45rem;
  border: 1px solid color-mix(in srgb, var(--text-primary) 16%, var(--border-subtle));
  background: linear-gradient(
    165deg,
    color-mix(in srgb, var(--text-primary) 8%, var(--bg-surface) 92%),
    color-mix(in srgb, var(--bg-surface) 86%, var(--bg-app))
  );
  box-shadow:
    0 6px 18px color-mix(in srgb, #000000 14%, transparent),
    inset 0 1px 0 color-mix(in srgb, var(--text-primary) 24%, transparent);
}
.stable-msg-user {
  border-radius: 1.4rem 1.4rem 0.45rem 1.4rem;
  border: 1px solid color-mix(in srgb, var(--accent) 48%, var(--text-primary) 18%);
  background: linear-gradient(
    160deg,
    color-mix(in srgb, var(--accent) 24%, var(--bg-surface) 86%),
    color-mix(in srgb, var(--accent) 12%, var(--bg-surface) 88%)
  );
}
.stable-modal-panel {
  border-radius: 1.85rem;
  border: 1px solid color-mix(in srgb, var(--text-primary) 24%, var(--border-strong));
  background: color-mix(in srgb, var(--bg-surface) 92%, transparent);
  backdrop-filter: blur(22px) saturate(180%);
  -webkit-backdrop-filter: blur(22px) saturate(180%);
  box-shadow: 0 24px 64px color-mix(in srgb, #000000 42%, transparent);
}
[role="menu"],
[role="listbox"] {
  border-radius: 1.2rem;
  border: 1px solid color-mix(in srgb, var(--text-primary) 20%, var(--border-strong));
  background: color-mix(in srgb, var(--bg-surface) 92%, transparent);
}
:is(.stable-shell, .stable-modal-panel) button[class*="px-3"][class*="py-1.5"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="px-4"][class*="py-2"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="px-5"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="bg-[var(--accent)]"]:not(.stable-picker-card) {
  border-radius: 9999px;
}
@media (max-width: 767px) {
  .stable-header {
    margin: 0.4rem 0.45rem 0.15rem;
    padding: 0.15rem 0.45rem 0.15rem 0.7rem;
  }
  .stable-nav-tab {
    padding-inline: 0.55rem;
  }
}`,
  },
  {
    id: 'atelier-rail',
    label: 'Side Rail Atelier',
    tagline: 'Studio workstation',
    description:
      'Desktop left architectural sidebar rail paired with a clean mobile bottom bar, warm amber accents, and crisp editorial separation.',
    defaultFontId: 'calibri',
    defaultProseColors: {
      dark: {
        proseColor: '#f7efe6',
        quoteColor: '#f5b98b',
        actionColor: '#a89687',
        boldColor: '#ffffff',
        codeColor: '#a7d1a0',
      },
      light: {
        proseColor: '#261a12',
        quoteColor: '#b45309',
        actionColor: '#756154',
        boldColor: '#120b06',
        codeColor: '#15803d',
      },
    },
    previewKind: 'rail',
    defaultPalette: {
      swatches: ['#12100e', '#1c1815', '#e09153'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#f8f3ec', '#ffffff', '#c26b2a'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #12100e;
  --bg-header: #161310;
  --bg-surface: #1c1815;
  --bg-surface-2: #241f1b;
  --bg-input: #100e0c;
  --bg-hover: rgba(255, 240, 224, 0.05);
  --bg-active: #2c221b;
  --border-subtle: rgba(255, 232, 208, 0.09);
  --border-strong: rgba(255, 232, 208, 0.2);
  --text-primary: #f7efe6;
  --text-secondary: #d4c5b6;
  --text-muted: #98887a;
  --accent: #e09153;
  --accent-hover: #eba670;
  --accent-fg: #140d07;
  --accent-soft: #f5b98b;
  --danger: #e57373;
  --danger-bg: #291616;
  --ring-avatar: rgba(224, 145, 83, 0.28);
  --scroll-thumb: rgba(247, 239, 230, 0.18);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #f8f3ec;
  --bg-header: #efe7dc;
  --bg-surface: #ffffff;
  --bg-surface-2: #f1e9de;
  --bg-input: #fcfaf6;
  --bg-hover: rgba(38, 26, 18, 0.05);
  --bg-active: #efe0d1;
  --border-subtle: rgba(38, 26, 18, 0.12);
  --border-strong: rgba(38, 26, 18, 0.24);
  --text-primary: #261a12;
  --text-secondary: #523e31;
  --text-muted: #7f6b5d;
  --accent: #c26b2a;
  --accent-hover: #a6581f;
  --accent-fg: #ffffff;
  --accent-soft: #b45309;
  --danger: #c53030;
  --danger-bg: #fff5f5;
  --ring-avatar: rgba(194, 107, 42, 0.24);
  --scroll-thumb: rgba(38, 26, 18, 0.2);
}
.stable-shell {
  background-image: linear-gradient(
    180deg,
    color-mix(in srgb, var(--bg-header) 45%, var(--bg-app)),
    var(--bg-app) 34%
  );
}
@media (min-width: 768px) {
  .stable-shell {
    flex-direction: row;
  }
  .stable-header {
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    width: 13.75rem;
    height: 100%;
    padding: 1rem 0.75rem 0.9rem;
    gap: 0.95rem;
    border-bottom: 0;
    border-right: 1px solid var(--border-strong);
    background: var(--bg-header);
    overflow-y: auto;
  }
  .stable-brand {
    padding: 0.35rem 0.65rem 0.75rem;
    border-bottom: 1px solid var(--border-subtle);
    justify-content: flex-start;
  }
  .stable-nav {
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    width: 100%;
    flex: 1 1 0%;
    overflow-y: auto;
    gap: 0.25rem;
  }
  .stable-nav-tab {
    width: 100%;
    min-height: 2.5rem;
    justify-content: flex-start;
    padding: 0.5rem 0.8rem;
    border-radius: 0.7rem;
    border-bottom: 0;
  }
  .stable-nav-tab-active {
    border-bottom: 0;
    border-left: 3px solid var(--accent);
    background: var(--bg-active);
    color: var(--text-primary);
  }
  .stable-main {
    flex: 1 1 0%;
    min-width: 0;
    height: 100%;
  }
}
@media (max-width: 767px) {
  .stable-main { order: 1; }
  .stable-header {
    order: 2;
    border-bottom: 0;
    border-top: 1px solid var(--border-strong);
    height: 3.15rem;
  }
  .stable-nav-tab { border-bottom: 0; border-top: 2px solid transparent; }
  .stable-nav-tab-active { border-bottom: 0; border-top: 2px solid var(--accent); }
}
.stable-chat-header,
.stable-chat-sidebar-header {
  background: var(--bg-header);
  border-bottom: 1px solid var(--border-strong);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 0.9rem;
  border-color: var(--border-strong);
}
.stable-char-card:hover,
.stable-picker-card:hover {
  transform: translateY(-2px);
  border-color: var(--accent);
}
.stable-msg-assistant {
  padding: 0.85rem 1.05rem;
  border: 1px solid var(--border-subtle);
  border-radius: 0.75rem;
  background: color-mix(in srgb, var(--bg-surface) 84%, transparent);
}
.stable-msg-user {
  border-radius: 0.75rem;
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border-strong));
  background: var(--bg-active);
}
.stable-composer-dock {
  border-top: 1px solid var(--border-strong);
  background: var(--bg-header);
}
.stable-composer-box {
  border-radius: 0.85rem;
  border-color: var(--border-strong);
  background: var(--bg-input);
}
.stable-modal-panel {
  border-radius: 1rem;
  border: 1px solid var(--border-strong);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.44);
}`,
  },
  {
    id: 'floating-dock',
    label: 'Bottom Dock',
    tagline: 'Thumb-first floating capsule',
    description:
      'Relocates navigation to a centered floating bottom capsule on desktop and mobile with directional coral bubbles and tactile pill controls.',
    defaultFontId: 'trebuchet',
    defaultProseColors: {
      dark: {
        proseColor: '#f1f5f9',
        quoteColor: '#fca5a5',
        actionColor: '#94a3b8',
        boldColor: '#ffffff',
        codeColor: '#6ee7b7',
      },
      light: {
        proseColor: '#1e293b',
        quoteColor: '#e11d48',
        actionColor: '#64748b',
        boldColor: '#0f172a',
        codeColor: '#047857',
      },
    },
    previewKind: 'dock',
    defaultPalette: {
      swatches: ['#090d1a', '#131a2f', '#ff6b6b'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#f6f7fb', '#ffffff', '#e11d48'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #090d1a;
  --bg-header: #0f1528;
  --bg-surface: #131a2f;
  --bg-surface-2: #1a233d;
  --bg-input: #0a0f1f;
  --bg-hover: rgba(255, 255, 255, 0.06);
  --bg-active: #271f33;
  --border-subtle: rgba(148, 163, 184, 0.14);
  --border-strong: rgba(148, 163, 184, 0.28);
  --text-primary: #f1f5f9;
  --text-secondary: #cbd5e1;
  --text-muted: #7e8da6;
  --accent: #ff6b6b;
  --accent-hover: #ff8585;
  --accent-fg: #1a0709;
  --accent-soft: #fca5a5;
  --danger: #f43f5e;
  --danger-bg: #2a121b;
  --ring-avatar: rgba(255, 107, 107, 0.34);
  --scroll-thumb: rgba(241, 245, 249, 0.2);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #f6f7fb;
  --bg-header: #eef0f7;
  --bg-surface: #ffffff;
  --bg-surface-2: #eef0f6;
  --bg-input: #ffffff;
  --bg-hover: rgba(15, 23, 42, 0.05);
  --bg-active: #ffe4e8;
  --border-subtle: rgba(15, 23, 42, 0.11);
  --border-strong: rgba(15, 23, 42, 0.22);
  --text-primary: #1e293b;
  --text-secondary: #475569;
  --text-muted: #64748b;
  --accent: #e11d48;
  --accent-hover: #be123c;
  --accent-fg: #ffffff;
  --accent-soft: #e11d48;
  --danger: #dc2626;
  --danger-bg: #fee2e2;
  --ring-avatar: rgba(225, 29, 72, 0.26);
  --scroll-thumb: rgba(15, 23, 42, 0.2);
}
.stable-shell {
  background-image: radial-gradient(
    ellipse 72% 48% at 50% 100%,
    color-mix(in srgb, var(--accent) 16%, transparent),
    transparent 65%
  );
}
.stable-main { order: 1; }
.stable-header {
  order: 2;
  align-self: center;
  width: fit-content;
  max-width: calc(100% - 1rem);
  height: auto;
  min-height: 2.95rem;
  margin: 0.35rem auto 0.6rem;
  padding: 0.25rem 0.5rem 0.25rem 0.8rem;
  border-radius: 9999px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 90%, transparent);
  background: color-mix(in srgb, var(--bg-header) 88%, var(--bg-surface));
  backdrop-filter: blur(20px) saturate(165%);
  -webkit-backdrop-filter: blur(20px) saturate(165%);
  box-shadow: 0 14px 36px color-mix(in srgb, #000000 28%, transparent);
}
.stable-nav { flex: 0 1 auto; gap: 0.16rem; }
.stable-nav-tab {
  height: 2.25rem;
  border-radius: 9999px;
  border-bottom: 0;
  padding-inline: 0.72rem;
}
.stable-nav-tab-active {
  border-bottom: 0;
  background: var(--accent);
  color: var(--accent-fg);
  box-shadow: 0 4px 14px color-mix(in srgb, var(--accent) 34%, transparent);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 1.35rem;
}
.stable-msg-assistant {
  padding: 0.85rem 1.15rem;
  border-radius: 1.45rem 1.45rem 1.45rem 0.35rem;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  max-width: 90%;
}
.stable-msg-user {
  margin-left: auto;
  max-width: 84%;
  border-radius: 1.45rem 1.45rem 0.35rem 1.45rem;
  background: color-mix(in srgb, var(--accent) 20%, var(--bg-surface));
  border-color: color-mix(in srgb, var(--accent) 44%, var(--border-subtle));
}
.stable-composer-dock {
  background: transparent;
  border-top: 0;
  padding-bottom: 0.25rem;
}
.stable-composer-box {
  border-radius: 9999px;
  padding-inline: 0.65rem;
  border-color: var(--border-strong);
  background: var(--bg-surface);
  box-shadow: 0 8px 24px color-mix(in srgb, #000000 18%, transparent);
}
.stable-modal-panel {
  border-radius: 1.85rem;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.42);
}
:is(.stable-shell, .stable-modal-panel) button[class*="px-3"][class*="py-1.5"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="px-4"][class*="py-2"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="bg-[var(--accent)]"]:not(.stable-picker-card) {
  border-radius: 9999px;
}`,
  },
  {
    id: 'vellum',
    label: 'Vellum Folio',
    tagline: 'Broadsheet print edition',
    description:
      'Pressed parchment or midnight folio paper, oxblood and brass accents, literary serif typography, 62ch measure, and double hairline rules.',
    defaultFontId: 'garamond',
    defaultProseColors: {
      dark: {
        proseColor: '#efe6d8',
        quoteColor: '#e08e79',
        actionColor: '#a8978a',
        boldColor: '#fff9f0',
        codeColor: '#a3be8c',
      },
      light: {
        proseColor: '#211711',
        quoteColor: '#9c3226',
        actionColor: '#6d5c50',
        boldColor: '#120b07',
        codeColor: '#3f6212',
      },
    },
    previewKind: 'vellum',
    defaultPalette: {
      swatches: ['#f3ece0', '#fcf9f2', '#9c3226'],
      isLight: true,
    },
    lightPalette: {
      swatches: ['#f3ece0', '#fcf9f2', '#9c3226'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: light;
  --bg-app: #f3ece0;
  --bg-header: #ebe1d0;
  --bg-surface: #fcf9f2;
  --bg-surface-2: #efe6d7;
  --bg-input: #faf6ee;
  --bg-hover: rgba(45, 31, 22, 0.05);
  --bg-active: #efe0d4;
  --border-subtle: rgba(45, 31, 22, 0.14);
  --border-strong: rgba(45, 31, 22, 0.3);
  --text-primary: #211711;
  --text-secondary: #4a3a30;
  --text-muted: #7b695c;
  --accent: #9c3226;
  --accent-hover: #7f261c;
  --accent-fg: #fffbf5;
  --accent-soft: #9c3226;
  --danger: #b91c1c;
  --danger-bg: #fef2f2;
  --ring-avatar: rgba(156, 50, 38, 0.24);
  --scroll-thumb: rgba(45, 31, 22, 0.22);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #f6f0e6;
  --bg-header: #efe6d8;
  --bg-surface: #fffdf8;
  --bg-surface-2: #f2eadc;
  --bg-input: #ffffff;
  --bg-hover: rgba(45, 31, 22, 0.05);
  --bg-active: #efe0d4;
  --border-subtle: rgba(45, 31, 22, 0.13);
  --border-strong: rgba(45, 31, 22, 0.28);
  --text-primary: #211711;
  --text-secondary: #4a3a30;
  --text-muted: #7b695c;
  --accent: #9c3226;
  --accent-hover: #7f261c;
  --accent-fg: #fffbf5;
  --accent-soft: #9c3226;
  --danger: #b91c1c;
  --danger-bg: #fef2f2;
  --ring-avatar: rgba(156, 50, 38, 0.24);
  --scroll-thumb: rgba(45, 31, 22, 0.22);
}
.stable-shell,
.stable-modal-panel {
  font-family: var(--font-display), Georgia, serif;
}
.stable-header {
  background: var(--bg-header);
  border-bottom: 3px double var(--border-strong);
}
.stable-nav-tab {
  letter-spacing: 0.03em;
  background: transparent;
  border-radius: 0;
}
.stable-nav-tab-active {
  background: transparent;
  color: var(--accent);
  border-bottom: 2px solid var(--accent);
}
.stable-chat-header,
.stable-chat-sidebar-header {
  background: var(--bg-header);
  border-bottom: 1px solid var(--border-strong);
}
.stable-chat-column {
  max-width: 62ch;
}
.stable-prose {
  line-height: 1.84;
  font-size: 1.04em;
}
.stable-msg-assistant {
  padding: 1.15rem 0;
  border-radius: 0;
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--border-strong) 48%, transparent);
  background: transparent;
}
.stable-msg-user {
  border-radius: 2px;
  border: 1px solid var(--border-strong);
  background: var(--bg-surface);
  box-shadow: none;
}
.stable-msg-name {
  letter-spacing: 0.08em;
  text-transform: uppercase;
  font-size: 0.72rem;
  color: var(--accent);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 3px;
  border-color: var(--border-strong);
  box-shadow: none;
}
.stable-composer-dock {
  background: var(--bg-header);
  border-top: 3px double var(--border-strong);
}
.stable-composer-box {
  border-radius: 3px;
  border-color: var(--border-strong);
  background: var(--bg-input);
}
.stable-modal-panel {
  border-radius: 3px;
  border: 1px solid var(--border-strong);
}
:is(.stable-shell, .stable-modal-panel) button[class*="px-3"][class*="py-1.5"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="px-4"][class*="py-2"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="bg-[var(--accent)]"]:not(.stable-picker-card) {
  border-radius: 2px;
}`,
  },
  {
    id: 'phosphor',
    label: 'Phosphor CRT',
    tagline: 'Retro 1984 terminal',
    description:
      'True green-phosphor CRT glow, horizontal scanlines, monospace across every screen, command-line > prefixes, and sharp 2px hardware frames.',
    defaultFontId: 'ui-monospace',
    defaultProseColors: {
      dark: {
        proseColor: '#d8ffe4',
        quoteColor: '#fbbf24',
        actionColor: '#56b576',
        boldColor: '#39ff7a',
        codeColor: '#67e8f9',
      },
      light: {
        proseColor: '#052e16',
        quoteColor: '#b45309',
        actionColor: '#166534',
        boldColor: '#022c22',
        codeColor: '#0e7490',
      },
    },
    previewKind: 'terminal',
    defaultPalette: {
      swatches: ['#030804', '#061108', '#39ff7a'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#ecfdf3', '#ffffff', '#15803d'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #030804;
  --bg-header: #050d07;
  --bg-surface: #061108;
  --bg-surface-2: #0a1b0d;
  --bg-input: #020603;
  --bg-hover: rgba(57, 255, 122, 0.08);
  --bg-active: #0c2613;
  --border-subtle: rgba(57, 255, 122, 0.24);
  --border-strong: rgba(57, 255, 122, 0.56);
  --text-primary: #d8ffe4;
  --text-secondary: #8ef5b0;
  --text-muted: #4b9463;
  --accent: #39ff7a;
  --accent-hover: #6eff9e;
  --accent-fg: #021206;
  --accent-soft: #86efac;
  --danger: #fb7185;
  --danger-bg: #260d14;
  --ring-avatar: rgba(57, 255, 122, 0.45);
  --scroll-thumb: rgba(57, 255, 122, 0.36);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #ecfdf3;
  --bg-header: #ddf7e8;
  --bg-surface: #ffffff;
  --bg-surface-2: #e3f6eb;
  --bg-input: #f8fefb;
  --bg-hover: rgba(21, 128, 61, 0.08);
  --bg-active: #ccebd9;
  --border-subtle: rgba(21, 128, 61, 0.24);
  --border-strong: rgba(21, 128, 61, 0.55);
  --text-primary: #052e16;
  --text-secondary: #14532d;
  --text-muted: #3d7553;
  --accent: #15803d;
  --accent-hover: #166534;
  --accent-fg: #ffffff;
  --accent-soft: #15803d;
  --danger: #be123c;
  --danger-bg: #ffe4e6;
  --ring-avatar: rgba(21, 128, 61, 0.35);
  --scroll-thumb: rgba(21, 128, 61, 0.35);
}
.stable-shell,
.stable-modal-panel {
  font-family: var(--font-mono), ui-monospace, monospace;
}
.stable-shell {
  background-image:
    radial-gradient(ellipse 90% 85% at 50% 50%, transparent 55%, color-mix(in srgb, #000000 32%, transparent) 100%),
    repeating-linear-gradient(
      to bottom,
      transparent 0px,
      transparent 2px,
      color-mix(in srgb, var(--accent) 4.5%, transparent) 2px,
      color-mix(in srgb, var(--accent) 4.5%, transparent) 4px
    );
}
.stable-header,
.stable-chat-header,
.stable-chat-sidebar-header {
  border-bottom: 1px dashed color-mix(in srgb, var(--accent) 55%, var(--border-strong));
  background: var(--bg-header);
}
.stable-brand {
  border: 1px solid color-mix(in srgb, var(--accent) 55%, transparent);
  padding: 0.22rem 0.45rem;
  border-radius: 2px;
}
.stable-nav-tab {
  font-family: var(--font-mono), ui-monospace, monospace;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  font-size: 0.7rem;
  border-radius: 0;
}
.stable-nav-tab-active {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent);
  border-bottom: 2px solid var(--accent);
}
.stable-msg-user {
  border-radius: 2px;
  border: 1px solid color-mix(in srgb, var(--accent) 60%, var(--border-strong));
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-surface));
}
.stable-msg-user .stable-msg-name::before {
  content: "> ";
  color: var(--accent);
}
.stable-msg-assistant {
  border-radius: 2px;
  border: 1px dashed color-mix(in srgb, var(--border-strong) 85%, transparent);
  padding: 0.8rem 1rem;
  background: color-mix(in srgb, var(--bg-surface) 58%, transparent);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card,
.stable-modal-panel,
[role="menu"],
[role="listbox"] {
  border-radius: 2px;
  border-color: color-mix(in srgb, var(--accent) 38%, var(--border-strong));
}
.stable-char-card:hover,
.stable-picker-card:hover {
  border-color: var(--accent);
  box-shadow: 0 0 14px color-mix(in srgb, var(--accent) 24%, transparent);
}
.stable-composer-dock {
  border-top: 1px dashed color-mix(in srgb, var(--accent) 55%, var(--border-strong));
  background: var(--bg-header);
}
.stable-composer-box {
  border-radius: 2px;
  border-color: color-mix(in srgb, var(--accent) 52%, var(--border-strong));
  background: var(--bg-input);
}
:is(.stable-shell, .stable-modal-panel) :is(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="color"]), textarea, select),
:is(.stable-shell, .stable-modal-panel) button[class*="px-3"][class*="py-1.5"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="px-4"][class*="py-2"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="bg-[var(--accent)]"]:not(.stable-picker-card) {
  border-radius: 2px;
}
::-webkit-scrollbar-thumb {
  border-radius: 0;
  background: color-mix(in srgb, var(--accent) 68%, transparent);
}`,
  },
  {
    id: 'prism-grid',
    label: 'Prism Bauhaus',
    tagline: 'Swiss neo-brutalist grid',
    description:
      'Gallery bone paper, ultramarine accent blocks, architectural blueprint grid, 2px ink borders, hard offset drop shadows, and press-in physics.',
    defaultFontId: 'verdana',
    defaultProseColors: {
      dark: {
        proseColor: '#f8fafc',
        quoteColor: '#60a5fa',
        actionColor: '#94a3b8',
        boldColor: '#facc15',
        codeColor: '#4ade80',
      },
      light: {
        proseColor: '#0f172a',
        quoteColor: '#1d4ed8',
        actionColor: '#475569',
        boldColor: '#dc2626',
        codeColor: '#15803d',
      },
    },
    previewKind: 'prism',
    defaultPalette: {
      swatches: ['#f2eee6', '#ffffff', '#1d4ed8'],
      isLight: true,
    },
    lightPalette: {
      swatches: ['#f2eee6', '#ffffff', '#1d4ed8'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: light;
  --bg-app: #f2eee6;
  --bg-header: #e8e2d5;
  --bg-surface: #ffffff;
  --bg-surface-2: #ede8dc;
  --bg-input: #ffffff;
  --bg-hover: rgba(15, 23, 42, 0.06);
  --bg-active: #dbeafe;
  --border-subtle: rgba(15, 23, 42, 0.24);
  --border-strong: #0f172a;
  --text-primary: #0f172a;
  --text-secondary: #334155;
  --text-muted: #5b6677;
  --accent: #1d4ed8;
  --accent-hover: #1e40af;
  --accent-fg: #ffffff;
  --accent-soft: #dc2626;
  --danger: #dc2626;
  --danger-bg: #fee2e2;
  --ring-avatar: rgba(15, 23, 42, 0.45);
  --scroll-thumb: rgba(15, 23, 42, 0.35);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #f2eee6;
  --bg-header: #e8e2d5;
  --bg-surface: #ffffff;
  --bg-surface-2: #ede8dc;
  --bg-input: #ffffff;
  --bg-hover: rgba(15, 23, 42, 0.06);
  --bg-active: #dbeafe;
  --border-subtle: rgba(15, 23, 42, 0.24);
  --border-strong: #0f172a;
  --text-primary: #0f172a;
  --text-secondary: #334155;
  --text-muted: #5b6677;
  --accent: #1d4ed8;
  --accent-hover: #1e40af;
  --accent-fg: #ffffff;
  --accent-soft: #dc2626;
  --danger: #dc2626;
  --danger-bg: #fee2e2;
  --ring-avatar: rgba(15, 23, 42, 0.45);
  --scroll-thumb: rgba(15, 23, 42, 0.35);
}
.stable-shell {
  background-image:
    linear-gradient(to right, color-mix(in srgb, var(--border-subtle) 58%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in srgb, var(--border-subtle) 58%, transparent) 1px, transparent 1px);
  background-size: 28px 28px;
}
.stable-header {
  border-bottom: 2px solid var(--border-strong);
  background: var(--bg-header);
  box-shadow: 0 4px 0 color-mix(in srgb, var(--border-strong) 38%, transparent);
}
.stable-nav-tab {
  height: 2.05rem;
  border-radius: 3px;
  border: 1.5px solid transparent;
  font-weight: 700;
  text-transform: uppercase;
  font-size: 0.7rem;
  letter-spacing: 0.04em;
}
.stable-nav-tab-active {
  border: 1.5px solid var(--border-strong);
  background: var(--accent);
  color: var(--accent-fg);
  box-shadow: 3px 3px 0 var(--border-strong);
  transform: translate(-1px, -1px);
}
.stable-chat-header,
.stable-chat-sidebar-header {
  border-bottom: 2px solid var(--border-strong);
  background: var(--bg-header);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 4px;
  border: 1.5px solid var(--border-strong);
  box-shadow: 4px 4px 0 color-mix(in srgb, var(--border-strong) 78%, transparent);
}
.stable-char-card:hover,
.stable-picker-card:hover {
  transform: translate(-2px, -2px);
  border-color: var(--accent);
  box-shadow: 6px 6px 0 var(--accent);
}
.stable-msg-assistant {
  padding: 0.9rem 1.05rem;
  border-radius: 4px;
  border: 1.5px solid var(--border-strong);
  background: var(--bg-surface);
  box-shadow: 4px 4px 0 color-mix(in srgb, var(--border-strong) 62%, transparent);
}
.stable-msg-user {
  border-radius: 4px;
  border: 1.5px solid var(--border-strong);
  background: color-mix(in srgb, var(--accent) 16%, var(--bg-surface));
  box-shadow: 4px 4px 0 var(--accent);
}
.stable-composer-dock {
  border-top: 2px solid var(--border-strong);
  background: var(--bg-header);
}
.stable-composer-box {
  border-radius: 4px;
  border: 1.5px solid var(--border-strong);
  background: var(--bg-surface);
  box-shadow: 4px 4px 0 var(--border-strong);
}
.stable-modal-panel {
  border-radius: 4px;
  border: 2px solid var(--border-strong);
  box-shadow: 8px 8px 0 var(--accent);
}
:is(.stable-shell, .stable-modal-panel) button[class*="bg-[var(--accent)]"]:not(.stable-picker-card) {
  border-radius: 3px;
  border: 1.5px solid var(--border-strong);
  box-shadow: 3px 3px 0 var(--border-strong);
}
::-webkit-scrollbar-thumb {
  border-radius: 0;
  background: var(--border-strong);
}`,
  },
  {
    id: 'soft-tactile',
    label: 'Soft Tactile',
    tagline: 'Plush clay & pillow',
    description:
      'Matte plum clay, borderless dual highlight and pillow shadows, oversized curves, deeply carved wells, and bouncy press physics.',
    defaultFontId: 'lexend',
    defaultProseColors: {
      dark: {
        proseColor: '#f6eff2',
        quoteColor: '#f3a38d',
        actionColor: '#a69ba9',
        boldColor: '#ffffff',
        codeColor: '#9ee6c0',
      },
      light: {
        proseColor: '#2d232e',
        quoteColor: '#c2410c',
        actionColor: '#766778',
        boldColor: '#181119',
        codeColor: '#0f766e',
      },
    },
    previewKind: 'tactile',
    defaultPalette: {
      swatches: ['#191820', '#23212d', '#f3a38d'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#f1edf2', '#f9f6fa', '#c26552'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #191820;
  --bg-header: #201e29;
  --bg-surface: #23212d;
  --bg-surface-2: #2b2938;
  --bg-input: #17161e;
  --bg-hover: rgba(255, 255, 255, 0.05);
  --bg-active: #312936;
  --border-subtle: rgba(255, 240, 235, 0.06);
  --border-strong: rgba(255, 240, 235, 0.14);
  --text-primary: #f6eff2;
  --text-secondary: #d4c9d1;
  --text-muted: #938996;
  --accent: #f3a38d;
  --accent-hover: #f8b7a5;
  --accent-fg: #1d100c;
  --accent-soft: #fbd0c4;
  --danger: #f47280;
  --danger-bg: #2c171d;
  --ring-avatar: rgba(243, 163, 141, 0.28);
  --scroll-thumb: rgba(246, 239, 242, 0.18);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #f1edf2;
  --bg-header: #ebe5ed;
  --bg-surface: #f9f6fa;
  --bg-surface-2: #ebe4ed;
  --bg-input: #ffffff;
  --bg-hover: rgba(45, 35, 46, 0.05);
  --bg-active: #f4dfd9;
  --border-subtle: rgba(45, 35, 46, 0.08);
  --border-strong: rgba(45, 35, 46, 0.16);
  --text-primary: #2d232e;
  --text-secondary: #534556;
  --text-muted: #7f6f82;
  --accent: #c26552;
  --accent-hover: #a65140;
  --accent-fg: #ffffff;
  --accent-soft: #c26552;
  --danger: #be123c;
  --danger-bg: #ffe4e6;
  --ring-avatar: rgba(194, 101, 82, 0.24);
  --scroll-thumb: rgba(45, 35, 46, 0.2);
}
.stable-header {
  margin: 0.55rem 0.75rem 0.25rem;
  height: auto;
  min-height: 3rem;
  padding: 0.25rem 0.75rem 0.25rem 0.95rem;
  border-radius: 1.6rem;
  border: 0;
  background: var(--bg-surface);
  box-shadow:
    6px 6px 18px color-mix(in srgb, #000000 20%, transparent),
    -4px -4px 12px color-mix(in srgb, var(--text-primary) 5%, transparent);
}
.stable-nav-tab {
  height: 2.3rem;
  border-radius: 9999px;
  border-bottom: 0;
}
.stable-nav-tab-active {
  border-bottom: 0;
  background: var(--bg-surface-2);
  color: var(--accent);
  box-shadow: inset 3px 3px 7px color-mix(in srgb, #000000 20%, transparent);
}
.stable-chat-header,
.stable-chat-sidebar-header {
  border-bottom: 0;
  margin: 0.35rem 0.75rem 0;
  border-radius: 1.4rem;
  background: var(--bg-surface);
  box-shadow: 5px 5px 15px color-mix(in srgb, #000000 16%, transparent);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 1.5rem;
  border-color: transparent;
  background: var(--bg-surface);
  box-shadow:
    7px 7px 16px color-mix(in srgb, #000000 20%, transparent),
    -3px -3px 10px color-mix(in srgb, var(--text-primary) 5%, transparent);
}
.stable-msg-assistant {
  padding: 1rem 1.2rem;
  border-radius: 1.65rem 1.65rem 1.65rem 0.5rem;
  background: var(--bg-surface);
  box-shadow: 6px 6px 14px color-mix(in srgb, #000000 18%, transparent);
}
.stable-msg-user {
  border-radius: 1.65rem 1.65rem 0.5rem 1.65rem;
  border-color: transparent;
  background: color-mix(in srgb, var(--accent) 18%, var(--bg-surface));
  box-shadow: 6px 6px 14px color-mix(in srgb, #000000 18%, transparent);
}
.stable-composer-dock {
  background: transparent;
  border-top: 0;
  padding-bottom: 0.7rem;
}
.stable-composer-box {
  border-radius: 1.85rem;
  border-color: transparent;
  background: var(--bg-surface);
  box-shadow: inset 4px 4px 10px color-mix(in srgb, #000000 20%, transparent);
}
.stable-modal-panel {
  border-radius: 2rem;
  border-color: transparent;
  background: var(--bg-surface);
  box-shadow: 16px 18px 46px rgba(0, 0, 0, 0.36);
}
:is(.stable-shell, .stable-modal-panel) button[class*="bg-[var(--accent)]"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="px-3"][class*="py-1.5"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="px-4"][class*="py-2"]:not(.stable-picker-card) {
  border-radius: 9999px;
}`,
  },
  {
    id: 'velvet-stage',
    label: 'Velvet Stage',
    tagline: 'Cinema & VN theatre',
    description:
      'Midnight velvet crimson, champagne gold rims, spotlight vignette atmosphere, illuminated speaker nameplates, and wide dialogue decks.',
    defaultFontId: 'fraunces',
    defaultProseColors: {
      dark: {
        proseColor: '#fbf2eb',
        quoteColor: '#f6d59f',
        actionColor: '#b8989e',
        boldColor: '#ffffff',
        codeColor: '#99f6e4',
      },
      light: {
        proseColor: '#2c1420',
        quoteColor: '#9a5b13',
        actionColor: '#7a5260',
        boldColor: '#1a0912',
        codeColor: '#0f766e',
      },
    },
    previewKind: 'stage',
    defaultPalette: {
      swatches: ['#11070d', '#1c0d16', '#eab364'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#fbf4ef', '#ffffff', '#b4741d'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #11070d;
  --bg-header: #160911;
  --bg-surface: #1c0d16;
  --bg-surface-2: #26121f;
  --bg-input: #0e050a;
  --bg-hover: rgba(234, 179, 100, 0.08);
  --bg-active: #2e1723;
  --border-subtle: rgba(234, 179, 100, 0.16);
  --border-strong: rgba(234, 179, 100, 0.36);
  --text-primary: #fbf2eb;
  --text-secondary: #dec9bf;
  --text-muted: #9f8187;
  --accent: #eab364;
  --accent-hover: #f3c682;
  --accent-fg: #180d03;
  --accent-soft: #f6d59f;
  --danger: #fb7185;
  --danger-bg: #2f101a;
  --ring-avatar: rgba(234, 179, 100, 0.4);
  --scroll-thumb: rgba(234, 179, 100, 0.3);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #fbf4ef;
  --bg-header: #f4e9e1;
  --bg-surface: #ffffff;
  --bg-surface-2: #f5ebe4;
  --bg-input: #fffcf9;
  --bg-hover: rgba(180, 116, 29, 0.08);
  --bg-active: #f4e2cb;
  --border-subtle: rgba(180, 116, 29, 0.16);
  --border-strong: rgba(180, 116, 29, 0.34);
  --text-primary: #2c1420;
  --text-secondary: #5c3648;
  --text-muted: #8a6473;
  --accent: #b4741d;
  --accent-hover: #965e14;
  --accent-fg: #ffffff;
  --accent-soft: #9a5b13;
  --danger: #be123c;
  --danger-bg: #ffe4e6;
  --ring-avatar: rgba(180, 116, 29, 0.32);
  --scroll-thumb: rgba(180, 116, 29, 0.28);
}
.stable-shell {
  background-image:
    radial-gradient(ellipse 68% 56% at 50% 22%, color-mix(in srgb, var(--accent) 18%, transparent), transparent 64%),
    radial-gradient(ellipse 100% 90% at 50% 50%, transparent 48%, color-mix(in srgb, #000000 32%, transparent) 100%);
}
.stable-header {
  border-bottom: 1px solid color-mix(in srgb, var(--accent) 36%, var(--border-subtle));
  background: color-mix(in srgb, var(--bg-header) 90%, transparent);
  backdrop-filter: blur(18px);
}
.stable-nav-tab-active {
  background: linear-gradient(180deg, transparent, color-mix(in srgb, var(--accent) 20%, transparent));
  border-bottom: 2px solid var(--accent);
}
.stable-chat-header,
.stable-chat-sidebar-header {
  background: color-mix(in srgb, var(--bg-header) 86%, transparent);
  backdrop-filter: blur(14px);
  border-bottom: 1px solid color-mix(in srgb, var(--accent) 26%, var(--border-subtle));
}
.stable-chat-column {
  max-width: 54rem;
}
.stable-msg-assistant,
.stable-msg-user {
  padding: 1rem 1.25rem;
  border-radius: 0.9rem;
  border: 1px solid color-mix(in srgb, var(--accent) 24%, var(--border-strong));
  background: var(--bg-surface);
  box-shadow: 0 8px 22px color-mix(in srgb, #000000 22%, transparent);
}
.stable-msg-user {
  border-color: color-mix(in srgb, var(--accent) 52%, var(--border-strong));
}
.stable-msg-name {
  padding: 0.14rem 0.65rem;
  border-radius: 9999px;
  border: 1px solid color-mix(in srgb, var(--accent) 46%, var(--border-strong));
  background: color-mix(in srgb, var(--accent) 16%, var(--bg-header));
  letter-spacing: 0.05em;
  text-transform: uppercase;
  font-size: 0.68rem;
}
.stable-composer-dock {
  background: linear-gradient(to top, color-mix(in srgb, var(--bg-header) 94%, transparent), transparent);
  border-top: 0;
  padding: 0.6rem 0.85rem 0.85rem;
}
.stable-composer-box {
  border-radius: 1.15rem;
  border: 1px solid color-mix(in srgb, var(--accent) 38%, var(--border-strong));
  background: color-mix(in srgb, var(--bg-surface) 92%, transparent);
  box-shadow: 0 12px 32px color-mix(in srgb, #000000 32%, transparent);
}
.stable-modal-panel {
  border-radius: 1.25rem;
  border: 1px solid color-mix(in srgb, var(--accent) 44%, var(--border-strong));
  background: color-mix(in srgb, var(--bg-surface) 94%, transparent);
  backdrop-filter: blur(22px);
}`,
  },
  {
    id: 'obsidian-ink',
    label: 'Obsidian Zen',
    tagline: 'Disappearing sanctuary',
    description:
      'Pitch ink with whisper-sage accents, fading chrome that melts away until hovered, borderless surface steps, and spacious serene reading.',
    defaultFontId: 'charter',
    defaultProseColors: {
      dark: {
        proseColor: '#e6eaec',
        quoteColor: '#9cc9b9',
        actionColor: '#7a8690',
        boldColor: '#ffffff',
        codeColor: '#8ab8a8',
      },
      light: {
        proseColor: '#1f2933',
        quoteColor: '#2f6f5e',
        actionColor: '#6b7785',
        boldColor: '#0b1218',
        codeColor: '#047857',
      },
    },
    previewKind: 'ink',
    defaultPalette: {
      swatches: ['#08090b', '#101216', '#8ab8a8'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#f5f7f6', '#ffffff', '#2f6f5e'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #08090b;
  --bg-header: #0b0d10;
  --bg-surface: #101216;
  --bg-surface-2: #16191f;
  --bg-input: #0e1014;
  --bg-hover: rgba(255, 255, 255, 0.04);
  --bg-active: #171f1d;
  --border-subtle: rgba(255, 255, 255, 0.06);
  --border-strong: rgba(255, 255, 255, 0.13);
  --text-primary: #eceff1;
  --text-secondary: #bcc5cc;
  --text-muted: #76808a;
  --accent: #8ab8a8;
  --accent-hover: #a3cbbd;
  --accent-fg: #08120e;
  --accent-soft: #b2d3c8;
  --danger: #e57373;
  --danger-bg: #241417;
  --ring-avatar: rgba(138, 184, 168, 0.25);
  --scroll-thumb: rgba(236, 239, 241, 0.12);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #f5f7f6;
  --bg-header: #eef1f0;
  --bg-surface: #ffffff;
  --bg-surface-2: #e9eeec;
  --bg-input: #ffffff;
  --bg-hover: rgba(15, 23, 20, 0.04);
  --bg-active: #dce8e4;
  --border-subtle: rgba(15, 23, 20, 0.08);
  --border-strong: rgba(15, 23, 20, 0.16);
  --text-primary: #1f2933;
  --text-secondary: #485662;
  --text-muted: #72808b;
  --accent: #2f6f5e;
  --accent-hover: #24574a;
  --accent-fg: #ffffff;
  --accent-soft: #2f6f5e;
  --danger: #b91c1c;
  --danger-bg: #fee2e2;
  --ring-avatar: rgba(47, 111, 94, 0.22);
  --scroll-thumb: rgba(31, 41, 51, 0.16);
}
.stable-header {
  border-bottom-color: transparent;
  background: var(--bg-app);
  opacity: 0.65;
  transition: opacity 220ms ease;
}
.stable-header:hover,
.stable-header:focus-within {
  opacity: 1;
}
.stable-nav-tab {
  background: transparent;
  border-bottom: 0;
  color: var(--text-muted);
}
.stable-nav-tab-active {
  background: transparent;
  color: var(--text-primary);
  border-bottom: 0;
  text-decoration: underline;
  text-decoration-color: var(--accent);
  text-underline-offset: 8px;
  text-decoration-thickness: 1.5px;
}
.stable-chat-header,
.stable-chat-sidebar-header {
  border-bottom-color: transparent;
  background: var(--bg-app);
}
.stable-chat-column {
  max-width: 64ch;
}
.stable-prose {
  line-height: 1.92;
}
.stable-msg-assistant {
  padding-block: 0.9rem;
  border: 0;
  background: transparent;
}
.stable-msg-user {
  border: 0;
  border-radius: 1rem;
  background: var(--bg-surface);
}
.stable-msg-actions {
  opacity: 0.12;
  transition: opacity 180ms ease;
}
.stable-msg-row:hover .stable-msg-actions,
.stable-msg-row:focus-within .stable-msg-actions {
  opacity: 1;
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-color: transparent;
  box-shadow: none;
  border-radius: 1rem;
}
.stable-composer-dock {
  border-top-color: transparent;
  background: var(--bg-app);
  padding-bottom: 0.75rem;
}
.stable-composer-box {
  border-color: transparent;
  border-radius: 1.1rem;
  background: var(--bg-surface);
}
.stable-composer-box:focus-within {
  background: var(--bg-surface-2);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 44%, transparent);
}
::-webkit-scrollbar { width: 4px; height: 4px; }`,
  },
  {
    id: 'ribbon-ledger',
    label: 'Ribbon Ledger',
    tagline: 'Dense precision console',
    description:
      'Gunmetal slate with surgical mint indicators, compact desktop left rail, crisp 5px corners, machined wells, and tabular density.',
    defaultFontId: 'segoe-ui',
    defaultProseColors: {
      dark: {
        proseColor: '#eef2f6',
        quoteColor: '#5eead4',
        actionColor: '#8d99a8',
        boldColor: '#ffffff',
        codeColor: '#38bdf8',
      },
      light: {
        proseColor: '#0f172a',
        quoteColor: '#0f766e',
        actionColor: '#526071',
        boldColor: '#020617',
        codeColor: '#0369a1',
      },
    },
    previewKind: 'ledger',
    defaultPalette: {
      swatches: ['#101216', '#171b22', '#2dd4bf'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#f1f5f9', '#ffffff', '#0f766e'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #101216;
  --bg-header: #14171d;
  --bg-surface: #171b22;
  --bg-surface-2: #1e232c;
  --bg-input: #0c0e12;
  --bg-hover: rgba(45, 212, 191, 0.06);
  --bg-active: #142a2b;
  --border-subtle: rgba(148, 163, 184, 0.14);
  --border-strong: rgba(148, 163, 184, 0.28);
  --text-primary: #eef2f6;
  --text-secondary: #c1cad6;
  --text-muted: #7c8798;
  --accent: #2dd4bf;
  --accent-hover: #5eead4;
  --accent-fg: #041917;
  --accent-soft: #99f6e4;
  --danger: #f87171;
  --danger-bg: #291518;
  --ring-avatar: rgba(45, 212, 191, 0.32);
  --scroll-thumb: rgba(148, 163, 184, 0.26);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #f1f5f9;
  --bg-header: #e6ecf2;
  --bg-surface: #ffffff;
  --bg-surface-2: #eaf0f6;
  --bg-input: #f8fafc;
  --bg-hover: rgba(15, 118, 110, 0.06);
  --bg-active: #d9f2ee;
  --border-subtle: rgba(15, 23, 42, 0.12);
  --border-strong: rgba(15, 23, 42, 0.24);
  --text-primary: #0f172a;
  --text-secondary: #334155;
  --text-muted: #64748b;
  --accent: #0f766e;
  --accent-hover: #115e59;
  --accent-fg: #ffffff;
  --accent-soft: #0f766e;
  --danger: #dc2626;
  --danger-bg: #fee2e2;
  --ring-avatar: rgba(15, 118, 110, 0.26);
  --scroll-thumb: rgba(15, 23, 42, 0.22);
}
@media (min-width: 768px) {
  .stable-shell {
    flex-direction: row;
  }
  .stable-header {
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    width: 11.75rem;
    height: 100%;
    padding: 0.7rem 0.5rem;
    gap: 0.65rem;
    border-bottom: 0;
    border-right: 1px solid var(--border-strong);
    background: var(--bg-header);
    overflow-y: auto;
  }
  .stable-brand {
    padding: 0.25rem 0.5rem 0.55rem;
    border-bottom: 1px solid var(--border-subtle);
    justify-content: flex-start;
  }
  .stable-nav {
    flex-direction: column;
    align-items: stretch;
    width: 100%;
    flex: 1 1 0%;
    gap: 0.15rem;
  }
  .stable-nav-tab {
    width: 100%;
    min-height: 2.1rem;
    justify-content: flex-start;
    padding: 0.35rem 0.6rem;
    border-radius: 5px;
    border-bottom: 0;
    font-size: 0.75rem;
  }
  .stable-nav-tab-active {
    border-bottom: 0;
    border-left: 3px solid var(--accent);
    background: var(--bg-active);
    color: var(--text-primary);
  }
  .stable-main {
    flex: 1 1 0%;
    min-width: 0;
    height: 100%;
  }
}
.stable-chat-header,
.stable-chat-sidebar-header {
  padding-block: 0.4rem;
  border-bottom: 1px solid var(--border-strong);
  background: var(--bg-header);
}
.stable-settings-card,
.stable-hud,
.stable-char-card,
.stable-picker-card {
  border-radius: 6px;
  border-color: var(--border-strong);
  box-shadow: none;
}
.stable-msg-assistant {
  padding: 0.6rem 0.85rem;
  border-radius: 6px;
  border: 1px solid var(--border-subtle);
  background: color-mix(in srgb, var(--bg-surface) 72%, transparent);
}
.stable-msg-user {
  padding: 0.6rem 0.85rem;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border-strong));
  background: var(--bg-active);
}
.stable-composer-dock {
  padding-block: 0.45rem;
  border-top: 1px solid var(--border-strong);
  background: var(--bg-header);
}
.stable-composer-box {
  border-radius: 6px;
  border-color: var(--border-strong);
  background: var(--bg-input);
}
.stable-modal-panel {
  border-radius: 6px;
  border: 1px solid var(--border-strong);
  border-top: 3px solid var(--accent);
}
:is(.stable-shell, .stable-modal-panel) button[class*="px-3"][class*="py-1.5"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="px-4"][class*="py-2"]:not(.stable-picker-card),
:is(.stable-shell, .stable-modal-panel) button[class*="bg-[var(--accent)]"]:not(.stable-picker-card) {
  border-radius: 5px;
}`,
  },
  {
    id: 'broadsheet',
    label: 'Broadsheet',
    tagline: 'Editorial column print',
    description:
      'High-contrast newspaper rules, serif narrative measure, hairline dividers, sharp corners, and vermilion edition accents.',
    defaultFontId: 'baskerville',
    defaultProseColors: {
      dark: {
        proseColor: '#edeae4',
        quoteColor: '#f5b041',
        actionColor: '#a6a199',
        boldColor: '#ffffff',
        codeColor: '#7dd3fc',
      },
      light: {
        proseColor: '#161616',
        quoteColor: '#b91c1c',
        actionColor: '#525252',
        boldColor: '#000000',
        codeColor: '#1d4ed8',
      },
    },
    previewKind: 'broadsheet',
    defaultPalette: {
      swatches: ['#141413', '#1e1d1b', '#d9483b'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#f8f5ef', '#ffffff', '#b91c1c'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #141413;
  --bg-header: #191817;
  --bg-surface: #1e1d1b;
  --bg-surface-2: #262522;
  --bg-input: #141413;
  --bg-hover: rgba(255, 255, 255, 0.05);
  --bg-active: #2e2c29;
  --border-subtle: rgba(237, 234, 228, 0.16);
  --border-strong: rgba(237, 234, 228, 0.34);
  --text-primary: #edeae4;
  --text-secondary: #ccc7be;
  --text-muted: #938e85;
  --accent: #d9483b;
  --accent-hover: #ea5c4f;
  --accent-fg: #ffffff;
  --accent-soft: #f08a7e;
  --danger: #f87171;
  --danger-bg: #2c1717;
  --ring-avatar: rgba(217, 72, 59, 0.32);
  --scroll-thumb: rgba(237, 234, 228, 0.24);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #f8f5ef;
  --bg-header: #f4efe6;
  --bg-surface: #ffffff;
  --bg-surface-2: #ede7dc;
  --bg-input: #ffffff;
  --bg-hover: rgba(0, 0, 0, 0.04);
  --bg-active: #e6dfd2;
  --border-subtle: rgba(22, 22, 22, 0.16);
  --border-strong: rgba(22, 22, 22, 0.42);
  --text-primary: #161616;
  --text-secondary: #3f3d39;
  --text-muted: #66615a;
  --accent: #b91c1c;
  --accent-hover: #991b1b;
  --accent-fg: #ffffff;
  --accent-soft: #b91c1c;
  --danger: #991b1b;
  --danger-bg: #fee2e2;
  --ring-avatar: rgba(185, 28, 28, 0.25);
  --scroll-thumb: rgba(22, 22, 22, 0.24);
}
.stable-header {
  background: var(--bg-header);
  border-bottom: 2px solid var(--border-strong);
}
.stable-nav-tab {
  border-radius: 0;
  border-bottom: 2px solid transparent;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  font-size: 0.72rem;
}
.stable-nav-tab-active {
  background: transparent;
  color: var(--accent);
  border-bottom: 2px solid var(--accent);
}
.stable-chat-column {
  max-width: 44rem;
}
.stable-msg-assistant,
.stable-msg-user {
  border-radius: 0;
  border: 0;
  border-top: 1px solid var(--border-subtle);
  background: transparent;
  padding: 1rem 0.25rem;
}
.stable-msg-user {
  border-left: 3px solid var(--accent);
  padding-left: 0.9rem;
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card,
.stable-modal-panel {
  border-radius: 0;
  border-color: var(--border-strong);
}
.stable-composer-dock {
  background: var(--bg-header);
  border-top: 2px solid var(--border-strong);
}
.stable-composer-box {
  border-radius: 0;
  border: 1px solid var(--border-strong);
  background: var(--bg-input);
}
.stable-switch {
  border-radius: 0;
  border: 1px solid var(--border-strong);
  background: var(--bg-app);
}
.stable-switch-on {
  border-color: var(--accent);
  background: var(--accent);
}
.stable-switch-thumb {
  border-radius: 0;
  background: var(--text-primary);
}
.stable-switch-on .stable-switch-thumb {
  background: #ffffff;
}`,
  },
  {
    id: 'cyberdeck',
    label: 'Cyberdeck',
    tagline: 'Chamfered neon console',
    description:
      'High-energy darkroom console with chamfered cuts, electric magenta and cyan hairline telemetry accents, and sharp rectangular switches.',
    defaultFontId: 'jetbrains-mono',
    defaultProseColors: {
      dark: {
        proseColor: '#e2f4ff',
        quoteColor: '#22d3ee',
        actionColor: '#94a3b8',
        boldColor: '#ffffff',
        codeColor: '#f472b6',
      },
      light: {
        proseColor: '#0f172a',
        quoteColor: '#0284c7',
        actionColor: '#475569',
        boldColor: '#000000',
        codeColor: '#be185d',
      },
    },
    previewKind: 'cyberdeck',
    defaultPalette: {
      swatches: ['#090b12', '#111625', '#06b6d4'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#f1f5f9', '#e2e8f0', '#db2777'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #090b12;
  --bg-header: #0d111c;
  --bg-surface: #111625;
  --bg-surface-2: #171e31;
  --bg-input: #0a0e18;
  --bg-hover: rgba(34, 211, 238, 0.08);
  --bg-active: #1d2842;
  --border-subtle: rgba(34, 211, 238, 0.2);
  --border-strong: rgba(34, 211, 238, 0.45);
  --text-primary: #e2f4ff;
  --text-secondary: #a5c4d8;
  --text-muted: #6f8aa0;
  --accent: #06b6d4;
  --accent-hover: #22d3ee;
  --accent-fg: #051018;
  --accent-soft: #f472b6;
  --danger: #fb7185;
  --danger-bg: #2a101b;
  --ring-avatar: rgba(34, 211, 238, 0.42);
  --scroll-thumb: rgba(34, 211, 238, 0.32);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #f1f5f9;
  --bg-header: #e2e8f0;
  --bg-surface: #ffffff;
  --bg-surface-2: #e2e8f0;
  --bg-input: #ffffff;
  --bg-hover: rgba(219, 39, 119, 0.06);
  --bg-active: #dbeafe;
  --border-subtle: rgba(15, 23, 42, 0.16);
  --border-strong: rgba(2, 132, 199, 0.45);
  --text-primary: #0f172a;
  --text-secondary: #334155;
  --text-muted: #64748b;
  --accent: #db2777;
  --accent-hover: #be185d;
  --accent-fg: #ffffff;
  --accent-soft: #0284c7;
  --danger: #e11d48;
  --danger-bg: #ffe4e6;
  --ring-avatar: rgba(219, 39, 119, 0.28);
  --scroll-thumb: rgba(15, 23, 42, 0.25);
}
.stable-header {
  background: var(--bg-header);
  border-bottom: 1px solid var(--border-strong);
  box-shadow: 0 2px 0 color-mix(in srgb, var(--accent-soft) 45%, transparent);
}
.stable-nav-tab {
  border-radius: 0;
  border-bottom: 2px solid transparent;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  font-size: 0.72rem;
}
.stable-nav-tab-active {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent);
  border-bottom: 2px solid var(--accent);
}
.stable-chat-scroll {
  background-color: var(--bg-app);
  background-image: linear-gradient(to right, rgba(34, 211, 238, 0.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(34, 211, 238, 0.03) 1px, transparent 1px);
  background-size: 36px 36px;
}
.stable-msg-assistant,
.stable-msg-user {
  border-radius: 2px;
  border: 1px solid var(--border-subtle);
  background: color-mix(in srgb, var(--bg-surface) 92%, transparent);
  clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 10px 100%, 0 calc(100% - 10px));
  padding: 0.72rem 1rem;
}
.stable-msg-user {
  border-color: color-mix(in srgb, var(--accent-soft) 55%, transparent);
  background: color-mix(in srgb, var(--bg-surface-2) 94%, transparent);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card,
.stable-modal-panel {
  border-radius: 2px;
  border-color: var(--border-strong);
}
.stable-composer-dock {
  background: var(--bg-header);
  border-top: 1px solid var(--border-strong);
}
.stable-composer-box {
  border-radius: 2px;
  border: 1px solid var(--border-strong);
  background: var(--bg-input);
}
.stable-switch {
  border-radius: 2px;
  border: 1px solid var(--border-strong);
  background: var(--bg-app);
}
.stable-switch-on {
  background: var(--accent);
  box-shadow: 0 0 10px color-mix(in srgb, var(--accent) 45%, transparent);
}
.stable-switch-thumb {
  border-radius: 1px;
  background: var(--text-primary);
}`,
  },
  {
    id: 'split-deck',
    label: 'Split-Deck',
    tagline: 'Focused command split',
    description:
      'Dual-pane workbench aesthetic with a crisp left control rail, recessed slate reading deck, amber status accents, and tactile pill switches.',
    defaultFontId: 'dm-sans',
    defaultProseColors: {
      dark: {
        proseColor: '#eef2f6',
        quoteColor: '#fbbf24',
        actionColor: '#94a3b8',
        boldColor: '#ffffff',
        codeColor: '#6ee7b7',
      },
      light: {
        proseColor: '#18181b',
        quoteColor: '#b45309',
        actionColor: '#52525b',
        boldColor: '#000000',
        codeColor: '#047857',
      },
    },
    previewKind: 'splitdeck',
    defaultPalette: {
      swatches: ['#12151a', '#1b2028', '#f59e0b'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#f4f5f7', '#ffffff', '#d97706'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #12151a;
  --bg-header: #161a21;
  --bg-surface: #1b2028;
  --bg-surface-2: #222833;
  --bg-input: #0e1116;
  --bg-hover: rgba(255, 255, 255, 0.06);
  --bg-active: #2c3340;
  --border-subtle: rgba(255, 255, 255, 0.09);
  --border-strong: rgba(255, 255, 255, 0.18);
  --text-primary: #eef2f6;
  --text-secondary: #cbd5e1;
  --text-muted: #8492a6;
  --accent: #f59e0b;
  --accent-hover: #fbbf24;
  --accent-fg: #12151a;
  --accent-soft: #fcd34d;
  --danger: #f87171;
  --danger-bg: #2e191b;
  --ring-avatar: rgba(245, 158, 11, 0.36);
  --scroll-thumb: rgba(255, 255, 255, 0.22);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #f4f5f7;
  --bg-header: #ebedf0;
  --bg-surface: #ffffff;
  --bg-surface-2: #e5e7eb;
  --bg-input: #ffffff;
  --bg-hover: rgba(0, 0, 0, 0.04);
  --bg-active: #fef3c7;
  --border-subtle: rgba(24, 24, 27, 0.1);
  --border-strong: rgba(24, 24, 27, 0.2);
  --text-primary: #18181b;
  --text-secondary: #3f3f46;
  --text-muted: #6b7280;
  --accent: #d97706;
  --accent-hover: #b45309;
  --accent-fg: #ffffff;
  --accent-soft: #b45309;
  --danger: #dc2626;
  --danger-bg: #fee2e2;
  --ring-avatar: rgba(217, 119, 6, 0.25);
  --scroll-thumb: rgba(24, 24, 27, 0.22);
}
@media (min-width: 768px) {
  .stable-shell {
    flex-direction: row;
  }
  .stable-header {
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    width: 12.25rem;
    height: 100%;
    padding: 0.75rem 0.55rem;
    border-bottom: 0;
    border-right: 1px solid var(--border-strong);
    background: var(--bg-header);
  }
  .stable-nav {
    flex-direction: column;
    align-items: stretch;
    gap: 0.2rem;
  }
  .stable-nav-tab {
    justify-content: flex-start;
    border-radius: 0.55rem;
    border-bottom: 0;
    padding-inline: 0.7rem;
  }
  .stable-nav-tab-active {
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    color: var(--accent);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .stable-main {
    flex: 1 1 0%;
    min-width: 0;
    height: 100%;
  }
}
.stable-chat-column {
  max-width: 50rem;
}
.stable-msg-assistant,
.stable-msg-user {
  border-radius: 0.75rem;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  padding: 0.72rem 1rem;
}
.stable-msg-user {
  background: var(--bg-surface-2);
  border-left: 3px solid var(--accent);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card {
  border-radius: 0.75rem;
  border-color: var(--border-subtle);
}
.stable-composer-dock {
  background: var(--bg-header);
  border-top: 1px solid var(--border-subtle);
}
.stable-composer-box {
  border-radius: 0.7rem;
  border: 1px solid var(--border-strong);
  background: var(--bg-input);
}
.stable-switch {
  border-radius: 9999px;
  border: 1px solid var(--border-strong);
  background: var(--bg-surface-2);
}
.stable-switch-on {
  border-color: var(--accent);
  background: var(--accent);
}
.stable-switch-thumb {
  background: var(--text-primary);
}
.stable-switch-on .stable-switch-thumb {
  background: var(--accent-fg);
}`,
  },
  {
    id: 'gallery-zine',
    label: 'Gallery Zine',
    tagline: 'Playful risograph cards',
    description:
      'Expressive indie-zine canvas with crisp offset ink shadows, coral and cobalt accents, generous pill spacing, and chunky tactile switches.',
    defaultFontId: 'lexend',
    defaultProseColors: {
      dark: {
        proseColor: '#fff8f0',
        quoteColor: '#ff7b72',
        actionColor: '#c7b8c9',
        boldColor: '#ffffff',
        codeColor: '#7ee787',
      },
      light: {
        proseColor: '#191418',
        quoteColor: '#e11d48',
        actionColor: '#5c5059',
        boldColor: '#000000',
        codeColor: '#1d4ed8',
      },
    },
    previewKind: 'zine',
    defaultPalette: {
      swatches: ['#1d1624', '#2a2034', '#ff6b6b'],
      isLight: false,
    },
    lightPalette: {
      swatches: ['#fff9f2', '#ffffff', '#ff4d6d'],
    },
    css: `:root[data-theme="layout-default"] {
  color-scheme: dark;
  --bg-app: #1d1624;
  --bg-header: #241c2d;
  --bg-surface: #2a2034;
  --bg-surface-2: #352942;
  --bg-input: #17111d;
  --bg-hover: rgba(255, 107, 107, 0.1);
  --bg-active: #3f2f4e;
  --border-subtle: rgba(255, 248, 240, 0.16);
  --border-strong: rgba(255, 248, 240, 0.36);
  --text-primary: #fff8f0;
  --text-secondary: #e2d5e5;
  --text-muted: #aa9bb0;
  --accent: #ff6b6b;
  --accent-hover: #ff8787;
  --accent-fg: #1d1624;
  --accent-soft: #63e6be;
  --danger: #ff4d6d;
  --danger-bg: #3b1723;
  --ring-avatar: rgba(255, 107, 107, 0.4);
  --scroll-thumb: rgba(255, 107, 107, 0.36);
}
:root[data-theme="layout-default-light"] {
  color-scheme: light;
  --bg-app: #fff9f2;
  --bg-header: #fff2e3;
  --bg-surface: #ffffff;
  --bg-surface-2: #fceee0;
  --bg-input: #ffffff;
  --bg-hover: rgba(255, 77, 109, 0.08);
  --bg-active: #ffe0e6;
  --border-subtle: rgba(25, 20, 24, 0.16);
  --border-strong: rgba(25, 20, 24, 0.72);
  --text-primary: #191418;
  --text-secondary: #433740;
  --text-muted: #705f6b;
  --accent: #ff4d6d;
  --accent-hover: #e11d48;
  --accent-fg: #ffffff;
  --accent-soft: #2563eb;
  --danger: #e11d48;
  --danger-bg: #ffe4e6;
  --ring-avatar: rgba(255, 77, 109, 0.32);
  --scroll-thumb: rgba(25, 20, 24, 0.32);
}
.stable-header {
  background: var(--bg-header);
  border-bottom: 2px solid var(--border-strong);
}
.stable-nav-tab {
  border-radius: 9999px;
  border-bottom: 0;
  padding-inline: 0.75rem;
}
.stable-nav-tab-active {
  background: var(--accent);
  color: var(--accent-fg);
  border-bottom: 0;
  box-shadow: 2px 2px 0 var(--border-strong);
}
.stable-chat-column {
  max-width: 46rem;
}
.stable-msg-assistant,
.stable-msg-user {
  border-radius: 1.1rem;
  border: 2px solid var(--border-strong);
  box-shadow: 3px 3px 0 var(--border-strong);
  padding: 0.72rem 1rem;
}
.stable-msg-assistant {
  background: var(--bg-surface);
  margin-right: auto;
  max-width: min(86%, 40rem);
}
.stable-msg-user {
  background: color-mix(in srgb, var(--accent) 18%, var(--bg-surface));
  margin-left: auto;
  max-width: min(86%, 40rem);
}
.stable-char-card,
.stable-settings-card,
.stable-hud,
.stable-picker-card,
.stable-modal-panel {
  border-radius: 1.05rem;
  border: 2px solid var(--border-strong);
  box-shadow: 3px 3px 0 var(--border-strong);
}
.stable-composer-dock {
  background: var(--bg-app);
  border-top: 2px solid var(--border-strong);
  padding: 0.55rem 0.9rem 0.8rem;
}
.stable-composer-box {
  border-radius: 1.25rem;
  border: 2px solid var(--border-strong);
  background: var(--bg-input);
  box-shadow: 3px 3px 0 var(--border-strong);
}
.stable-switch {
  border-radius: 9999px;
  border: 2px solid var(--border-strong);
  background: var(--bg-surface-2);
}
.stable-switch-on {
  background: var(--accent);
}
.stable-switch-thumb {
  border: 1.5px solid var(--border-strong);
  background: #ffffff;
}`,
  },
];

export function findMatchingCssPreset(css: string): CustomCssPreset | undefined {
  const normalized = css.trim();
  if (!normalized) {
    return CUSTOM_CSS_PRESETS[0];
  }
  return CUSTOM_CSS_PRESETS.find((p) => p.css.trim() === normalized);
}
