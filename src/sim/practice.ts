import { BilliardsSim, type ShotInput, type Vec2 } from './billiards-sim.ts';
import { BALL_RADIUS, POCKETS, TABLE_HALF_D } from './constants.ts';

export interface Drill {
  name: string;
  goal: string;
  tip: string;
  cue: Vec2;
  object: Vec2;
  pocket: string;
  bank?: Vec2;
  zone?: Vec2 & { radius: number };
  // A worked example, never applied to the player's stroke.
  power: number;
  topSpin: number;
  sideSpin?: number;
  correction?: number;
}

export const pocketAt = (id: string) => POCKETS.find(p => p.id === id)!;
const line = (x: number): Vec2 => ({ x, z: -x * 0.5 + 0.004 });
const straight = { cue: line(-0.03), object: line(0.43), pocket: 'corner_tr' };
export const DRILLS: readonly Drill[] = [
  {
    ...straight, name: 'Straight in', cue: line(-0.5),
    goal: 'Pot the yellow 1 in the lit corner.',
    tip: 'You’re lined up. Pull down to 28% and release. Slide back up to cancel.',
    power: 0.28, topSpin: 0,
  },
  {
    name: 'Cut shot', cue: { x: -0.4, z: 0.325 }, object: { x: 0, z: -0.11 }, pocket: 'side_t',
    goal: 'Cut the blue 2 into the lit side pocket.',
    tip: 'Aim at the edge of the blue ball. Nudge until the gold line points into the pocket.',
    power: 0.34, topSpin: 0, correction: 0.002,
  },
  {
    ...straight, name: 'Stop shot', zone: { ...line(0.38), radius: 0.088 },
    goal: 'Pot the 3. Stop the white inside the ring.',
    tip: 'Strike a little below center. Backspin wears off on the way to the 3.',
    power: 0.47, topSpin: -0.39,
  },
  {
    ...straight, name: 'Follow', zone: { ...line(0.80), radius: 0.155 },
    goal: 'Pot the 4. Roll the white into the far ring.',
    tip: 'Hit above center for forward roll. Too much speed can send both balls in.',
    power: 0.26, topSpin: 0.54,
  },
  {
    ...straight, name: 'Draw', zone: { ...line(-0.11), radius: 0.175 },
    goal: 'Pot the 5. Bring the white back into the ring.',
    tip: 'Strike low and firm. The ball needs backspin left when it hits the 5.',
    power: 0.51, topSpin: -0.84,
  },
  {
    name: 'One-rail bank', cue: { x: -0.57, z: -0.47 }, object: { x: -0.20, z: -0.04 },
    bank: { x: 0.134, z: TABLE_HALF_D - BALL_RADIUS }, pocket: 'corner_tr',
    goal: 'Bank the 6 off the marked rail into the lit corner.',
    tip: 'Send the 6 to the brass mark. A firm bank tends to come off the cushion short.',
    power: 0.47, topSpin: 0, correction: -0.00333,
  },
  {
    name: 'Right English', cue: { x: -0.4, z: 0.325 }, object: { x: 0, z: -0.11 }, pocket: 'side_t',
    goal: 'Cut the 7 to the side. Use right spin to land in the ring.',
    tip: 'Move the tip right, then aim. The white starts left of the cue and turns off the short rail.',
    zone: { x: 0.948, z: -0.426, radius: 0.145 },
    power: 0.28, topSpin: 0, sideSpin: 0.72, correction: 0.01886,
  },
];

export function practiceRack(index: number): BilliardsSim {
  const d = DRILLS[index];
  const sim = new BilliardsSim(0xf317 + index);
  sim.bumper = null;
  sim.goldenPocketId = null;
  const cue = Object.assign(sim.getCueBall(), d.cue);
  // Use a plain one-mass object ball even when the remix has special opening balls.
  const object = { ...cue, ...d.object, id: 1, number: index + 1, kind: 'solid' as const, baseChips: 0 };
  sim.balls = [cue, object];
  return sim;
}

