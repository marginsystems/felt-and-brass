/**
 * The fun values of Felt & Brass in one place. Change a value and the game follows.
 * Change values, never delete keys. REMIX.md explains how to change what things are.
 * Lengths are metres, speeds are metres a second, colors are '#rrggbb'.
 */
import type { RackFormation, RelicId } from './sim/relics.ts';

/** One rack of the run. */
export interface RemixLevel {
  title: string;
  formation: RackFormation; // the shape of the rack, built in generateFormationSpots
  targetScore: number;
  shots: number;
  goldenPocket: boolean; // one pocket pays double, and moves after every shot
  hasNativeBumper: boolean; // the brass pin stands on the table
  goldCount: number; // how many balls of the rack become this kind
  glassCount: number;
  magnetCount: number;
  obsidianCount: number;
  heavyEight: boolean; // the heavy iron ball sits in the middle
}

/** The words, sign and color of one relic. */
export interface RemixRelicText {
  name: string;
  glyph: string; // one character
  tag: string;
  accent: string; // color of the sign and of the piece on the rail
  description: string; // the numbers in it are plain words: change them together with relicPower
  shortRule: string;
}

const levels: RemixLevel[] = [
  // One entry for each rack, in order. Add or remove entries, but keep at least one: the last is the finale. 1 to 12.
  // targetScore 200 to 20000, shots 3 to 12, each count 0 to 4.
  { title: 'CLASSIC DIAMOND', formation: 'diamond', targetScore: 420, shots: 5, goldenPocket: false, hasNativeBumper: false, goldCount: 1, glassCount: 0, magnetCount: 0, obsidianCount: 0, heavyEight: true },
  { title: 'VELVET TRIANGLE', formation: 'triangle', targetScore: 760, shots: 5, goldenPocket: false, hasNativeBumper: false, goldCount: 1, glassCount: 1, magnetCount: 0, obsidianCount: 0, heavyEight: true },
  { title: 'GILDED CORRIDOR', formation: 'corridor', targetScore: 1200, shots: 6, goldenPocket: true, hasNativeBumper: false, goldCount: 1, glassCount: 1, magnetCount: 1, obsidianCount: 0, heavyEight: true },
  { title: 'BRASS BUMPER ARENA', formation: 'bumper_diamond', targetScore: 1850, shots: 6, goldenPocket: true, hasNativeBumper: true, goldCount: 1, glassCount: 1, magnetCount: 1, obsidianCount: 1, heavyEight: true },
  { title: 'CRYSTAL SALON', formation: 'crown', targetScore: 2700, shots: 6, goldenPocket: true, hasNativeBumper: false, goldCount: 2, glassCount: 2, magnetCount: 1, obsidianCount: 1, heavyEight: true },
  { title: 'LODESTONE GALLERY', formation: 'lodestone_wings', targetScore: 3800, shots: 6, goldenPocket: true, hasNativeBumper: true, goldCount: 2, glassCount: 1, magnetCount: 2, obsidianCount: 1, heavyEight: true },
  { title: 'OBSIDIAN GAUNTLET', formation: 'fortress', targetScore: 5200, shots: 7, goldenPocket: true, hasNativeBumper: true, goldCount: 2, glassCount: 2, magnetCount: 2, obsidianCount: 2, heavyEight: true },
  { title: 'GRAND PARLOR FINALE', formation: 'grand_parlor', targetScore: 7200, shots: 7, goldenPocket: true, hasNativeBumper: true, goldCount: 2, glassCount: 2, magnetCount: 2, obsidianCount: 2, heavyEight: true },
];

