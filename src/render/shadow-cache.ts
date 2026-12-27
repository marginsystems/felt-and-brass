import { Matrix4, Mesh, type Object3D } from 'three';

/** The pendant key, rail castings and table are fixed. Reuse their full shadow
 * map during idle aiming and camera moves, invalidating it as soon as any
 * moving caster changes transform or visibility, including its ancestors. */
export class ShadowCache {
  private previous: { id: number; geometry: number; matrix: Matrix4 }[] = [];
  private cursor = 0;
  private count = -1;
  private dirty = false;
  private remember = (object: Object3D): void => {
    if (!object.castShadow) return;
    const slot = this.previous[this.cursor++] ??= { id: -1, geometry: -1, matrix: new Matrix4() };
    const geometry = object instanceof Mesh ? object.geometry.id : -1;
    if (slot.id === object.id && slot.geometry === geometry && slot.matrix.equals(object.matrixWorld)) return;
    slot.geometry = geometry;
    slot.id = object.id;
    slot.matrix.copy(object.matrixWorld);
    this.dirty = true;
  };

  changed(roots: readonly Object3D[]): boolean {
    this.dirty = false;
    this.cursor = 0;
    for (const root of roots) root.traverseVisible(this.remember);
    if (this.count !== this.cursor) this.dirty = true;
    this.count = this.cursor;
    return this.dirty;
  }
}
