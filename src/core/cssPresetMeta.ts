export interface LayoutProseColors {
  proseColor: string;
  quoteColor: string;
  actionColor: string;
  boldColor: string;
  codeColor: string;
}

export type CustomCssPresetId =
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

export type CustomCssPresetPreviewKind =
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

export interface CustomCssPresetMeta {
  id: CustomCssPresetId;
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
  previewKind: CustomCssPresetPreviewKind;
  defaultPalette: {
    swatches: [string, string, string];
    isLight?: boolean;
  };
  lightPalette?: {
    swatches: [string, string, string];
  };
  length: number;
  hashA: number;
  hashB: number;
}

export interface CustomCssPreset extends Omit<CustomCssPresetMeta, 'length' | 'hashA' | 'hashB'> {
  css: string;
}

export function computeCssFingerprint(css: string): {
  length: number;
  hashA: number;
  hashB: number;
} {
  const normalized = css.trim();
  let hashA = 0x811c9dc5;
  let hashB = 5381;
  for (let i = 0; i < normalized.length; i++) {
    const c = normalized.charCodeAt(i);
    hashA ^= c;
    hashA = Math.imul(hashA, 0x01000193) >>> 0;
    hashB = (Math.imul(hashB, 33) ^ (c + i)) >>> 0;
  }
  return { length: normalized.length, hashA, hashB };
}

