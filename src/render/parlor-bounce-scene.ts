import { BALL_RADIUS, FELT_Y, TABLE_HALF_D, TABLE_HALF_W } from '../sim/constants.ts';
import type {
  BounceBox,
  BounceColor,
  BounceLightSource,
  BounceScene,
} from '../three-kit/bounce-light/index.ts';

/**
 * Exact architectural & lighting geometry for the 7.8 m x 6.2 m x 3.45 m Victorian
 * billiards parlor (Three.js Y-up meters, matching blender/build_and_bake.py 1:1).
 */
export const PARLOR_BOUNCE_SCENE = {
  bounds: { minX: -3.90, maxX: 3.90, minZ: -3.10, maxZ: 3.10 } as const,
  roomHeight: 3.45,
  wallThickness: 0.28,
  pageMetres: 2,
  innerCells: 10,
  dirInnerCells: 5,
  heights: [
    0.25,
    Number((FELT_Y + BALL_RADIUS).toFixed(4)), // 0.8486 m: exact billiard ball & cue plane
    1.35,
    2.35,
  ] as readonly [number, number, number, number],
  topFade: [3.15, 3.65] as readonly [number, number],
  maxMemoryBytes: 512 * 1024,
  maxIrradiance: 10.0,
  softening: 0.075,
  multiVisDist: 2.4,
  emitterCell: 12,

  // Table slate + mahogany cabinet slab (maxY strictly below FELT_Y = 0.820)
  tableOuterHalfW: 1.435,
  tableOuterHalfD: 0.800,
  tableCabinetMinY: 0.597,
  tableCabinetMaxY: 0.818,
  tableLegHalfSize: 0.105,
  tableLegMinY: 0.012,
  tableLegMaxY: 0.625,
  tableLegX: 1.04,
  tableLegZ: 0.56,

  // Emerald-baize felt radiosity rect grid (y = 0.822, strictly between tableCabinetMaxY
  // and Layer 1 = 0.8486 m; 0.20 m sample spacing aligns cleanly with the 2 m / 10-cell grid
  // so Layer 1 captures a crisp downward -Y emerald bounce vector across the entire bed!)
  feltEmitterY: 0.822,
  feltCenterPower: 0.54,
  feltOuterPower: 0.44,
  feltReach: 0.72,
  feltColor: [0.08, 0.98, 0.24] as BounceColor,
  feltFrontBias: 0.0,
  feltBackCutoff: -0.02,

  // 3 overhead warm 2700K billiard pendant spotlights inside the emerald banker shades
  // (Calibrated gently because live Three.js overhead lights supply direct tungsten highlights;
  // this keeps Layer 1 dominated by downward emerald felt bounce while warming Layer 2 & rails.)
  pendantXs: [-0.68, 0.0, 0.68] as readonly number[],
  pendantY: 1.88,
  pendantPower: 0.22,
  pendantReach: 3.2,
  pendantColor: [1.0, 0.80, 0.48] as BounceColor,
  pendantFrontBias: 0.06,
  pendantBackCutoff: -0.05,

  // Warm amber uplight above the 3 shades illuminating coffered ceiling & upper walls
  uplightY: 2.26,
  uplightSpanX: 2.10,
  uplightSpanZ: 0.85,
  uplightPower: 1.45,
  uplightReach: 3.8,
  uplightColor: [1.0, 0.74, 0.38] as BounceColor,

  // 4 warm 2400K brass wall sconces on West & East walls
  sconceX: 3.61,
  sconceY: 2.22,
  sconceZ: 1.60,
  sconcePower: 3.5,
  sconceReach: 5.2,
  sconceColor: [1.0, 0.62, 0.20] as BounceColor,

  // East console brass candleholders
  candleX: 3.54,
  candleY: 1.30,
  candleZ: 0.44,
  candlePower: 2.2,
  candleReach: 4.2,
  candleColor: [1.0, 0.58, 0.18] as BounceColor,

  // Intimate South-West lounge & West bookcase warm accents
  loungeAccentPos: [-1.55, 1.55, 2.15] as readonly [number, number, number],
  bookcaseAccentPos: [-3.10, 1.55, 0.0] as readonly [number, number, number],
  cornerAccentPower: 1.9,
  cornerAccentReach: 4.2,
  cornerAccentColor: [1.0, 0.66, 0.28] as BounceColor,

  // Cool rainy midnight North bay window portal (x in [-1.45, 1.45], y in [0.95, 2.95], z = -3.06)
  windowCenter: [0.0, 1.95, -3.06] as readonly [number, number, number],
  windowSpanX: 2.65,
  windowSpanY: 1.85,
  windowPower: 8.8,
  windowReach: 6.4,
  windowColor: [0.30, 0.62, 1.0] as BounceColor,
} as const;

