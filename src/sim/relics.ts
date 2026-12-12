export type RelicId =
  | 'ricochet_chalk'
  | 'split_mercury'
  | 'lodestone_core'
  | 'crystal_rack'
  | 'cast_iron_break'
  | 'gilded_jaws'
  | 'vampiric_combo'
  | 'velvet_draw'
  | 'brass_bumper'
  | 'parlor_insurance';

export interface RelicDef {
  readonly id: RelicId;
  readonly name: string;
  readonly glyph: string;
  readonly tag: string;
  readonly accent: string;
  readonly description: string;
  readonly shortRule: string;
  readonly shape: 'chalk' | 'orb' | 'ring' | 'prism' | 'weight' | 'jaw' | 'chalice' | 'ribbon' | 'pin' | 'token';
}

export const RELICS: readonly RelicDef[] = [
  {
    id: 'ricochet_chalk',
    name: 'Ricochet Chalk',
    glyph: '◆',
    tag: 'BANK MULT',
    accent: '#48b8d0',
    description: 'Every rail bounce before potting adds +2.0× mult to that ball and extends aim preview.',
    shortRule: '+2× per rail bank',
    shape: 'chalk',
  },
  {
    id: 'split_mercury',
    name: 'Split-Shot Mercury',
    glyph: '◎',
    tag: 'PHANTOM',
    accent: '#d6e4f0',
    description: 'Once per rack, first cue-ball contact spawns a glowing mercury twin ball at a split angle.',
    shortRule: 'Spawns phantom twin 1×/rack',
    shape: 'orb',
  },
  {
    id: 'lodestone_core',
    name: 'Lodestone Core',
    glyph: '⊕',
    tag: 'MAGNETIC',
    accent: '#5c8ef2',
    description: 'Converts 2 balls each rack into Magnet Balls that pull nearby rolling balls within 34 cm.',
    shortRule: '+2 Magnet Balls each rack',
    shape: 'ring',
  },
  {
    id: 'crystal_rack',
    name: 'Crystal Rack',
    glyph: '❖',
    tag: 'SHATTER',
    accent: '#7ce8ff',
    description: 'Converts 2 balls into 3× Glass Balls; fast impact shatters them into 3 scoring crystal shards.',
    shortRule: '+2 Glass Balls (3× + shards)',
    shape: 'prism',
  },
  {
    id: 'cast_iron_break',
    name: 'Cast-Iron Break',
    glyph: '⬢',
    tag: 'HEAVY',
    accent: '#c28b52',
    description: 'First shot each rack has 2.2× cue-ball mass and unleashes a radial brass shockwave on impact.',
    shortRule: '2.2× break mass + shockwave',
    shape: 'weight',
  },
  {
    id: 'gilded_jaws',
    name: 'Gilded Corner Jaws',
    glyph: '✦',
    tag: 'POCKETS',
    accent: '#f0c453',
    description: 'Widens every pocket by 16% and corner bank shots pay an extra 2.5× multiplier.',
    shortRule: '+16% pockets · 2.5× corner banks',
    shape: 'jaw',
  },
  {
    id: 'vampiric_combo',
    name: 'Vampiric Combo',
    glyph: '◈',
    tag: 'SUSTAIN',
    accent: '#d9535e',
    description: 'Potting 2 or more balls in a single shot refunds +1 shot to your current rack budget.',
    shortRule: '2+ pots/shot -> +1 shot',
    shape: 'chalice',
  },
  {
    id: 'velvet_draw',
    name: 'Velvet Draw Trail',
    glyph: '≈',
    tag: 'SPIN',
    accent: '#39d18b',
    description: 'Backspin shots paint an emerald chalk ribbon; any ball crossing it earns +80 chips & +0.5×.',
    shortRule: 'Backspin ribbon +80 chips',
    shape: 'ribbon',
  },
  {
    id: 'brass_bumper',
    name: 'Brass Bumper Pin',
    glyph: '❂',
    tag: 'PINBALL',
    accent: '#e8b44c',
    description: 'Mounts a resonant brass bumper pin on the felt: every bounce pays +120 chips & +1.0× mult.',
    shortRule: 'Center bumper +120 & +1×',
    shape: 'pin',
  },
  {
    id: 'parlor_insurance',
    name: 'Parlor Insurance',
    glyph: '❖',
    tag: 'SAFETY',
    accent: '#e0c686',
    description: 'First scratch each rack re-spots free with +100 composure chips instead of costing a shot.',
    shortRule: '1st scratch free +100 chips',
    shape: 'token',
  },
];

export const RELIC_BY_ID: Readonly<Record<RelicId, RelicDef>> = Object.fromEntries(
  RELICS.map((r) => [r.id, r]),
) as Record<RelicId, RelicDef>;