export const CUSTOM_CSS_PRESET_META: readonly CustomCssPresetMeta[] = [
  {
    "id": "studio-classic",
    "label": "Studio Classic",
    "tagline": "Clean default canvas",
    "description": "Balanced Stable workspace with crisp obsidian velvet cards, terracotta highlights, and zero layout overrides.",
    "defaultFontId": "system-ui",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#f5efea",
        "quoteColor": "#60a5fa",
        "actionColor": "#9b918c",
        "boldColor": "#ffffff",
        "codeColor": "#4ade80"
      },
      "light": {
        "proseColor": "#27272a",
        "quoteColor": "#2563eb",
        "actionColor": "#6b7280",
        "boldColor": "#18181b",
        "codeColor": "#15803d"
      }
    },
    "previewKind": "classic",
    "defaultPalette": {
      "swatches": [
        "#0b0a0c",
        "#141216",
        "#d97a5c"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#f6f3ee",
        "#ffffff",
        "#b8563a"
      ]
    },
    "length": 0,
    "hashA": 2166136261,
    "hashB": 5381
  },
  {
    "id": "bubbles",
    "label": "Bubbles",
    "tagline": "Centered portrait messenger",
    "description": "Centered top contact portrait, sapphire and graphite speech bubbles with curved corner tails, crisp hairline bars, and rounded capsule composer.",
    "isAppClone": true,
    "defaultBubbleToolsMode": "gestures",
    "defaultFontId": "helvetica",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#f4f4f5",
        "quoteColor": "#64d2ff",
        "actionColor": "#a1a1aa",
        "boldColor": "#ffffff",
        "codeColor": "#30d158"
      },
      "light": {
        "proseColor": "#111113",
        "quoteColor": "#0051cc",
        "actionColor": "#636366",
        "boldColor": "#000000",
        "codeColor": "#1b7f37"
      }
    },
    "previewKind": "bubbles",
    "defaultPalette": {
      "swatches": [
        "#000000",
        "#1c1c1e",
        "#0a84ff"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#ffffff",
        "#e9e9eb",
        "#007aff"
      ]
    },
    "length": 6261,
    "hashA": 3766736072,
    "hashB": 3149679344
  },
  {
    "id": "relay",
    "label": "Relay",
    "tagline": "Wallpaper & tail messenger",
    "description": "Signature geometric chat wallpaper, emerald outgoing and slate incoming bubbles with top corner tails, elevated headers, and floating capsule input.",
    "isAppClone": true,
    "defaultFontId": "dm-sans",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#e9edef",
        "quoteColor": "#53bdeb",
        "actionColor": "#98a9b3",
        "boldColor": "#ffffff",
        "codeColor": "#06cf9c"
      },
      "light": {
        "proseColor": "#111b21",
        "quoteColor": "#027eb5",
        "actionColor": "#54656f",
        "boldColor": "#0b141a",
        "codeColor": "#006b54"
      }
    },
    "previewKind": "relay",
    "defaultPalette": {
      "swatches": [
        "#0b141a",
        "#202c33",
        "#00a884"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#efeae2",
        "#d9fdd3",
        "#008069"
      ]
    },
    "length": 4911,
    "hashA": 329057712,
    "hashB": 2070718131
  },
  {
    "id": "strife",
    "label": "Strife",
    "tagline": "Tiered channel lounge",
    "description": "Tiered slate workstation rail on desktop, #channel-style header chrome, cobalt highlights, flat full-bleed rows with floating hover toolbars, and wide dock.",
    "isAppClone": true,
    "defaultFontId": "dm-sans",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#dbdee1",
        "quoteColor": "#949cf7",
        "actionColor": "#949ba4",
        "boldColor": "#ffffff",
        "codeColor": "#23a55a"
      },
      "light": {
        "proseColor": "#2e3338",
        "quoteColor": "#4752c4",
        "actionColor": "#5c5e66",
        "boldColor": "#060607",
        "codeColor": "#1a7f37"
      }
    },
    "previewKind": "strife",
    "defaultPalette": {
      "swatches": [
        "#313338",
        "#2b2d31",
        "#5865f2"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#ffffff",
        "#f2f3f5",
        "#5865f2"
      ]
    },
    "length": 4332,
    "hashA": 3772584575,
    "hashB": 332776551
  },
  {
    "id": "telegraph",
    "label": "Telegraph",
    "tagline": "Dusk & spring messenger",
    "description": "Atmospheric dusk or spring wallpaper gradient, asymmetric cloud bubbles, cerulean accents, soft floating cards, and rounded compose dock.",
    "isAppClone": true,
    "defaultFontId": "lexend",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#f5f5f5",
        "quoteColor": "#64b5ef",
        "actionColor": "#9eb1c4",
        "boldColor": "#ffffff",
        "codeColor": "#7ce38b"
      },
      "light": {
        "proseColor": "#111827",
        "quoteColor": "#1d6ec9",
        "actionColor": "#52606d",
        "boldColor": "#000000",
        "codeColor": "#15803d"
      }
    },
    "previewKind": "telegraph",
    "defaultPalette": {
      "swatches": [
        "#0e1621",
        "#182533",
        "#5288c1"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#c8dfc8",
        "#effdde",
        "#3390ec"
      ]
    },
    "length": 3795,
    "hashA": 1664436530,
    "hashB": 2693196157
  },
  {
    "id": "manuscript",
    "label": "Manuscript",
    "tagline": "Literary novel edition",
    "description": "Pure editorial book reading column with quiet serif prose, borderless chapter-rule turn breaks, generous measure, and zero chat-bubble noise.",
    "isAppClone": true,
    "defaultFontId": "bookerly",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#f1e9dc",
        "quoteColor": "#e2c896",
        "actionColor": "#a89a87",
        "boldColor": "#fffaf0",
        "codeColor": "#98c379"
      },
      "light": {
        "proseColor": "#241e18",
        "quoteColor": "#8b5e34",
        "actionColor": "#736556",
        "boldColor": "#120e0b",
        "codeColor": "#3f6212"
      }
    },
    "previewKind": "manuscript",
    "defaultPalette": {
      "swatches": [
        "#151210",
        "#1e1a16",
        "#c9a66b"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#f8f3e9",
        "#fdfbf7",
        "#8b5e34"
      ]
    },
    "length": 2753,
    "hashA": 55340170,
    "hashB": 1310170898
  },
  {
    "id": "wireframe",
    "label": "Wireframe",
    "tagline": "CAD blueprint schematic",
    "description": "Translucent drafting blueprint over dual-scale coordinate grids, dashed 1px skeletons, L-bracket corner ticks, and precision mono geometry.",
    "defaultFontId": "jetbrains-mono",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#e0f2fe",
        "quoteColor": "#38bdf8",
        "actionColor": "#7aa2cc",
        "boldColor": "#ffffff",
        "codeColor": "#fbbf24"
      },
      "light": {
        "proseColor": "#0c2340",
        "quoteColor": "#0284c7",
        "actionColor": "#47688a",
        "boldColor": "#04101d",
        "codeColor": "#b45309"
      }
    },
    "previewKind": "wireframe",
    "defaultPalette": {
      "swatches": [
        "#060b12",
        "#0b1320",
        "#38bdf8"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#edf6fd",
        "#ffffff",
        "#0284c7"
      ]
    },
    "length": 6066,
    "hashA": 2552634247,
    "hashB": 2880127430
  },
  {
    "id": "liquid-glass",
    "label": "Liquid Glass",
    "tagline": "Specular frosted capsule",
    "description": "Aurora caustics, crisp frosted refraction header and composer pills, bright specular edge highlights, and airy floating cards.",
    "defaultFontId": "dm-sans",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#f0f9ff",
        "quoteColor": "#5eead4",
        "actionColor": "#8ab4d4",
        "boldColor": "#ffffff",
        "codeColor": "#93c5fd"
      },
      "light": {
        "proseColor": "#0c273b",
        "quoteColor": "#0f766e",
        "actionColor": "#4c6e85",
        "boldColor": "#031521",
        "codeColor": "#1d4ed8"
      }
    },
    "previewKind": "liquid",
    "defaultPalette": {
      "swatches": [
        "#050c17",
        "#0e1d30",
        "#5eead4"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#eaf6ff",
        "#ffffff",
        "#0d9488"
      ]
    },
    "length": 6978,
    "hashA": 3797296165,
    "hashB": 2416136192
  },
  {
    "id": "atelier-rail",
    "label": "Side Rail Atelier",
    "tagline": "Studio workstation",
    "description": "Desktop left architectural sidebar rail paired with a clean mobile bottom bar, warm amber accents, and crisp editorial separation.",
    "defaultFontId": "calibri",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#f7efe6",
        "quoteColor": "#f5b98b",
        "actionColor": "#a89687",
        "boldColor": "#ffffff",
        "codeColor": "#a7d1a0"
      },
      "light": {
        "proseColor": "#261a12",
        "quoteColor": "#b45309",
        "actionColor": "#756154",
        "boldColor": "#120b06",
        "codeColor": "#15803d"
      }
    },
    "previewKind": "rail",
    "defaultPalette": {
      "swatches": [
        "#12100e",
        "#1c1815",
        "#e09153"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#f8f3ec",
        "#ffffff",
        "#c26b2a"
      ]
    },
    "length": 4041,
    "hashA": 3329451894,
    "hashB": 1193154834
  },
  {
    "id": "floating-dock",
    "label": "Bottom Dock",
    "tagline": "Thumb-first floating capsule",
    "description": "Relocates navigation to a centered floating bottom capsule on desktop and mobile with directional coral bubbles and tactile pill controls.",
    "defaultFontId": "trebuchet",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#f1f5f9",
        "quoteColor": "#fca5a5",
        "actionColor": "#94a3b8",
        "boldColor": "#ffffff",
        "codeColor": "#6ee7b7"
      },
      "light": {
        "proseColor": "#1e293b",
        "quoteColor": "#e11d48",
        "actionColor": "#64748b",
        "boldColor": "#0f172a",
        "codeColor": "#047857"
      }
    },
    "previewKind": "dock",
    "defaultPalette": {
      "swatches": [
        "#090d1a",
        "#131a2f",
        "#ff6b6b"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#f6f7fb",
        "#ffffff",
        "#e11d48"
      ]
    },
    "length": 3707,
    "hashA": 2209791918,
    "hashB": 1691427469
  },
  {
    "id": "vellum",
    "label": "Vellum Folio",
    "tagline": "Broadsheet print edition",
    "description": "Pressed parchment or midnight folio paper, oxblood and brass accents, literary serif typography, 62ch measure, and double hairline rules.",
    "defaultFontId": "garamond",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#efe6d8",
        "quoteColor": "#e08e79",
        "actionColor": "#a8978a",
        "boldColor": "#fff9f0",
        "codeColor": "#a3be8c"
      },
      "light": {
        "proseColor": "#211711",
        "quoteColor": "#9c3226",
        "actionColor": "#6d5c50",
        "boldColor": "#120b07",
        "codeColor": "#3f6212"
      }
    },
    "previewKind": "vellum",
    "defaultPalette": {
      "swatches": [
        "#f3ece0",
        "#fcf9f2",
        "#9c3226"
      ],
      "isLight": true
    },
    "lightPalette": {
      "swatches": [
        "#f3ece0",
        "#fcf9f2",
        "#9c3226"
      ]
    },
    "length": 3179,
    "hashA": 1355164498,
    "hashB": 3188524797
  },
  {
    "id": "phosphor",
    "label": "Phosphor CRT",
    "tagline": "Retro 1984 terminal",
    "description": "True green-phosphor CRT glow, horizontal scanlines, monospace across every screen, command-line > prefixes, and sharp 2px hardware frames.",
    "defaultFontId": "ui-monospace",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#d8ffe4",
        "quoteColor": "#fbbf24",
        "actionColor": "#56b576",
        "boldColor": "#39ff7a",
        "codeColor": "#67e8f9"
      },
      "light": {
        "proseColor": "#052e16",
        "quoteColor": "#b45309",
        "actionColor": "#166534",
        "boldColor": "#022c22",
        "codeColor": "#0e7490"
      }
    },
    "previewKind": "terminal",
    "defaultPalette": {
      "swatches": [
        "#030804",
        "#061108",
        "#39ff7a"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#ecfdf3",
        "#ffffff",
        "#15803d"
      ]
    },
    "length": 4254,
    "hashA": 4276783823,
    "hashB": 265303086
  },
  {
    "id": "prism-grid",
    "label": "Prism Bauhaus",
    "tagline": "Swiss neo-brutalist grid",
    "description": "Gallery bone paper, ultramarine accent blocks, architectural blueprint grid, 2px ink borders, hard offset drop shadows, and press-in physics.",
    "defaultFontId": "verdana",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#f8fafc",
        "quoteColor": "#60a5fa",
        "actionColor": "#94a3b8",
        "boldColor": "#facc15",
        "codeColor": "#4ade80"
      },
      "light": {
        "proseColor": "#0f172a",
        "quoteColor": "#1d4ed8",
        "actionColor": "#475569",
        "boldColor": "#dc2626",
        "codeColor": "#15803d"
      }
    },
    "previewKind": "prism",
    "defaultPalette": {
      "swatches": [
        "#f2eee6",
        "#ffffff",
        "#1d4ed8"
      ],
      "isLight": true
    },
    "lightPalette": {
      "swatches": [
        "#f2eee6",
        "#ffffff",
        "#1d4ed8"
      ]
    },
    "length": 3782,
    "hashA": 1653024590,
    "hashB": 3334146455
  },
  {
    "id": "soft-tactile",
    "label": "Soft Tactile",
    "tagline": "Plush clay & pillow",
    "description": "Matte plum clay, borderless dual highlight and pillow shadows, oversized curves, deeply carved wells, and bouncy press physics.",
    "defaultFontId": "lexend",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#f6eff2",
        "quoteColor": "#f3a38d",
        "actionColor": "#a69ba9",
        "boldColor": "#ffffff",
        "codeColor": "#9ee6c0"
      },
      "light": {
        "proseColor": "#2d232e",
        "quoteColor": "#c2410c",
        "actionColor": "#766778",
        "boldColor": "#181119",
        "codeColor": "#0f766e"
      }
    },
    "previewKind": "tactile",
    "defaultPalette": {
      "swatches": [
        "#191820",
        "#23212d",
        "#f3a38d"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#f1edf2",
        "#f9f6fa",
        "#c26552"
      ]
    },
    "length": 3705,
    "hashA": 1268797701,
    "hashB": 1034953231
  },
  {
    "id": "velvet-stage",
    "label": "Velvet Stage",
    "tagline": "Cinema & VN theatre",
    "description": "Midnight velvet crimson, champagne gold rims, spotlight vignette atmosphere, illuminated speaker nameplates, and wide dialogue decks.",
    "defaultFontId": "fraunces",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#fbf2eb",
        "quoteColor": "#f6d59f",
        "actionColor": "#b8989e",
        "boldColor": "#ffffff",
        "codeColor": "#99f6e4"
      },
      "light": {
        "proseColor": "#2c1420",
        "quoteColor": "#9a5b13",
        "actionColor": "#7a5260",
        "boldColor": "#1a0912",
        "codeColor": "#0f766e"
      }
    },
    "previewKind": "stage",
    "defaultPalette": {
      "swatches": [
        "#11070d",
        "#1c0d16",
        "#eab364"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#fbf4ef",
        "#ffffff",
        "#b4741d"
      ]
    },
    "length": 3611,
    "hashA": 1289474891,
    "hashB": 206634538
  },
  {
    "id": "obsidian-ink",
    "label": "Obsidian Zen",
    "tagline": "Disappearing sanctuary",
    "description": "Pitch ink with whisper-sage accents, fading chrome that melts away until hovered, borderless surface steps, and spacious serene reading.",
    "defaultFontId": "charter",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#e6eaec",
        "quoteColor": "#9cc9b9",
        "actionColor": "#7a8690",
        "boldColor": "#ffffff",
        "codeColor": "#8ab8a8"
      },
      "light": {
        "proseColor": "#1f2933",
        "quoteColor": "#2f6f5e",
        "actionColor": "#6b7785",
        "boldColor": "#0b1218",
        "codeColor": "#047857"
      }
    },
    "previewKind": "ink",
    "defaultPalette": {
      "swatches": [
        "#08090b",
        "#101216",
        "#8ab8a8"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#f5f7f6",
        "#ffffff",
        "#2f6f5e"
      ]
    },
    "length": 2974,
    "hashA": 833655087,
    "hashB": 3109165898
  },
  {
    "id": "ribbon-ledger",
    "label": "Ribbon Ledger",
    "tagline": "Dense precision console",
    "description": "Gunmetal slate with surgical mint indicators, compact desktop left rail, crisp 5px corners, machined wells, and tabular density.",
    "defaultFontId": "segoe-ui",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#eef2f6",
        "quoteColor": "#5eead4",
        "actionColor": "#8d99a8",
        "boldColor": "#ffffff",
        "codeColor": "#38bdf8"
      },
      "light": {
        "proseColor": "#0f172a",
        "quoteColor": "#0f766e",
        "actionColor": "#526071",
        "boldColor": "#020617",
        "codeColor": "#0369a1"
      }
    },
    "previewKind": "ledger",
    "defaultPalette": {
      "swatches": [
        "#101216",
        "#171b22",
        "#2dd4bf"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#f1f5f9",
        "#ffffff",
        "#0f766e"
      ]
    },
    "length": 3794,
    "hashA": 4272479362,
    "hashB": 1906181943
  },
  {
    "id": "broadsheet",
    "label": "Broadsheet",
    "tagline": "Editorial column print",
    "description": "High-contrast newspaper rules, serif narrative measure, hairline dividers, sharp corners, and vermilion edition accents.",
    "defaultFontId": "baskerville",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#edeae4",
        "quoteColor": "#f5b041",
        "actionColor": "#a6a199",
        "boldColor": "#ffffff",
        "codeColor": "#7dd3fc"
      },
      "light": {
        "proseColor": "#161616",
        "quoteColor": "#b91c1c",
        "actionColor": "#525252",
        "boldColor": "#000000",
        "codeColor": "#1d4ed8"
      }
    },
    "previewKind": "broadsheet",
    "defaultPalette": {
      "swatches": [
        "#141413",
        "#1e1d1b",
        "#d9483b"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#f8f5ef",
        "#ffffff",
        "#b91c1c"
      ]
    },
    "length": 2688,
    "hashA": 813324740,
    "hashB": 1362255360
  },
  {
    "id": "cyberdeck",
    "label": "Cyberdeck",
    "tagline": "Chamfered neon console",
    "description": "High-energy darkroom console with chamfered cuts, electric magenta and cyan hairline telemetry accents, and sharp rectangular switches.",
    "defaultFontId": "jetbrains-mono",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#e2f4ff",
        "quoteColor": "#22d3ee",
        "actionColor": "#94a3b8",
        "boldColor": "#ffffff",
        "codeColor": "#f472b6"
      },
      "light": {
        "proseColor": "#0f172a",
        "quoteColor": "#0284c7",
        "actionColor": "#475569",
        "boldColor": "#000000",
        "codeColor": "#be185d"
      }
    },
    "previewKind": "cyberdeck",
    "defaultPalette": {
      "swatches": [
        "#090b12",
        "#111625",
        "#06b6d4"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#f1f5f9",
        "#e2e8f0",
        "#db2777"
      ]
    },
    "length": 3220,
    "hashA": 492573246,
    "hashB": 83734702
  },
  {
    "id": "split-deck",
    "label": "Split-Deck",
    "tagline": "Focused command split",
    "description": "Dual-pane workbench aesthetic with a crisp left control rail, recessed slate reading deck, amber status accents, and tactile pill switches.",
    "defaultFontId": "dm-sans",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#eef2f6",
        "quoteColor": "#fbbf24",
        "actionColor": "#94a3b8",
        "boldColor": "#ffffff",
        "codeColor": "#6ee7b7"
      },
      "light": {
        "proseColor": "#18181b",
        "quoteColor": "#b45309",
        "actionColor": "#52525b",
        "boldColor": "#000000",
        "codeColor": "#047857"
      }
    },
    "previewKind": "splitdeck",
    "defaultPalette": {
      "swatches": [
        "#12151a",
        "#1b2028",
        "#f59e0b"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#f4f5f7",
        "#ffffff",
        "#d97706"
      ]
    },
    "length": 3139,
    "hashA": 3457589393,
    "hashB": 3069614768
  },
  {
    "id": "gallery-zine",
    "label": "Gallery Zine",
    "tagline": "Playful risograph cards",
    "description": "Expressive indie-zine canvas with crisp offset ink shadows, coral and cobalt accents, generous pill spacing, and chunky tactile switches.",
    "defaultFontId": "lexend",
    "defaultProseColors": {
      "dark": {
        "proseColor": "#fff8f0",
        "quoteColor": "#ff7b72",
        "actionColor": "#c7b8c9",
        "boldColor": "#ffffff",
        "codeColor": "#7ee787"
      },
      "light": {
        "proseColor": "#191418",
        "quoteColor": "#e11d48",
        "actionColor": "#5c5059",
        "boldColor": "#000000",
        "codeColor": "#1d4ed8"
      }
    },
    "previewKind": "zine",
    "defaultPalette": {
      "swatches": [
        "#1d1624",
        "#2a2034",
        "#ff6b6b"
      ],
      "isLight": false
    },
    "lightPalette": {
      "swatches": [
        "#fff9f2",
        "#ffffff",
        "#ff4d6d"
      ]
    },
    "length": 2900,
    "hashA": 742527197,
    "hashB": 1841403117
  }
];

