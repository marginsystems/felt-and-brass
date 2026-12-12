export interface ParlorManifest {
  table: {
    halfW: number;
    halfD: number;
    feltY: number;
    railTopY: number;
    pockets: { id: string; pos: [number, number, number]; radius: number }[];
    relicTrayCenter: [number, number, number];
  };
  lamps: { position: [number, number, number]; color: [number, number, number] }[];
  envHdr: string;
  glb: string;
  lightmapScale: number;
  lightmaps: Record<string, string>;
  meshAtlasMap: Record<string, string>;
}