export type RackFormation =
  | 'diamond'
  | 'triangle'
  | 'corridor'
  | 'bumper_diamond'
  | 'crown'
  | 'lodestone_wings'
  | 'fortress'
  | 'grand_parlor';

export interface AnteSpec {
  readonly ante: number;
  readonly roman: string;
  readonly title: string;
  readonly formation: RackFormation;
  readonly targetScore: number;
  readonly shots: number;
  readonly goldenPocket: boolean;
  readonly hasNativeBumper: boolean;
  readonly goldCount: number;
  readonly glassCount: number;
  readonly magnetCount: number;
  readonly obsidianCount: number;
  readonly heavyEight: boolean;
  readonly isEndless: boolean;
}

const ROMANS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

export function toRoman(n: number): string {
  return ROMANS[n - 1] ?? `${n}`;
}

const CORE_ANTES: readonly Omit<AnteSpec, 'roman' | 'isEndless'>[] = [
  {
    ante: 1,
    title: 'CLASSIC DIAMOND',
    formation: 'diamond',
    targetScore: 420,
    shots: 5,
    goldenPocket: false,
    hasNativeBumper: false,
    goldCount: 1,
    glassCount: 0,
    magnetCount: 0,
    obsidianCount: 0,
    heavyEight: true,
  },
  {
    ante: 2,
    title: 'VELVET TRIANGLE',
    formation: 'triangle',
    targetScore: 760,
    shots: 5,
    goldenPocket: false,
    hasNativeBumper: false,
    goldCount: 1,
    glassCount: 1,
    magnetCount: 0,
    obsidianCount: 0,
    heavyEight: true,
  },
  {
    ante: 3,
    title: 'GILDED CORRIDOR',
    formation: 'corridor',
    targetScore: 1200,
    shots: 6,
    goldenPocket: true,
    hasNativeBumper: false,
    goldCount: 1,
    glassCount: 1,
    magnetCount: 1,
    obsidianCount: 0,
    heavyEight: true,
  },
  {
    ante: 4,
    title: 'BRASS BUMPER ARENA',
    formation: 'bumper_diamond',
    targetScore: 1850,
    shots: 6,
    goldenPocket: true,
    hasNativeBumper: true,
    goldCount: 1,
    glassCount: 1,
    magnetCount: 1,
    obsidianCount: 1,
    heavyEight: true,
  },
  {
    ante: 5,
    title: 'CRYSTAL SALON',
    formation: 'crown',
    targetScore: 2700,
    shots: 6,
    goldenPocket: true,
    hasNativeBumper: false,
    goldCount: 2,
    glassCount: 2,
    magnetCount: 1,
    obsidianCount: 1,
    heavyEight: true,
  },
  {
    ante: 6,
    title: 'LODESTONE GALLERY',
    formation: 'lodestone_wings',
    targetScore: 3800,
    shots: 6,
    goldenPocket: true,
    hasNativeBumper: true,
    goldCount: 2,
    glassCount: 1,
    magnetCount: 2,
    obsidianCount: 1,
    heavyEight: true,
  },
  {
    ante: 7,
    title: 'OBSIDIAN GAUNTLET',
    formation: 'fortress',
    targetScore: 5200,
    shots: 7,
    goldenPocket: true,
    hasNativeBumper: true,
    goldCount: 2,
    glassCount: 2,
    magnetCount: 2,
    obsidianCount: 2,
    heavyEight: true,
  },
  {
    ante: 8,
    title: 'GRAND PARLOR FINALE',
    formation: 'grand_parlor',
    targetScore: 7200,
    shots: 7,
    goldenPocket: true,
    hasNativeBumper: true,
    goldCount: 2,
    glassCount: 2,
    magnetCount: 2,
    obsidianCount: 2,
    heavyEight: true,
  },
];

export function getAnteSpec(ante: number): AnteSpec {
  if (ante <= CORE_ANTES.length) {
    const base = CORE_ANTES[Math.max(0, ante - 1)];
    return { ...base, roman: toRoman(ante), isEndless: false };
  }
  const extra = ante - CORE_ANTES.length;
  const formations: RackFormation[] = [
    'grand_parlor',
    'bumper_diamond',
    'crown',
    'fortress',
    'lodestone_wings',
  ];
  return {
    ante,
    roman: toRoman(ante),
    title: `ENDLESS PARLOR ${extra}`,
    formation: formations[(extra - 1) % formations.length],
    targetScore: Math.round(7200 * Math.pow(1.42, extra)),
    shots: 7,
    goldenPocket: true,
    hasNativeBumper: true,
    goldCount: 2,
    glassCount: 2,
    magnetCount: 2,
    obsidianCount: 2,
    heavyEight: true,
    isEndless: true,
  };
}
