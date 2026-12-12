/**
 * Exact physical & geometric constants shared between the deterministic billiards simulation
 * and the Cycles-baked Blender parlor table (1:1 Three.js Y-up meter coordinates).
 */

export const TABLE_HALF_W = 1.270;  // 2.54m playing bed length along X
export const TABLE_HALF_D = 0.635;  // 1.27m playing bed width along Z
export const FELT_Y = 0.820;        // Exact emerald baize surface height
export const RAIL_TOP_Y = 0.864;    // Mahogany top rail height

export const BALL_RADIUS = 0.028575; // Regulation 57.15mm billiard ball
export const SHARD_RADIUS = 0.0135;  // Glass shatter scoring crystal shard

export const SUBSTEP_DT = 1 / 240;   // 240 Hz fixed deterministic physics substep
export const MAX_SHOT_SPEED = 6.35;  // Max break velocity (m/s)
export const MIN_SHOT_SPEED = 0.45;  // Gentle touch velocity (m/s)
export const STOP_SPEED_EPS = 0.014; // Rest snap threshold (m/s)
export const GRAVITY = 9.81;

export const MU_SLIDE = 0.21;        // Cloth sliding friction (drives follow/draw spin conversion!)
export const MU_ROLL = 0.0155;       // Worsted tournament baize rolling resistance
export const MU_SPIN_Y = 0.036;      // Vertical side-english spin decay on cloth
export const RESTITUTION_BALL = 0.94;
export const RESTITUTION_RAIL = 0.81;
export const RESTITUTION_BUMPER = 1.18;

export const JAW_GAP_CORNER = 0.086;
export const JAW_GAP_SIDE = 0.072;
export const JAW_KNUCKLE_R = 0.013;

export const BUMPER_RADIUS = 0.044;
export const MAGNET_RANGE = 0.34;
export const MAGNET_ACCEL = 1.55;
export const GLASS_SHATTER_SPEED = 1.90;

export interface PocketDef {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly isCorner: boolean;
}

export const POCKETS: readonly PocketDef[] = [
  { id: 'corner_tl', x: -1.262, z: -0.627, radius: 0.068, isCorner: true },
  { id: 'corner_tr', x:  1.262, z: -0.627, radius: 0.068, isCorner: true },
  { id: 'corner_bl', x: -1.262, z:  0.627, radius: 0.068, isCorner: true },
  { id: 'corner_br', x:  1.262, z:  0.627, radius: 0.068, isCorner: true },
  { id: 'side_t',    x:  0.000, z: -0.658, radius: 0.070, isCorner: false },
  { id: 'side_b',    x:  0.000, z:  0.658, radius: 0.070, isCorner: false },
];

/** Cushion jaw corner knuckles that balls can authentically rattle against. */
export const JAW_KNUCKLES: readonly { x: number; z: number }[] = [
  // Short left rail ends
  { x: -TABLE_HALF_W, z: -TABLE_HALF_D + JAW_GAP_CORNER },
  { x: -TABLE_HALF_W, z:  TABLE_HALF_D - JAW_GAP_CORNER },
  // Short right rail ends
  { x:  TABLE_HALF_W, z: -TABLE_HALF_D + JAW_GAP_CORNER },
  { x:  TABLE_HALF_W, z:  TABLE_HALF_D - JAW_GAP_CORNER },
  // Top long rail ends (-Z)
  { x: -TABLE_HALF_W + JAW_GAP_CORNER, z: -TABLE_HALF_D },
  { x: -JAW_GAP_SIDE,                  z: -TABLE_HALF_D },
  { x:  JAW_GAP_SIDE,                  z: -TABLE_HALF_D },
  { x:  TABLE_HALF_W - JAW_GAP_CORNER, z: -TABLE_HALF_D },
  // Bottom long rail ends (+Z)
  { x: -TABLE_HALF_W + JAW_GAP_CORNER, z:  TABLE_HALF_D },
  { x: -JAW_GAP_SIDE,                  z:  TABLE_HALF_D },
  { x:  JAW_GAP_SIDE,                  z:  TABLE_HALF_D },
  { x:  TABLE_HALF_W - JAW_GAP_CORNER, z:  TABLE_HALF_D },
];

export const CUE_BREAK_POS = { x: -0.635, z: 0.0 } as const;
export const RACK_FOOT_SPOT = { x: 0.58, z: 0.0 } as const;