const relics: Record<RelicId, RemixRelicText> = {
  ricochet_chalk: {
    name: 'Ricochet Chalk', glyph: '◆', tag: 'BANK MULT', accent: '#48b8d0',
    description: 'Every rail bounce before potting adds +2.0× mult to that ball and extends aim preview.',
    shortRule: '+2× per rail bank',
  },
  split_mercury: {
    name: 'Split-Shot Mercury', glyph: '◎', tag: 'PHANTOM', accent: '#d6e4f0',
    description: 'Once per rack, first cue-ball contact spawns a glowing mercury twin ball at a split angle.',
    shortRule: 'Spawns phantom twin 1×/rack',
  },
  lodestone_core: {
    name: 'Lodestone Core', glyph: '⊕', tag: 'MAGNETIC', accent: '#5c8ef2',
    description: 'Converts 2 balls each rack into Magnet Balls that pull nearby rolling balls within 34 cm.',
    shortRule: '+2 Magnet Balls each rack',
  },
  crystal_rack: {
    name: 'Crystal Rack', glyph: '❖', tag: 'SHATTER', accent: '#7ce8ff',
    description: 'Converts 2 balls into 3× Glass Balls; fast impact shatters them into 3 scoring crystal shards.',
    shortRule: '+2 Glass Balls (3× + shards)',
  },
  cast_iron_break: {
    name: 'Cast-Iron Break', glyph: '⬢', tag: 'HEAVY', accent: '#c28b52',
    description: 'First shot each rack has 2.2× cue-ball mass and unleashes a radial brass shockwave on impact.',
    shortRule: '2.2× break mass + shockwave',
  },
  gilded_jaws: {
    name: 'Gilded Corner Jaws', glyph: '✦', tag: 'POCKETS', accent: '#f0c453',
    description: 'Widens every pocket by 16% and corner bank shots pay an extra 2.5× multiplier.',
    shortRule: '+16% pockets · 2.5× corner banks',
  },
  vampiric_combo: {
    name: 'Vampiric Combo', glyph: '◈', tag: 'SUSTAIN', accent: '#d9535e',
    description: 'Potting 2 or more balls in a single shot refunds +1 shot to your current rack budget.',
    shortRule: '2+ pots/shot -> +1 shot',
  },
  velvet_draw: {
    name: 'Velvet Draw Trail', glyph: '≈', tag: 'SPIN', accent: '#39d18b',
    description: 'Backspin shots paint an emerald chalk ribbon; any ball crossing it earns +80 chips & +0.5×.',
    shortRule: 'Backspin ribbon +80 chips',
  },
  brass_bumper: {
    name: 'Brass Bumper Pin', glyph: '❂', tag: 'PINBALL', accent: '#e8b44c',
    description: 'Mounts a resonant brass bumper pin on the felt: every bounce pays +120 chips & +1.0× mult.',
    shortRule: 'Center bumper +120 & +1×',
  },
  parlor_insurance: {
    name: 'Parlor Insurance', glyph: '❖', tag: 'SAFETY', accent: '#e0c686',
    description: 'First scratch each rack re-spots free with +100 composure chips instead of costing a shot.',
    shortRule: '1st scratch free +100 chips',
  },
};