function buildParlorBlockers(): BounceBox[] {
  const { minX, maxX, minZ, maxZ } = PARLOR_BOUNCE_SCENE.bounds;
  const wallT = PARLOR_BOUNCE_SCENE.wallThickness;
  const wallTopY = PARLOR_BOUNCE_SCENE.roomHeight + 0.10;
  const outerMinX = minX - wallT;
  const outerMaxX = maxX + wallT;
  const outerMinZ = minZ - wallT;
  const outerMaxZ = maxZ + wallT;

  const blockers: BounceBox[] = [
    // Solid billiards table slate + mahogany cabinet slab (zero seam gaps, stops cleanly below FELT_Y)
    {
      minX: -PARLOR_BOUNCE_SCENE.tableOuterHalfW,
      maxX: PARLOR_BOUNCE_SCENE.tableOuterHalfW,
      minY: PARLOR_BOUNCE_SCENE.tableCabinetMinY,
      maxY: PARLOR_BOUNCE_SCENE.tableCabinetMaxY,
      minZ: -PARLOR_BOUNCE_SCENE.tableOuterHalfD,
      maxZ: PARLOR_BOUNCE_SCENE.tableOuterHalfD,
    },
  ];

  // Four turned mahogany pedestal legs with brass ferrules overlapping smoothly into the cabinet slab
  const legR = PARLOR_BOUNCE_SCENE.tableLegHalfSize;
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const lx = sx * PARLOR_BOUNCE_SCENE.tableLegX;
      const lz = sz * PARLOR_BOUNCE_SCENE.tableLegZ;
      blockers.push({
        minX: lx - legR,
        maxX: lx + legR,
        minY: PARLOR_BOUNCE_SCENE.tableLegMinY,
        maxY: PARLOR_BOUNCE_SCENE.tableLegMaxY,
        minZ: lz - legR,
        maxZ: lz + legR,
      });
    }
  }

  // Perimeter solid walls (South, West, East) + North wall split cleanly around bay window [x in -1.45..1.45, y in 0.95..2.95]
  blockers.push(
    // South wall
    { minX: outerMinX, maxX: outerMaxX, minY: 0.0, maxY: wallTopY, minZ: maxZ, maxZ: outerMaxZ },
    // West wall
    { minX: outerMinX, maxX: minX, minY: 0.0, maxY: wallTopY, minZ: outerMinZ, maxZ: outerMaxZ },
    // East wall
    { minX: maxX, maxX: outerMaxX, minY: 0.0, maxY: wallTopY, minZ: outerMinZ, maxZ: outerMaxZ },
    // North wall below bay window sill
    { minX: outerMinX, maxX: outerMaxX, minY: 0.0, maxY: 0.95, minZ: outerMinZ, maxZ: minZ },
    // North wall above bay window header
    { minX: outerMinX, maxX: outerMaxX, minY: 2.95, maxY: wallTopY, minZ: outerMinZ, maxZ: minZ },
    // North wall West pier
    { minX: outerMinX, maxX: -1.45, minY: 0.95, maxY: 2.95, minZ: outerMinZ, maxZ: minZ },
    // North wall East pier
    { minX: 1.45, maxX: outerMaxX, minY: 0.95, maxY: 2.95, minZ: outerMinZ, maxZ: minZ },
    // Pleated velvet drapes flanking the North bay window
    { minX: -1.92, maxX: -1.40, minY: 0.02, maxY: 3.06, minZ: minZ, maxZ: minZ + 0.14 },
    { minX: 1.40, maxX: 1.92, minY: 0.02, maxY: 3.06, minZ: minZ, maxZ: minZ + 0.14 },
  );

  // Perimeter parlor furniture (converted 1:1 from blender/build_and_bake.py Z-up to Three.js Y-up)
  blockers.push(
    // Prop_Bookcase (West wall)
    { minX: minX, maxX: -3.30, minY: 0.0, maxY: 1.92, minZ: -0.82, maxZ: 0.82 },
    // Prop_Console (East wall, candle flames sit cleanly above maxY at y = 1.30)
    { minX: 3.24, maxX: maxX, minY: 0.0, maxY: 0.92, minZ: -0.78, maxZ: 0.78 },
    // Prop_LoungeSofa (South wall)
    { minX: -1.75, maxX: 0.45, minY: 0.0, maxY: 0.92, minZ: 2.04, maxZ: maxZ },
    // Prop_ClubChairNW
    { minX: -3.12, maxX: -2.24, minY: 0.0, maxY: 0.88, minZ: -2.58, maxZ: -1.72 },
    // Prop_ClubChairSW
    { minX: -3.28, maxX: -2.42, minY: 0.0, maxY: 0.88, minZ: 1.62, maxZ: 2.48 },
    // Prop_SideTable (NE corner)
    { minX: 2.42, maxX: 3.14, minY: 0.0, maxY: 0.78, minZ: -2.44, maxZ: -1.72 },
    // Prop_SideChair (NE corner)
    { minX: 1.90, maxX: 2.46, minY: 0.0, maxY: 0.92, minZ: -2.66, maxZ: -2.10 },
    // Prop_CornerPalmSE
    { minX: 2.84, maxX: 3.52, minY: 0.0, maxY: 1.35, minZ: 2.08, maxZ: 2.76 },
    // Prop_CornerPlantNW
    { minX: -3.64, maxX: -3.00, minY: 0.0, maxY: 1.15, minZ: -2.84, maxZ: -2.20 },
  );

  return blockers;
}