export function sightPoint(object: Vec2, destination: Vec2, radius = BALL_RADIUS): Vec2 {
  const dx = destination.x - object.x;
  const dz = destination.z - object.z;
  const scale = (radius + BALL_RADIUS) / Math.max(1e-6, Math.hypot(dx, dz));
  return { x: object.x - dx * scale, z: object.z - dz * scale };
}

export function exampleStroke(d: Drill): ShotInput {
  const ghost = sightPoint(d.object, d.bank ?? pocketAt(d.pocket));
  return {
    angle: Math.atan2(ghost.z - d.cue.z, ghost.x - d.cue.x) + (d.correction ?? 0),
    power: d.power, topSpin: d.topSpin, sideSpin: d.sideSpin ?? 0,
  };
}

export interface Verdict {
  made: boolean;
  feedback: string;
}

export function judgeDrill(d: Drill, sim: BilliardsSim, shot: ShotInput, objectPath?: readonly Vec2[] | null): Verdict {
  const object = sim.balls[1];
  const miss = (feedback: string) => ({ made: false, feedback });
  if (sim.scratchedThisShot) return miss('Scratch. Take some pace off or strike a little lower.');
  if (!object.touchedByCueThisShot) return miss('No contact. Aim the white line at the object ball.');
  if (object.potted && object.pocketId !== d.pocket) return miss('Wrong pocket. Look for the gold ring.');
  if (d.sideSpin && shot.sideSpin < 0.35) return miss('Use more right spin. Line up the blue dot with the brass ring.');
  if (!object.potted) {
    if (d.sideSpin && Math.abs(shot.sideSpin - d.sideSpin) > 0.1) return miss('Check the tip position first. Side spin changes the starting line.');
    const diff = Math.sin(shot.angle - exampleStroke(d).angle);
    if (Math.abs(diff) > 0.002) return miss(`Try a touch to the ${diff > 0 ? 'left' : 'right'}. Use the fine aim buttons.`);
    if (!d.sideSpin && Math.abs(shot.sideSpin) > 0.12) return miss('Side spin changed the line. Center the tip horizontally.');
    return miss(shot.power < d.power ? 'It came up short. Add a little more power.' : 'Ease up a little to give the pocket more room.');
  }
  if (object.railBounces !== (d.bank ? 1 : 0)) return miss(d.bank ? 'Use exactly one cushion before the pocket.' : 'Aim for a direct pot, without a bank.');
  const bank = d.bank;
  // A rattle in the jaws also counts as a cushion in the arcade scoring.
  // In this lesson, require contact with the marked stretch of the long rail.
  if (bank && !objectPath?.some(p => Math.abs(p.z - bank.z) < 0.001 && Math.abs(p.x - bank.x) < 0.075)) {
    return miss('Bank off the marked rail. Aim for the brass ring on the cushion.');
  }
  if (d.zone) {
    const cue = sim.getCueBall();
    const dx = cue.x - d.zone.x, dz = cue.z - d.zone.z;
    const error = Math.hypot(dx, dz);
    const cm = Math.round(100 * error);
    if (error > d.zone.radius) {
      if (d.sideSpin) {
        const advice = Math.abs(shot.topSpin) > 0.1 ? 'Keep the tip level.' : shot.power > d.power ? 'Ease off the power.' :
          shot.power < d.power ? 'Try a firmer stroke.' : 'Fine-tune the cut angle.';
        return miss(`Pot made, ${cm} cm from center. ${advice}`);
      }
      const hint = Math.abs(dz + dx * 0.5) > d.zone.radius ? 'Hit the object ball squarely.'
        : dx > 0 ? 'Move the tip lower.' : 'Move the tip higher.';
      return miss(`Pot made, ${cm} cm from center. ${hint}`);
    }
    return { made: true, feedback: `In position. The white finished ${cm} cm from center.` };
  }
  return { made: true, feedback: d.bank ? 'Clean bank. Rail shots add to your multiplier in a run.' : 'Clean pot. The white stayed on the table.' };
}