export const REMIX = {
  shot: {
    maxSpeed: 6.35, // m/s of a full stroke. 3 to 9
    minSpeed: 0.45, // m/s of the softest touch. 0.2 to 1.5, below maxSpeed
    topSpin: 2.35, // spin leverage per radius of vertical tip offset. 0 to 4
    pivotLength: 0.48, // metres. A longer shaft pivot gives less cue-ball deflection.
    sideSpin: 180, // side English in radians a second at full power. 0 to 230
  },

  table: {
    rollFriction: 0.0155, // how soon rolling balls stop: small is ice, big is grass. 0.004 to 0.05
    slideFriction: 0.21, // how fast spin grips the cloth. 0.05 to 0.5
    ballBounce: 0.94, // speed kept when balls hit each other. 0.5 to 1
    railBounce: 0.81, // speed kept at a cushion. 0.4 to 1
  },

  balls: {
    // Colors of balls 1 to 8. Balls 9 to 15 use the first seven again, as stripes. Keep eight entries.
    colors: ['#e0a51d', '#1b4796', '#b82528', '#5c2473', '#d45a1a', '#14663c', '#7a1f24', '#1b1d22'],
    ivory: '#f5edd6', // the white of the stripes and of the number badges
    cueDots: '#c4242b', // the dots on the cue ball
    chips: 100, // points of a plain ball. 10 to 500
    // The special balls. mass: a plain ball weighs 1; heavy ones plough on, light ones fly. 0.3 to 4
    // chips: points when potted. 0 to 1000. label: the words over the pocket, short.
    iron: { mass: 2.8, chips: 180, label: 'IRON 8-BALL' },
    gold: { mass: 1.18, chips: 250, label: 'GOLD BULLION' },
    glass: { mass: 0.85, chips: 300, label: 'CRYSTAL POT' },
    magnet: { mass: 1.15, chips: 150 },
    obsidian: { mass: 1.35, bankedChips: 320, bankedMult: 1.5, curseChips: 150, label: 'PURIFIED OBSIDIAN!', curseLabel: 'CURSED OBSIDIAN' }, // curseChips are taken away: 0 to 500
    magnetRange: 0.34, // metres a magnet ball reaches; its drawn ring follows. 0.1 to 0.8
    magnetPull: 1.55, // m/s² right next to it; below 0 it pushes away. -6 to 6
    glassBreakSpeed: 1.90, // m/s of a hit that breaks glass. 0.3 to 6
    glassBreakChips: 280, // points for breaking one. 0 to 1000
    glassBreakMult: 0.5, // added to the multiplier. 0 to 3
    shardChips: 90, // points for each shard that falls into a pocket. 0 to 500
    shardSeconds: 2.4, // how long shards roll before they are gone. 0.5 to 6
  },

  bumper: {
    x: -0.05, // place on the table: -1.2 (cue side) to 1.2. Keep clear of the balls
    z: 0.0, // -0.5 to 0.5
    bounce: 1.18, // speed after a hit, compared with before. 0.8 to 2
    chips: 120, // points for each hit. 0 to 500
    mult: 1.0, // added to the multiplier for each hit. 0 to 3
  },

  scoring: {
    bankMult: 0.75, // added for each cushion a potted ball touched first. 0 to 4
    chainMult: 0.5, // added for the second ball in one shot, twice that for the third. 0 to 3
    goldenPocketFactor: 2.0, // multiplies the multiplier. 1 to 5
    caromChips: 45, // points when the cue ball touches two balls. 0 to 300
    scratchPenalty: 80, // points lost when the cue ball falls. 0 to 300
    unusedShotBonus: 150, // points for each shot left over. 0 to 1000
    clearTableBonus: 200, // points for an empty table. 0 to 2000
    clearTableShare: 0.75, // an empty table wins with this share of the target. 0 to 1
    declineRelicBonus: 180, // points for taking no relic. 0 to 1000
  },

  relicPower: {
    ricochetBankMult: 2.0, // replaces scoring.bankMult. 0 to 6
    extraMagnets: 2, // balls that become magnets. 0 to 5
    extraGlass: 2, // balls that become glass. 0 to 5
    breakMass: 2.2, // weight of the cue ball on the first shot. 1 to 5
    shockwaveSpeed: 0.95, // m/s it gives to balls close by. 0 to 4
    shockwaveChips: 75, // 0 to 500
    pocketScale: 1.16, // pockets catch balls this much wider; the drawn table keeps its look. 1 to 1.3
    cornerBankMult: 1.5, // added for a bank shot into a corner. 0 to 5
    refundShots: 1, // shots back for two balls in one shot. 1 to 3
    drawTrailChips: 80, // 0 to 500
    drawTrailMult: 0.5, // 0 to 3
    insuranceChips: 100, // 0 to 500
  },

  relics, // the words of the ten relics, above
  levels, // the racks of a run, above
  endlessGrowth: 1.42, // each endless rack asks this many times the points of the one before. 1.1 to 2

  look: {
    cueShaft: '#d9b382', // the long wooden part of the cue
    cueHandle: '#1b1411',
    cueTip: '#2a699c',
    aimLine: '#f7efd8', // the dashed line of the cue ball
    targetLine: '#f2c95d', // where the ball you hit will go
    clothTint: [0.15, 0.56, 0.28] as [number, number, number], // red, green, blue over the green cloth picture. 0 to 1 each
    woodTint: [0.48, 0.20, 0.11] as [number, number, number], // the same for the wood of the table and the walls. 0 to 1 each
    lampGlass: '#0c5e30', // the three shades over the table
    lampGlassGlow: '#147a3c',
    tableLight: '#ffe0b2', // the light on the table: the easiest way to a new mood
    tableLightPower: 0.84, // 0 to 2.5
    slowMotion: 0.35, // speed of time in big moments; 1 turns slow motion off. 0.1 to 1
  },

  sound: {
    volume: 0.78, // everything. 0 to 1
    roomTone: 0.022, // the quiet hum of the room. 0 to 0.1
    // Notes of the chime for a potted ball, low to high, in hertz. Longer chains start higher. Keep at least four.
    chime: [261.63, 329.63, 392.0, 493.88, 587.33, 659.25, 783.99, 987.77],
  },

  words: {
    winEyebrow: 'ALL EIGHT PARLORS CONQUERED',
    winTitle: 'MASTER OF THE BAIZE',
    winText: 'You cleared the Grand Parlor Finale! Continue into Endless Parlor for higher high-scores or begin anew.',
    loseTitle: 'HOUSE COLLECTS',
    endlessTitle: 'ENDLESS PARLOR', // a number follows
    bumperName: 'BRASS BUMPER',
  },
};