function buildParlorLights(): BounceLightSource[] {
  const lights: BounceLightSource[] = [];

  // 1. Emerald-baize felt radiosity rect grid (y = 0.822, strictly below Layer 1 = 0.8486 m).
  // Split into 3 zones along X matching the 3 overhead billiard lamp pools, with 0.20 m sample
  // spacing inside [-TABLE_HALF_W, +TABLE_HALF_W] x [-TABLE_HALF_D, +TABLE_HALF_D] so balls,
  // cue stick underside, cushions, rails, and brass bumper pick up realistic green-felt bounce.
  const feltSpanZ = Math.min(TABLE_HALF_D * 2 + 0.13, 1.40); // 7 samples at z = -0.6..+0.6 (all inside +/-0.635)
  const feltZones: readonly { centerX: number; spanX: number; samplesU: number; power: number }[] = [
    { centerX: -0.9, spanX: 0.8, samplesU: 4, power: PARLOR_BOUNCE_SCENE.feltOuterPower }, // x = -1.2..-0.6
    { centerX: 0.0, spanX: 1.0, samplesU: 5, power: PARLOR_BOUNCE_SCENE.feltCenterPower }, // x = -0.4..+0.4
    { centerX: 0.9, spanX: 0.8, samplesU: 4, power: PARLOR_BOUNCE_SCENE.feltOuterPower }, // x = +0.6..+1.2
  ];
  for (const zone of feltZones) {
    // Verify sample bounds remain strictly within the playing bed [-TABLE_HALF_W, +TABLE_HALF_W]
    const clampedSpanX = Math.min(zone.spanX, TABLE_HALF_W * 2);
    lights.push({
      kind: 'rect',
      center: [zone.centerX, PARLOR_BOUNCE_SCENE.feltEmitterY, 0.0],
      axisU: [clampedSpanX, 0, 0],
      axisV: [0, 0, feltSpanZ],
      color: PARLOR_BOUNCE_SCENE.feltColor,
      power: zone.power,
      reach: PARLOR_BOUNCE_SCENE.feltReach,
      samplesU: zone.samplesU,
      samplesV: 7,
      facing: {
        normal: [0, 1, 0],
        frontBias: PARLOR_BOUNCE_SCENE.feltFrontBias,
        backCutoff: PARLOR_BOUNCE_SCENE.feltBackCutoff,
      },
    });
  }

  // 2. Three overhead warm 2700K billiard pendant spotlights inside the emerald shades
  for (const lx of PARLOR_BOUNCE_SCENE.pendantXs) {
    lights.push({
      kind: 'point',
      position: [lx, PARLOR_BOUNCE_SCENE.pendantY, 0.0],
      color: PARLOR_BOUNCE_SCENE.pendantColor,
      power: PARLOR_BOUNCE_SCENE.pendantPower,
      reach: PARLOR_BOUNCE_SCENE.pendantReach,
      facing: {
        normal: [0, -1, 0],
        frontBias: PARLOR_BOUNCE_SCENE.pendantFrontBias,
        backCutoff: PARLOR_BOUNCE_SCENE.pendantBackCutoff,
      },
    });
  }

  // 3. Warm amber ceiling uplight fill above the 3 pendant shades
  lights.push({
    kind: 'rect',
    center: [0.0, PARLOR_BOUNCE_SCENE.uplightY, 0.0],
    axisU: [PARLOR_BOUNCE_SCENE.uplightSpanX, 0, 0],
    axisV: [0, 0, PARLOR_BOUNCE_SCENE.uplightSpanZ],
    color: PARLOR_BOUNCE_SCENE.uplightColor,
    power: PARLOR_BOUNCE_SCENE.uplightPower,
    reach: PARLOR_BOUNCE_SCENE.uplightReach,
    samplesU: 3,
    samplesV: 2,
    facing: {
      normal: [0, 1, 0],
      frontBias: 0.16,
      backCutoff: -0.08,
    },
  });

  // 4. Four warm amber brass wall sconces flanking West & East walls
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      lights.push({
        kind: 'point',
        position: [
          sx * PARLOR_BOUNCE_SCENE.sconceX,
          PARLOR_BOUNCE_SCENE.sconceY,
          sz * PARLOR_BOUNCE_SCENE.sconceZ,
        ],
        color: PARLOR_BOUNCE_SCENE.sconceColor,
        power: PARLOR_BOUNCE_SCENE.sconcePower,
        reach: PARLOR_BOUNCE_SCENE.sconceReach,
        facing: {
          normal: [-sx, -0.15, 0],
          frontBias: 0.36,
          backCutoff: -0.30,
        },
      });
    }
  }

  // 5. East console brass candleholders
  for (const sz of [-1, 1] as const) {
    lights.push({
      kind: 'point',
      position: [
        PARLOR_BOUNCE_SCENE.candleX,
        PARLOR_BOUNCE_SCENE.candleY,
        sz * PARLOR_BOUNCE_SCENE.candleZ,
      ],
      color: PARLOR_BOUNCE_SCENE.candleColor,
      power: PARLOR_BOUNCE_SCENE.candlePower,
      reach: PARLOR_BOUNCE_SCENE.candleReach,
      facing: {
        normal: [-1, 0.1, 0],
        frontBias: 0.44,
        backCutoff: -0.35,
      },
    });
  }

  // 6. South-West lounge & West bookcase warm accents
  lights.push(
    {
      kind: 'point',
      position: PARLOR_BOUNCE_SCENE.loungeAccentPos,
      color: PARLOR_BOUNCE_SCENE.cornerAccentColor,
      power: PARLOR_BOUNCE_SCENE.cornerAccentPower,
      reach: PARLOR_BOUNCE_SCENE.cornerAccentReach,
      facing: {
        normal: [0.45, -0.1, -0.88],
        frontBias: 0.48,
        backCutoff: -0.35,
      },
    },
    {
      kind: 'point',
      position: PARLOR_BOUNCE_SCENE.bookcaseAccentPos,
      color: PARLOR_BOUNCE_SCENE.cornerAccentColor,
      power: PARLOR_BOUNCE_SCENE.cornerAccentPower,
      reach: PARLOR_BOUNCE_SCENE.cornerAccentReach,
      facing: {
        normal: [1, -0.1, 0],
        frontBias: 0.44,
        backCutoff: -0.30,
      },
    },
  );

  // 7. Cool rainy midnight North bay window portal (warm parlor vs cool twilight contrast)
  lights.push({
    kind: 'rect',
    center: PARLOR_BOUNCE_SCENE.windowCenter,
    axisU: [PARLOR_BOUNCE_SCENE.windowSpanX, 0, 0],
    axisV: [0, PARLOR_BOUNCE_SCENE.windowSpanY, 0],
    color: PARLOR_BOUNCE_SCENE.windowColor,
    power: PARLOR_BOUNCE_SCENE.windowPower,
    reach: PARLOR_BOUNCE_SCENE.windowReach,
    samplesU: 3,
    samplesV: 2,
    facing: {
      normal: [0, -0.20, 1],
      frontBias: 0.18,
      backCutoff: -0.05,
    },
  });

  return lights;
}

