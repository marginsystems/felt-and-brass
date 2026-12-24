import { REMIX } from '../remix.config.ts';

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

/** The words and colors of each relic are in remix.config.ts. */
export const RELICS: readonly RelicDef[] = [
  { id: 'ricochet_chalk', ...REMIX.relics.ricochet_chalk, shape: 'chalk' },
  { id: 'split_mercury', ...REMIX.relics.split_mercury, shape: 'orb' },
  { id: 'lodestone_core', ...REMIX.relics.lodestone_core, shape: 'ring' },
  { id: 'crystal_rack', ...REMIX.relics.crystal_rack, shape: 'prism' },
  { id: 'cast_iron_break', ...REMIX.relics.cast_iron_break, shape: 'weight' },
  { id: 'gilded_jaws', ...REMIX.relics.gilded_jaws, shape: 'jaw' },
  { id: 'vampiric_combo', ...REMIX.relics.vampiric_combo, shape: 'chalice' },
  { id: 'velvet_draw', ...REMIX.relics.velvet_draw, shape: 'ribbon' },
  { id: 'brass_bumper', ...REMIX.relics.brass_bumper, shape: 'pin' },
  { id: 'parlor_insurance', ...REMIX.relics.parlor_insurance, shape: 'token' },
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

const CORE_ANTES: readonly Omit<AnteSpec, 'roman' | 'isEndless'>[] = REMIX.levels.map((level, i) => ({ ante: i + 1, ...level }));

/** The rack that ends a run. After it comes the endless mode. */
export const LAST_ANTE = CORE_ANTES.length;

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
    title: `${REMIX.words.endlessTitle} ${extra}`,
    formation: formations[(extra - 1) % formations.length],
    targetScore: Math.round(CORE_ANTES[LAST_ANTE - 1].targetScore * Math.pow(REMIX.endlessGrowth, extra)),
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