const PRESET_LENGTHS = new Set<number>(CUSTOM_CSS_PRESET_META.map((meta) => meta.length));
const PRESET_BY_FINGERPRINT = new Map<string, CustomCssPresetMeta>(
  CUSTOM_CSS_PRESET_META.map((meta) => [`${meta.length}:${meta.hashA}:${meta.hashB}`, meta])
);

let lastMatchInput = '';
let lastMatchResult: CustomCssPresetMeta | undefined = CUSTOM_CSS_PRESET_META[0];

export function findMatchingCssPresetMeta(css: string): CustomCssPresetMeta | undefined {
  if (css === lastMatchInput) {
    return lastMatchResult;
  }
  const normalized = css.trim();
  let result: CustomCssPresetMeta | undefined;
  if (!normalized) {
    result = CUSTOM_CSS_PRESET_META[0];
  } else if (PRESET_LENGTHS.has(normalized.length)) {
    const fp = computeCssFingerprint(normalized);
    result = PRESET_BY_FINGERPRINT.get(`${fp.length}:${fp.hashA}:${fp.hashB}`);
  }
  lastMatchInput = css;
  lastMatchResult = result;
  return result;
}

const presetCssCache = new Map<CustomCssPresetId, string>();

async function importCssPresetModule(id: CustomCssPresetId): Promise<string> {
  switch (id) {
    case 'bubbles':
      return (await import('./cssPresets/bubbles')).css;
    case 'relay':
      return (await import('./cssPresets/relay')).css;
    case 'strife':
      return (await import('./cssPresets/strife')).css;
    case 'telegraph':
      return (await import('./cssPresets/telegraph')).css;
    case 'manuscript':
      return (await import('./cssPresets/manuscript')).css;
    case 'wireframe':
      return (await import('./cssPresets/wireframe')).css;
    case 'liquid-glass':
      return (await import('./cssPresets/liquid-glass')).css;
    case 'atelier-rail':
      return (await import('./cssPresets/atelier-rail')).css;
    case 'floating-dock':
      return (await import('./cssPresets/floating-dock')).css;
    case 'vellum':
      return (await import('./cssPresets/vellum')).css;
    case 'phosphor':
      return (await import('./cssPresets/phosphor')).css;
    case 'prism-grid':
      return (await import('./cssPresets/prism-grid')).css;
    case 'soft-tactile':
      return (await import('./cssPresets/soft-tactile')).css;
    case 'velvet-stage':
      return (await import('./cssPresets/velvet-stage')).css;
    case 'obsidian-ink':
      return (await import('./cssPresets/obsidian-ink')).css;
    case 'ribbon-ledger':
      return (await import('./cssPresets/ribbon-ledger')).css;
    case 'broadsheet':
      return (await import('./cssPresets/broadsheet')).css;
    case 'cyberdeck':
      return (await import('./cssPresets/cyberdeck')).css;
    case 'split-deck':
      return (await import('./cssPresets/split-deck')).css;
    case 'gallery-zine':
      return (await import('./cssPresets/gallery-zine')).css;
    default:
      return '';
  }
}

export async function loadCssPresetBody(id: CustomCssPresetId): Promise<string> {
  if (id === 'studio-classic') return '';
  const cached = presetCssCache.get(id);
  if (cached !== undefined) {
    return cached;
  }
  const css = await importCssPresetModule(id);
  presetCssCache.set(id, css);
  return css;
}