export function buildParlorBounceScene(): BounceScene {
  return {
    lights: buildParlorLights(),
    blockers: buildParlorBlockers(),
    settings: {
      bounds: PARLOR_BOUNCE_SCENE.bounds,
      pageMetres: PARLOR_BOUNCE_SCENE.pageMetres,
      innerCells: PARLOR_BOUNCE_SCENE.innerCells,
      dirInnerCells: PARLOR_BOUNCE_SCENE.dirInnerCells,
      heights: PARLOR_BOUNCE_SCENE.heights,
      topFade: PARLOR_BOUNCE_SCENE.topFade,
      maxMemoryBytes: PARLOR_BOUNCE_SCENE.maxMemoryBytes,
      maxIrradiance: PARLOR_BOUNCE_SCENE.maxIrradiance,
      softening: PARLOR_BOUNCE_SCENE.softening,
      multiVisDist: PARLOR_BOUNCE_SCENE.multiVisDist,
      emitterCell: PARLOR_BOUNCE_SCENE.emitterCell,
      includeAutoBounce: true,
      autoBounce: {
        // Keep floor patches strictly in the open parlor aisles outside the table apron
        floorOutsets: [1.2, 2.0],
        floorLift: 0.10,
        floorArea: 1.15,
        floorAlbedo: 0.24,
        wallBackOffset: 0.22,
        wallDrop: 0.65,
        wallArea: 0.95,
        wallAlbedo: 0.25,
        oppositeReach: 8.2,
        oppositeMinDist: 0.8,
        oppositeArea: 1.35,
        pointWallReach: 5.5,
        pointFloorArea: 0.95,
        pointWallArea: 0.85,
        bounceReach: 4.2,
        softening: 0.85,
      },
    },
  };
}
