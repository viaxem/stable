/**
 * Six first-party Showcase Modules demonstrating Stable's supercharged Tack Room
 * engine across Romance/VN, Tabletop RPG, Mystery/Noir, World Sim,
 * Sci-Fi/Cyberpunk, and Anti-Slop Prose Craft.
 *
 * Every module uses purely declarative JSON rules, allowlisted opt-in theme
 * tokens, and sandboxed zero-eval LoreScript v2 hooks — zero core special cases.
 */
import type { TackRoomModuleManifest } from './tackRoom';

export const BUILTIN_SHOWCASE_MODULES: readonly TackRoomModuleManifest[] = [
  {
    id: 'hearts-and-choices',
    name: 'Hearts & Choices',
    version: '1.0.0',
    description:
      'Romance & visual-novel engine with drop-down Affinity/Trust/Tension meters, clickable dialogue choices, milestone banners, and mood-synced portraits.',
    author: 'Stable',
    source: 'stable',
    kind: 'status-hud',
    engine: {
      category: 'romance',
      tagline: 'Affinity meters · clickable choices · mood portraits',
      showcase: true,
      promptHint:
        'Keep prose warm, natural, and character-driven. Only when feelings noticeably shift, emit compact tags like <affinity=+4>, <trust=+2>, <tension=-5>, <mood=warm>, or <bond=Shared a quiet truth>. At genuine turning points, offer 2–3 concise <choice>reply</choice> options at the very end.',
      defaultVars: {
        affinity: '35',
        trust: '40',
        tension: '25',
        char_mood: 'guarded',
        relationship_tier: 'Acquaintance',
        bond_milestones: '[ ] First honest laugh\n[ ] Shared a private fear\n[ ] Kept a hard promise\n[ ] Lowered their guard',
        promises: '',
      },
      themeTokens: {
        light: {
          '--accent': '#be4b68',
          '--accent-hover': '#a33b56',
          '--tr-card-bg': 'rgba(190, 75, 104, 0.06)',
          '--tr-card-border': 'rgba(190, 75, 104, 0.28)',
          '--tr-choice-bg': 'rgba(190, 75, 104, 0.07)',
          '--tr-choice-border': 'rgba(190, 75, 104, 0.28)',
          '--tr-choice-hover': 'rgba(190, 75, 104, 0.14)',
        },
        dark: {
          '--accent': '#e57b96',
          '--accent-hover': '#f094ab',
          '--tr-card-bg': 'rgba(229, 123, 150, 0.08)',
          '--tr-card-border': 'rgba(229, 123, 150, 0.28)',
          '--tr-choice-bg': 'rgba(229, 123, 150, 0.08)',
          '--tr-choice-border': 'rgba(229, 123, 150, 0.28)',
          '--tr-choice-hover': 'rgba(229, 123, 150, 0.16)',
        },
      },
      tagRules: [
        {
          id: 'hc-aff',
          tag: 'affinity',
          mode: 'delta_var',
          varKey: 'affinity',
          op: 'delta',
          min: 0,
          max: 100,
          label: 'Affinity',
          cardTone: 'accent',
          enabled: true,
        },
        {
          id: 'hc-trust',
          tag: 'trust',
          mode: 'delta_var',
          varKey: 'trust',
          op: 'delta',
          min: 0,
          max: 100,
          label: 'Trust',
          cardTone: 'emerald',
          enabled: true,
        },
        {
          id: 'hc-tension',
          tag: 'tension',
          mode: 'delta_var',
          varKey: 'tension',
          op: 'delta',
          min: 0,
          max: 100,
          label: 'Tension',
          cardTone: 'amber',
          enabled: true,
        },
        {
          id: 'hc-mood',
          tag: 'mood',
          mode: 'mood',
          varKey: 'char_mood',
          enabled: true,
        },
        {
          id: 'hc-bond',
          tag: 'bond',
          mode: 'card',
          alsoVarKey: 'promises',
          alsoOp: 'list_diff',
          label: 'Bond Moment',
          cardTone: 'accent',
          enabled: true,
        },
        {
          id: 'hc-promise',
          tag: 'promise',
          mode: 'list_diff',
          varKey: 'promises',
          op: 'list_diff',
          enabled: true,
        },
        {
          id: 'hc-choice',
          tag: 'choice',
          mode: 'choice',
          choiceAction: 'insert',
          enabled: true,
        },
      ],
      promptRules: [
        {
          id: 'hc-state',
          label: 'Emotional State',
          position: 'after_char',
          content:
            '[Relationship: {{var:relationship_tier|Acquaintance}} · Affinity {{var:affinity|35}}/100 · Trust {{var:trust|40}}/100 · Tension {{var:tension|25}}/100 · Mood: {{var:char_mood|guarded}}.{{if var:promises}} Remembered moments: {{var:promises}}.{{/if}} Let emotion show subtly through body language and subtext.]',
          enabled: true,
        },
      ],
      hudWidgets: [
        {
          id: 'hc-hud-aff',
          label: 'Affinity',
          slot: 'top-meter',
          format: 'bar',
          varKey: 'affinity',
          max: 100,
          tone: 'accent',
          defaultValue: '35',
        },
        {
          id: 'hc-hud-trust',
          label: 'Trust',
          slot: 'top-meter',
          format: 'bar',
          varKey: 'trust',
          max: 100,
          tone: 'emerald',
          defaultValue: '40',
        },
        {
          id: 'hc-hud-tension',
          label: 'Tension',
          slot: 'top-meter',
          format: 'bar',
          varKey: 'tension',
          max: 100,
          tone: 'amber',
          defaultValue: '25',
        },
        {
          id: 'hc-hud-mood',
          label: 'Mood',
          slot: 'top-meter',
          format: 'text',
          varKey: 'char_mood',
          tone: 'accent',
          defaultValue: 'guarded',
        },
        {
          id: 'hc-tab-tier',
          label: 'Relationship',
          slot: 'side-drawer',
          tab: 'Bond',
          format: 'select',
          varKey: 'relationship_tier',
          options: ['Strangers', 'Acquaintance', 'Guarded Friends', 'Close', 'Devoted'],
          defaultValue: 'Acquaintance',
        },
        {
          id: 'hc-tab-milestones',
          label: 'Milestones',
          slot: 'side-drawer',
          tab: 'Bond',
          format: 'checklist',
          varKey: 'bond_milestones',
          defaultValue:
            '[ ] First honest laugh\n[ ] Shared a private fear\n[ ] Kept a hard promise\n[ ] Lowered their guard',
        },
        {
          id: 'hc-tab-promises',
          label: 'Shared Moments',
          slot: 'side-drawer',
          tab: 'Memories',
          format: 'list',
          varKey: 'promises',
          defaultValue: '',
        },
        {
          id: 'hc-btn-clear',
          label: 'Ease Tension (-15)',
          slot: 'side-drawer',
          tab: 'Bond',
          format: 'button',
          varKey: 'tension',
          action: 'inc_var',
          actionValue: '-15',
          tone: 'emerald',
        },
      ],
      commands: [
        {
          trigger: '*\\choices',
          description: 'Ask for 3 concise branching reply choices',
          action: 'insert',
          template: '(Offer 3 natural <choice>...</choice> directions at the end of this beat.)',
        },
        {
          trigger: '*\\clearair',
          description: 'Lower scene tension by 15 points',
          action: 'inc_var',
          varKey: 'tension',
          value: '-15',
        },
      ],
      headerActions: [
        { id: 'hc-act-bond', label: 'Bond', icon: 'heart', action: 'toggle_hud' },
      ],
      script: `var aff = parseInt(context.vars.affinity || "35", 10);
var trust = parseInt(context.vars.trust || "40", 10);
var tension = parseInt(context.vars.tension || "25", 10);
if (isNaN(aff)) aff = 35;
if (isNaN(trust)) trust = 40;
if (isNaN(tension)) tension = 25;
if (aff >= 80 && trust >= 75) {
  context.vars.relationship_tier = "Devoted";
  context.character.personality += "\\n[Bond Cue: {{char}} speaks with unmistakable warmth and quiet devotion.]";
} else if (aff >= 60 && trust >= 55) {
  context.vars.relationship_tier = "Close";
  context.character.personality += "\\n[Bond Cue: {{char}} drops formalities and reaches out instinctively.]";
} else if (trust < 25) {
  context.character.personality += "\\n[Bond Cue: {{char}} keeps emotional distance and weighs every word carefully.]";
}
if (tension >= 70) {
  context.character.scenario += "\\n[Subtext: Emotional tension is taut; pauses and glances carry more weight than speeches.]";
}`,
      hooks: {
        onTurnEnd: `if (context.event && context.event.payload && context.event.payload.captured) {
  var cap = parseInt(context.event.payload.captured || "0", 10);
  if (cap > 0 && context.audio) context.audio.cue("warm");
}`,
      },
    },
  },
  {
    id: 'delve-ledger',
    name: 'Delve Ledger',
    version: '1.0.0',
    description:
      'Tabletop RPG toolkit with HP/Stamina/Gold/Guard drop-down meters, interactive gear & condition drawer, delta inventory tags, and inline d20 skill checks.',
    author: 'Stable',
    source: 'stable',
    kind: 'status-hud',
    engine: {
      category: 'rpg',
      tagline: 'HP & gear drawer · delta loot · inline d20 checks',
      showcase: true,
      promptHint:
        'Keep encounters brisk and tactical. When stats or gear change, emit compact delta tags like <hp=-8>, <stamina=-5>, <gold=+25>, <inv=+Brass Key/-Torch>, <condition=+Fatigued>, or <loot=Iron Signet>. For genuinely risky actions, emit a single <check skill="Stealth" dc="14" label="Slip past the watchman"> and pause for the roll.',
      defaultVars: {
        hp: '100',
        hp_max: '100',
        stamina: '60',
        stamina_max: '60',
        gold: '45',
        guard: '12',
        stance: 'Balanced',
        torch_lit: 'true',
        shield_raised: 'false',
        inventory: 'Traveler Pack, Waterskin, Flint & Steel, Short Blade',
        conditions: '',
      },
      themeTokens: {
        light: {
          '--accent': '#9a6b24',
          '--accent-hover': '#7e5519',
          '--tr-card-bg': 'rgba(154, 107, 36, 0.06)',
          '--tr-card-border': 'rgba(154, 107, 36, 0.28)',
        },
        dark: {
          '--accent': '#d9a44b',
          '--accent-hover': '#e5b768',
          '--tr-card-bg': 'rgba(217, 164, 75, 0.08)',
          '--tr-card-border': 'rgba(217, 164, 75, 0.28)',
        },
      },
      tagRules: [
        { id: 'dl-hp', tag: 'hp', mode: 'delta_var', varKey: 'hp', op: 'delta', min: 0, max: 999, label: 'HP', cardTone: 'danger', enabled: true },
        { id: 'dl-st', tag: 'stamina', mode: 'delta_var', varKey: 'stamina', op: 'delta', min: 0, max: 999, label: 'Stamina', cardTone: 'indigo', enabled: true },
        { id: 'dl-gp', tag: 'gold', mode: 'delta_var', varKey: 'gold', op: 'delta', min: 0, max: 999999, label: 'Gold', cardTone: 'amber', enabled: true },
        { id: 'dl-guard', tag: 'guard', mode: 'delta_var', varKey: 'guard', op: 'delta', min: 0, max: 40, label: 'Guard', cardTone: 'accent', enabled: true },
        { id: 'dl-inv', tag: 'inv', mode: 'list_diff', varKey: 'inventory', op: 'list_diff', enabled: true },
        { id: 'dl-cond', tag: 'condition', mode: 'list_diff', varKey: 'conditions', op: 'list_diff', enabled: true },
        { id: 'dl-loot', tag: 'loot', mode: 'card', alsoVarKey: 'inventory', alsoOp: 'list_diff', label: 'Loot Acquired', cardTone: 'amber', enabled: true },
        { id: 'dl-check', tag: 'check', mode: 'skill_check', cardTone: 'indigo', enabled: true },
      ],
      promptRules: [
        {
          id: 'dl-state',
          label: 'Party Vitals',
          position: 'after_char',
          content:
            '[Ledger: HP {{var:hp|100}}/{{var:hp_max|100}} · Stamina {{var:stamina|60}}/{{var:stamina_max|60}} · Gold {{var:gold|45}}g · Guard {{var:guard|12}} · Stance: {{var:stance|Balanced}}{{if var:torch_lit}} · Torch lit{{/if}}{{if var:shield_raised}} · Shield raised{{/if}}{{if var:conditions}} · Conditions: {{var:conditions}}{{/if}}.]',
          enabled: true,
        },
      ],
      hudWidgets: [
        { id: 'dl-hud-hp', label: 'HP', slot: 'top-meter', format: 'bar', varKey: 'hp', maxVarKey: 'hp_max', max: 100, tone: 'emerald', defaultValue: '100' },
        { id: 'dl-hud-st', label: 'Stamina', slot: 'top-meter', format: 'bar', varKey: 'stamina', maxVarKey: 'stamina_max', max: 60, tone: 'indigo', defaultValue: '60' },
        { id: 'dl-hud-gp', label: 'Gold', slot: 'top-meter', format: 'counter', varKey: 'gold', unit: 'g', tone: 'amber', defaultValue: '45' },
        { id: 'dl-hud-ac', label: 'Guard', slot: 'top-meter', format: 'counter', varKey: 'guard', tone: 'accent', defaultValue: '12' },
        { id: 'dl-tab-inv', label: 'Inventory', slot: 'side-drawer', tab: 'Gear', format: 'list', varKey: 'inventory', defaultValue: 'Traveler Pack, Waterskin, Flint & Steel, Short Blade' },
        { id: 'dl-tab-torch', label: 'Torch Lit', slot: 'side-drawer', tab: 'Gear', format: 'toggle', varKey: 'torch_lit', defaultValue: 'true' },
        { id: 'dl-tab-shield', label: 'Shield Raised', slot: 'side-drawer', tab: 'Gear', format: 'toggle', varKey: 'shield_raised', defaultValue: 'false' },
        { id: 'dl-tab-stance', label: 'Stance', slot: 'side-drawer', tab: 'Status', format: 'select', varKey: 'stance', options: ['Balanced', 'Defensive', 'Pressing', 'Stealth'], defaultValue: 'Balanced' },
        { id: 'dl-tab-cond', label: 'Conditions', slot: 'side-drawer', tab: 'Status', format: 'list', varKey: 'conditions', defaultValue: '' },
        { id: 'dl-btn-rest', label: 'Short Rest (+20 HP)', slot: 'side-drawer', tab: 'Status', format: 'button', varKey: 'hp', action: 'inc_var', actionValue: '20', tone: 'emerald' },
      ],
      commands: [
        { trigger: '*\\rest', description: 'Restore 20 HP during a brief rest', action: 'inc_var', varKey: 'hp', value: '20' },
        { trigger: '*\\heal', description: 'Restore 15 HP', action: 'inc_var', varKey: 'hp', value: '15' },
        { trigger: '*\\check', description: 'Prompt a d20 skill check on the current beat', action: 'insert', template: '(Resolve this risky action with a <check skill="Check" dc="12">.)' },
      ],
      headerActions: [
        { id: 'dl-act-hud', label: 'Ledger', icon: 'shield', action: 'toggle_hud' },
      ],
      script: `var maxHp = parseInt(context.vars.hp_max || "100", 10);
var hp = parseInt(context.vars.hp || String(maxHp), 10);
if (isNaN(maxHp) || maxHp < 1) maxHp = 100;
if (isNaN(hp)) hp = maxHp;
if (hp > maxHp) hp = maxHp;
if (hp < 0) hp = 0;
context.vars.hp = String(hp);
if (hp <= 25) {
  context.character.scenario += "\\n[Wounded: The protagonist is badly hurt; exertion carries visible risk.]";
}
if (context.vars.shield_raised === "true") {
  context.character.scenario += "\\n[Tactical: Guard is raised defensively.]";
}`,
    },
  },
  {
    id: 'casefile-noir',
    name: 'Casefile Noir',
    version: '1.0.0',
    description:
      'Mystery & detective board with a Heat meter, tucked Clue Checklist, Suspect roster, red-herring tracker, and dramatic Contradiction callout cards.',
    author: 'Stable',
    source: 'stable',
    kind: 'status-hud',
    engine: {
      category: 'mystery',
      tagline: 'Clue checklist · suspect board · contradiction cards',
      showcase: true,
      promptHint:
        'Keep clues concrete, fair, and grounded in physical detail. When evidence surfaces, emit <clue=Short clue description>. When testimony breaks against facts, emit <contradiction=What clashed>. Track new persons of interest with <suspect=+Name> and suspicion changes with <heat=+10>.',
      defaultVars: {
        heat: '15',
        leads: '1',
        case_phase: 'Opening Inquiry',
        evidence: '[ ] Torn coat button near the side door\n[ ] Rain-smudged receipt from 11:40 PM',
        suspects: '',
        red_herrings: '',
      },
      themeTokens: {
        light: {
          '--accent': '#b45309',
          '--accent-hover': '#92400e',
          '--tr-card-bg': 'rgba(180, 83, 9, 0.06)',
          '--tr-card-border': 'rgba(180, 83, 9, 0.28)',
        },
        dark: {
          '--bg-app': '#0f1318',
          '--bg-surface': '#161b22',
          '--bg-surface-2': '#1c232d',
          '--accent': '#d99a38',
          '--accent-hover': '#e6ad54',
          '--tr-card-bg': 'rgba(217, 154, 56, 0.08)',
          '--tr-card-border': 'rgba(217, 154, 56, 0.30)',
        },
      },
      tagRules: [
        { id: 'cn-heat', tag: 'heat', mode: 'delta_var', varKey: 'heat', op: 'delta', min: 0, max: 100, label: 'Heat', cardTone: 'danger', enabled: true },
        { id: 'cn-clue', tag: 'clue', mode: 'card', alsoVarKey: 'evidence', alsoOp: 'checklist', label: 'Clue Found', cardTone: 'amber', enabled: true },
        { id: 'cn-contra', tag: 'contradiction', mode: 'card', label: 'Contradiction', cardTone: 'danger', enabled: true },
        { id: 'cn-suspect', tag: 'suspect', mode: 'list_diff', varKey: 'suspects', op: 'list_diff', enabled: true },
        { id: 'cn-herring', tag: 'herring', mode: 'list_diff', varKey: 'red_herrings', op: 'list_diff', enabled: true },
        { id: 'cn-phase', tag: 'phase', mode: 'capture_var', varKey: 'case_phase', enabled: true },
      ],
      promptRules: [
        {
          id: 'cn-state',
          label: 'Case Status',
          position: 'after_char',
          content:
            '[Casefile: Phase "{{var:case_phase|Opening Inquiry}}" · Heat {{var:heat|15}}/100{{if var:suspects}} · Suspects: {{var:suspects}}{{/if}}{{if var:evidence}} · Known Clues:\n{{var:evidence}}{{/if}}]',
          enabled: true,
        },
      ],
      hudWidgets: [
        { id: 'cn-hud-heat', label: 'Heat', slot: 'top-meter', format: 'bar', varKey: 'heat', max: 100, tone: 'danger', defaultValue: '15' },
        { id: 'cn-hud-leads', label: 'Leads', slot: 'top-meter', format: 'counter', varKey: 'leads', tone: 'amber', defaultValue: '1' },
        { id: 'cn-hud-phase', label: 'Phase', slot: 'top-meter', format: 'text', varKey: 'case_phase', tone: 'accent', defaultValue: 'Opening Inquiry' },
        { id: 'cn-tab-ev', label: 'Evidence', slot: 'side-drawer', tab: 'Clues', format: 'checklist', varKey: 'evidence', defaultValue: '[ ] Torn coat button near the side door\n[ ] Rain-smudged receipt from 11:40 PM' },
        { id: 'cn-tab-sus', label: 'Suspects', slot: 'side-drawer', tab: 'Suspects', format: 'list', varKey: 'suspects', defaultValue: '' },
        { id: 'cn-tab-rh', label: 'Red Herrings', slot: 'side-drawer', tab: 'Board', format: 'list', varKey: 'red_herrings', defaultValue: '' },
        { id: 'cn-btn-deduce', label: 'Press Contradiction', slot: 'side-drawer', tab: 'Board', format: 'button', varKey: 'case_phase', action: 'insert', actionValue: '(Examine the collected clues together and press the strongest contradiction.)', tone: 'amber' },
      ],
      commands: [
        { trigger: '*\\deduce', description: 'Insert a structured deduction beat', action: 'insert', template: '(Compare our confirmed clues against every suspect alibi and reveal one contradiction or loose end.)' },
        { trigger: '*\\cooloff', description: 'Lower suspicion / heat by 10', action: 'inc_var', varKey: 'heat', value: '-10' },
      ],
      headerActions: [
        { id: 'cn-act-file', label: 'Casefile', icon: 'eye', action: 'toggle_hud' },
      ],
      script: `var ev = context.vars.evidence || "";
var lines = ev.split("\\n").filter(function (l) { return l.trim().length > 0; });
context.vars.leads = String(lines.length);
if (lines.length >= 6) {
  context.vars.case_phase = "Final Reckoning";
  context.character.scenario += "\\n[Mystery Pacing: Enough evidence is on the table for the central lie to fracture.]";
} else if (lines.length >= 3) {
  context.vars.case_phase = "Tightening Net";
}`,
      hooks: {
        onTurnEnd: `if (context.event && context.event.payload && parseInt(context.event.payload.captured || "0", 10) > 0) {
  if (context.audio) context.audio.cue("page");
}`,
      },
    },
  },
  {
    id: 'turning-world',
    name: 'Turning World',
    version: '1.0.0',
    description:
      'Living world clock with Day, Time Phase, Weather, and Location controls plus LoreScript lighting, soundscape, and crowd atmosphere injection.',
    author: 'Stable',
    source: 'stable',
    kind: 'status-hud',
    engine: {
      category: 'world',
      tagline: 'Day & weather clock · lighting cues · scene shifts',
      showcase: true,
      promptHint:
        'Only when time, weather, or location actually shifts, emit a compact tag like <time=Dusk>, <weather=Heavy Rain>, <loc=Harbor Pier>, or <day=+1>. Keep atmosphere woven naturally into action rather than pausing to announce it.',
      defaultVars: {
        day: '1',
        time_phase: 'Morning',
        weather: 'Clear',
        location: 'Town Square',
        crowded: 'true',
        indoors: 'false',
        visited: 'Town Square',
      },
      themeTokens: {
        light: {
          '--accent': '#435599',
          '--accent-hover': '#354580',
        },
        dark: {
          '--accent': '#8aa0f0',
          '--accent-hover': '#a2b4f5',
        },
      },
      tagRules: [
        { id: 'tw-day', tag: 'day', mode: 'delta_var', varKey: 'day', op: 'delta', min: 1, max: 9999, label: 'Day', cardTone: 'indigo', enabled: true },
        { id: 'tw-time', tag: 'time', mode: 'capture_var', varKey: 'time_phase', enabled: true },
        { id: 'tw-weather', tag: 'weather', mode: 'capture_var', varKey: 'weather', enabled: true },
        { id: 'tw-loc', tag: 'loc', mode: 'card', alsoVarKey: 'location', alsoOp: 'set', label: 'Location', cardTone: 'indigo', enabled: true },
      ],
      promptRules: [
        {
          id: 'tw-env',
          label: 'World Atmosphere',
          position: 'post_history',
          content:
            '[World: Day {{var:day|1}} · {{var:time_phase|Morning}} · {{var:weather|Clear}} · Location: {{var:location|Town Square}}.{{if var:indoors}} Indoors.{{/if}}{{if var:crowded}} Busy surroundings with background movement.{{/if}}]',
          enabled: true,
        },
      ],
      hudWidgets: [
        { id: 'tw-hud-day', label: 'Day', slot: 'top-meter', format: 'counter', varKey: 'day', min: 1, tone: 'indigo', defaultValue: '1' },
        { id: 'tw-hud-time', label: 'Time', slot: 'top-meter', format: 'text', varKey: 'time_phase', tone: 'amber', defaultValue: 'Morning' },
        { id: 'tw-hud-weather', label: 'Weather', slot: 'top-meter', format: 'text', varKey: 'weather', tone: 'accent', defaultValue: 'Clear' },
        { id: 'tw-hud-loc', label: 'Location', slot: 'top-meter', format: 'text', varKey: 'location', tone: 'emerald', defaultValue: 'Town Square' },
        { id: 'tw-tab-time', label: 'Time Phase', slot: 'side-drawer', tab: 'Scene', format: 'select', varKey: 'time_phase', options: ['Dawn', 'Morning', 'Afternoon', 'Dusk', 'Night', 'Late Night'], defaultValue: 'Morning' },
        { id: 'tw-tab-weather', label: 'Weather', slot: 'side-drawer', tab: 'Scene', format: 'select', varKey: 'weather', options: ['Clear', 'Overcast', 'Light Rain', 'Storm', 'Fog', 'Snow', 'Windy'], defaultValue: 'Clear' },
        { id: 'tw-tab-crowd', label: 'Crowded Area', slot: 'side-drawer', tab: 'Scene', format: 'toggle', varKey: 'crowded', defaultValue: 'true' },
        { id: 'tw-tab-indoor', label: 'Indoors', slot: 'side-drawer', tab: 'Scene', format: 'toggle', varKey: 'indoors', defaultValue: 'false' },
        { id: 'tw-tab-vis', label: 'Visited Places', slot: 'side-drawer', tab: 'World', format: 'list', varKey: 'visited', defaultValue: 'Town Square' },
        { id: 'tw-btn-day', label: 'Next Day (+1)', slot: 'side-drawer', tab: 'World', format: 'button', varKey: 'day', action: 'inc_var', actionValue: '1', tone: 'indigo' },
      ],
      commands: [
        { trigger: '*\\nextday', description: 'Advance world clock by 1 day', action: 'inc_var', varKey: 'day', value: '1' },
      ],
      headerActions: [
        { id: 'tw-act-world', label: 'World', icon: 'compass', action: 'toggle_hud' },
      ],
      script: `var phase = (context.vars.time_phase || "Morning").toLowerCase();
var weather = (context.vars.weather || "Clear").toLowerCase();
var indoors = context.vars.indoors === "true";
if (phase === "night" || phase === "late night") {
  context.character.scenario += indoors
    ? "\\n[Lighting: Low interior light; shadows stretch past the doorway and outside feels quiet.]"
    : "\\n[Lighting: Dim night air, sparse pools of lamplight, sharper distant sounds.]";
} else if (phase === "dusk") {
  context.character.scenario += "\\n[Lighting: Amber dusk cooling toward twilight; people hurry to finish errands.]";
}
if (weather.indexOf("rain") !== -1 || weather.indexOf("storm") !== -1) {
  context.character.scenario += indoors
    ? "\\n[Weather: Rain taps steadily against glass and roof while air feels damp and muffled.]"
    : "\\n[Weather: Slick surfaces, damp clothes, and steady rain reshape visibility and pacing.]";
} else if (weather.indexOf("fog") !== -1) {
  context.character.scenario += "\\n[Weather: Fog shortens sightlines and softens footsteps.]";
}`,
    },
  },
  {
    id: 'ghostdeck-terminal',
    name: 'Ghostdeck Terminal',
    version: '1.0.0',
    description:
      'Sci-fi & cyberpunk ops HUD with Trace/Integrity bars, Credits counter, contract checklist, Stealth/Overclock toggles, and inline ICE hack checks.',
    author: 'Stable',
    source: 'stable',
    kind: 'status-hud',
    engine: {
      category: 'scifi',
      tagline: 'Trace meter · contract checklist · hack checks',
      showcase: true,
      promptHint:
        'Keep tech crisp, tactile, and grounded. Emit compact tags only when state shifts: <trace=+15>, <integrity=-10>, <credits=+250>, <program=+GhostKey>, or <alert=Subnet Sweep>. For risky bypasses or intrusions, emit <check skill="Hack" dc="15" label="Crack relay ICE"> and pause.',
      defaultVars: {
        trace: '10',
        integrity: '100',
        credits: '800',
        sec_level: 'Medium',
        stealth: 'true',
        overclock: 'false',
        contracts: '[ ] Spoof badge at service lift\n[ ] Pull archive shard from Sub-2',
        programs: 'GhostKey, SpoofPing, ColdRead',
      },
      themeTokens: {
        light: {
          '--accent': '#0f766e',
          '--accent-hover': '#115e59',
          '--tr-card-bg': 'rgba(15, 118, 110, 0.06)',
          '--tr-card-border': 'rgba(15, 118, 110, 0.28)',
        },
        dark: {
          '--bg-app': '#0d1417',
          '--bg-surface': '#131d21',
          '--bg-surface-2': '#19262b',
          '--accent': '#2dd4bf',
          '--accent-hover': '#5eead4',
          '--tr-card-bg': 'rgba(45, 212, 191, 0.08)',
          '--tr-card-border': 'rgba(45, 212, 191, 0.26)',
        },
      },
      tagRules: [
        { id: 'gd-trace', tag: 'trace', mode: 'delta_var', varKey: 'trace', op: 'delta', min: 0, max: 100, label: 'Trace', cardTone: 'danger', enabled: true },
        { id: 'gd-int', tag: 'integrity', mode: 'delta_var', varKey: 'integrity', op: 'delta', min: 0, max: 100, label: 'Integrity', cardTone: 'emerald', enabled: true },
        { id: 'gd-cr', tag: 'credits', mode: 'delta_var', varKey: 'credits', op: 'delta', min: 0, max: 9999999, label: 'Credits', cardTone: 'amber', enabled: true },
        { id: 'gd-prog', tag: 'program', mode: 'list_diff', varKey: 'programs', op: 'list_diff', enabled: true },
        { id: 'gd-alert', tag: 'alert', mode: 'card', label: 'Grid Alert', cardTone: 'danger', enabled: true },
        { id: 'gd-check', tag: 'check', mode: 'skill_check', cardTone: 'emerald', enabled: true },
      ],
      promptRules: [
        {
          id: 'gd-state',
          label: 'Deck Telemetry',
          position: 'after_char',
          content:
            '[Ghostdeck: Trace {{var:trace|10}}% · Integrity {{var:integrity|100}}% · Credits {{var:credits|800}}¢ · Sec: {{var:sec_level|Medium}}{{if var:stealth}} · Stealth active{{/if}}{{if var:overclock}} · Overclock engaged{{/if}}.]',
          enabled: true,
        },
      ],
      hudWidgets: [
        { id: 'gd-hud-trace', label: 'Trace', slot: 'top-meter', format: 'bar', varKey: 'trace', max: 100, tone: 'danger', defaultValue: '10' },
        { id: 'gd-hud-int', label: 'Integrity', slot: 'top-meter', format: 'bar', varKey: 'integrity', max: 100, tone: 'emerald', defaultValue: '100' },
        { id: 'gd-hud-cr', label: 'Credits', slot: 'top-meter', format: 'counter', varKey: 'credits', unit: '¢', tone: 'amber', defaultValue: '800' },
        { id: 'gd-tab-ops', label: 'Contracts', slot: 'side-drawer', tab: 'Ops', format: 'checklist', varKey: 'contracts', defaultValue: '[ ] Spoof badge at service lift\n[ ] Pull archive shard from Sub-2' },
        { id: 'gd-tab-stealth', label: 'Stealth', slot: 'side-drawer', tab: 'Ops', format: 'toggle', varKey: 'stealth', defaultValue: 'true' },
        { id: 'gd-tab-oc', label: 'Overclock', slot: 'side-drawer', tab: 'Ops', format: 'toggle', varKey: 'overclock', defaultValue: 'false' },
        { id: 'gd-btn-purge', label: 'Purge Trace (-20)', slot: 'side-drawer', tab: 'Ops', format: 'button', varKey: 'trace', action: 'inc_var', actionValue: '-20', tone: 'emerald' },
        { id: 'gd-tab-sec', label: 'Sec Level', slot: 'side-drawer', tab: 'Rig', format: 'select', varKey: 'sec_level', options: ['Low', 'Medium', 'High', 'Black Ice'], defaultValue: 'Medium' },
        { id: 'gd-tab-prog', label: 'Programs', slot: 'side-drawer', tab: 'Rig', format: 'list', varKey: 'programs', defaultValue: 'GhostKey, SpoofPing, ColdRead' },
      ],
      commands: [
        { trigger: '*\\purge', description: 'Scrub 20% trace heat', action: 'inc_var', varKey: 'trace', value: '-20' },
      ],
      headerActions: [
        { id: 'gd-act-ops', label: 'Deck', icon: 'bolt', action: 'toggle_hud' },
      ],
      script: `var trace = parseInt(context.vars.trace || "10", 10);
if (isNaN(trace)) trace = 10;
if (trace >= 75) {
  context.character.scenario += "\\n[Countermeasure: Trace is critical. Automated security sweeps are closing fast.]";
} else if (trace >= 45) {
  context.character.scenario += "\\n[Countermeasure: Active monitoring is narrowing exit windows.]";
}
if (context.vars.overclock === "true") {
  context.character.scenario += "\\n[Deck: Overclock boosts speed at the cost of louder signal bleed.]";
}`,
      hooks: {
        onTurnEnd: `var tr = parseInt(context.vars.trace || "0", 10);
if (tr >= 75 && context.audio) {
  context.audio.cue("alert");
  if (context.ui) context.ui.toast("Trace critical (" + tr + "%)", "danger");
}`,
      },
    },
  },
  {
    id: 'prose-studio',
    name: 'Prose Studio',
    version: '1.0.0',
    description:
      'Anti-slop & craft toolkit with safe regex polishers, POV/Tense selectors, a Tension meter, repetition scanning in LoreScript, and quick beat controls.',
    author: 'Stable',
    source: 'stable',
    kind: 'declarative',
    engine: {
      category: 'craft',
      tagline: 'Anti-slop cleaners · POV/tense · pacing detector',
      showcase: true,
      promptHint:
        'Write concrete, observant prose anchored in voice and specific sensory detail. Avoid stock AI filler phrases, summarizing the theme at the end, or speaking for the user character. Emit <beat=Shift label> only on clear scene turns.',
      defaultVars: {
        tension: '30',
        beat_count: '1',
        pov: 'Third Limited',
        tense: 'Past',
        strict_antislop: 'true',
        craft_goals: '[ ] Ground every reply in one physical detail\n[ ] Keep dialogue subtext sharp\n[ ] Never control the user character',
      },
      tagRules: [
        { id: 'ps-beat', tag: 'beat', mode: 'card', alsoVarKey: 'beat_note', alsoOp: 'set', label: 'Scene Beat', cardTone: 'accent', enabled: true },
        { id: 'ps-ten', tag: 'tension', mode: 'delta_var', varKey: 'tension', op: 'delta', min: 0, max: 100, label: 'Tension', cardTone: 'amber', enabled: true },
      ],
      promptRules: [
        {
          id: 'ps-style',
          label: 'Prose Direction',
          position: 'after_char',
          content:
            '[Craft: {{var:pov|Third Limited}} · {{var:tense|Past}} tense · Tension {{var:tension|30}}/100.{{if var:strict_antislop}} Cut cliché transitions, "couldn\'t help but", and summary endings.{{/if}}]',
          enabled: true,
        },
      ],
      regexRules: [
        {
          id: 'ps-emdash',
          label: 'Triple hyphen to em-dash',
          pattern: '---',
          flags: 'g',
          replacement: '—',
          placements: ['display'],
          enabled: true,
        },
        {
          id: 'ps-exclaim',
          label: 'Trim stacked exclamation marks',
          pattern: '!{3,}',
          flags: 'g',
          replacement: '!',
          placements: ['display', 'ai_output'],
          enabled: true,
        },
        {
          id: 'ps-space-punct',
          label: 'Tighten stray spaces before punctuation',
          pattern: ' +([,.;:!?])',
          flags: 'g',
          replacement: '$1',
          placements: ['display'],
          enabled: true,
        },
      ],
      hudWidgets: [
        { id: 'ps-hud-ten', label: 'Tension', slot: 'top-meter', format: 'bar', varKey: 'tension', max: 100, tone: 'amber', defaultValue: '30' },
        { id: 'ps-hud-beat', label: 'Beat', slot: 'top-meter', format: 'counter', varKey: 'beat_count', tone: 'accent', defaultValue: '1' },
        { id: 'ps-hud-pov', label: 'POV', slot: 'top-meter', format: 'text', varKey: 'pov', tone: 'accent', defaultValue: 'Third Limited' },
        { id: 'ps-tab-pov', label: 'POV', slot: 'side-drawer', tab: 'Craft', format: 'select', varKey: 'pov', options: ['Third Limited', 'First Person', 'Second Person', 'Omniscient'], defaultValue: 'Third Limited' },
        { id: 'ps-tab-tense', label: 'Tense', slot: 'side-drawer', tab: 'Craft', format: 'select', varKey: 'tense', options: ['Past', 'Present'], defaultValue: 'Past' },
        { id: 'ps-tab-slop', label: 'Strict Anti-Slop', slot: 'side-drawer', tab: 'Craft', format: 'toggle', varKey: 'strict_antislop', defaultValue: 'true' },
        { id: 'ps-tab-goals', label: 'Style Goals', slot: 'side-drawer', tab: 'Craft', format: 'checklist', varKey: 'craft_goals', defaultValue: '[ ] Ground every reply in one physical detail\n[ ] Keep dialogue subtext sharp\n[ ] Never control the user character' },
        { id: 'ps-btn-esc', label: 'Escalate Tension (+15)', slot: 'side-drawer', tab: 'Beats', format: 'button', varKey: 'tension', action: 'inc_var', actionValue: '15', tone: 'amber' },
        { id: 'ps-btn-slow', label: 'Quiet Beat (-15)', slot: 'side-drawer', tab: 'Beats', format: 'button', varKey: 'tension', action: 'inc_var', actionValue: '-15', tone: 'emerald' },
      ],
      commands: [
        { trigger: '*\\focus', description: 'Insert a sensory & subtext grounding cue', action: 'insert', template: '(Tighten focus onto physical detail and unspoken subtext for this beat.)' },
        { trigger: '*\\escalate', description: 'Raise tension by 15 points', action: 'inc_var', varKey: 'tension', value: '15' },
      ],
      headerActions: [
        { id: 'ps-act-craft', label: 'Craft', icon: 'wand', action: 'toggle_hud' },
      ],
      script: `var recent = context.chat.last_messages || [];
var joined = recent.slice(-4).map(function (m) { return m.content || ""; }).join(" ").toLowerCase();
var cliches = ["shivers down", "couldn't help but", "testament to", "a mix of", "unspoken understanding", "barely a whisper"];
var hits = 0;
for (var i = 0; i < cliches.length; i++) {
  if (joined.indexOf(cliches[i]) !== -1) hits++;
}
if (hits > 0 && context.vars.strict_antislop !== "false") {
  context.character.scenario += "\\n[Style Guard: Avoid repeating phrasing from recent turns. Choose fresher verbs and concrete action.]";
}
context.vars.beat_count = String(Math.max(1, Math.floor((context.chat.message_count || 1) / 2)));`,
    },
  },
];
