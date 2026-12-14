import * as THREE from 'three';

export type ShipMaterialKind =
  | 'standard'
  | 'sail'
  | 'flag'
  | 'custom-sail'
  | 'custom-flag';

const FLAG_NAME_RE =
  /flag|pennant|banner|ensign|streamer|burgee|флаг|вымпел/i;
const SAIL_NAME_RE =
  /sail|jib|spanker|staysail|topsail|mainsail|foresail|mizzen|lateen|canvas|cloth|fabric|linen|парус|parus|vela|voile|segel|zeil/i;
const RIGID_NAME_RE =
  /hull|keel|rudder|deck|plank|timber|wood|mast|spar|yard|boom|bowsprit|rope|rigging|shroud|ratline|cable|stay|cannon|gun|anchor|lantern|lamp|window|glass|cabin|rail|wheel|helm|capstan|crate|barrel|boat|figurehead|metal|brass|iron|gold|steel|корпус|мачта|рея|палуба|пушка|якорь/i;

function hasPatternInHierarchy(
  obj: THREE.Object3D,
  stopAtParent: THREE.Object3D | null,
  re: RegExp,
): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur && cur !== stopAtParent) {
    if (cur.name && re.test(cur.name)) return true;
    cur = cur.parent;
  }
  return false;
}

function getMaterialLuminance(mat: THREE.Material): number {
  const rec = mat as unknown as { color?: THREE.Color };
  if (!rec.color || !rec.color.isColor) return 0.5;
  return rec.color.r * 0.2126 + rec.color.g * 0.7152 + rec.color.b * 0.0722;
}

function getMaterialMetalness(mat: THREE.Material): number {
  const std = mat as THREE.MeshStandardMaterial;
  return typeof std.metalness === 'number' ? std.metalness : 0.0;
}

/**
 * Classifies a mesh/material slot in a user-uploaded ship model into
 * 'standard', 'custom-sail', or 'custom-flag' using hierarchy names,
 * material names, and ship-space geometry heuristics.
 */
export function classifyCustomMaterialSlot(
  mesh: THREE.Mesh,
  mat: THREE.Material,
  loadedRoot: THREE.Object3D,
  meshWrapperBox: THREE.Box3,
  shipWrapperBox: THREE.Box3,
): 'standard' | 'custom-sail' | 'custom-flag' {
  const matName = mat.name || '';
  const rootParent = loadedRoot.parent;

  // 1. Explicit material or node hierarchy naming
  if (FLAG_NAME_RE.test(matName) || hasPatternInHierarchy(mesh, rootParent, FLAG_NAME_RE)) {
    return 'custom-flag';
  }
  if (SAIL_NAME_RE.test(matName) || hasPatternInHierarchy(mesh, rootParent, SAIL_NAME_RE)) {
    return 'custom-sail';
  }
  if (RIGID_NAME_RE.test(matName) || hasPatternInHierarchy(mesh, rootParent, RIGID_NAME_RE)) {
    return 'standard';
  }

  // 2. Geometric & PBR fallback for generically named meshes/materials
  if (meshWrapperBox.isEmpty() || shipWrapperBox.isEmpty()) {
    return 'standard';
  }

  const mSize = new THREE.Vector3();
  const mCenter = new THREE.Vector3();
  const sSize = new THREE.Vector3();
  meshWrapperBox.getSize(mSize);
  meshWrapperBox.getCenter(mCenter);
  shipWrapperBox.getSize(sSize);

  const metalness = getMaterialMetalness(mat);
  if (metalness > 0.35) {
    return 'standard';
  }

  const dims = [mSize.x, mSize.y, mSize.z].sort((a, b) => a - b);
  const minD = dims[0];
  const midD = dims[1];
  const maxD = dims[2];

  const shipHeight = Math.max(sSize.y, 1.0);
  const aboveLowerHull = meshWrapperBox.min.y > 2.6;
  const highAboveDeck = meshWrapperBox.min.y > 7.5;
  const reachesUpperRig =
    meshWrapperBox.max.y > shipWrapperBox.min.y + shipHeight * 0.30;

  // Small elevated thin elongated pennant/flag
  if (
    highAboveDeck &&
    minD < 1.25 &&
    midD >= 0.65 &&
    midD <= 5.8 &&
    maxD >= 1.8 &&
    maxD <= 15.0 &&
    maxD > midD * 1.35
  ) {
    return 'custom-flag';
  }

  // Individual curved sail sheet (broad in 2 axes, thin in 1 axis, sits above hull)
  if (
    aboveLowerHull &&
    reachesUpperRig &&
    midD > 2.5 &&
    maxD > 3.6 &&
    minD < midD * 0.58
  ) {
    return 'custom-sail';
  }

  // Merged multi-sail mesh floating clearly above hull with canvas-like PBR cues
  const hasMap = Boolean((mat as THREE.MeshStandardMaterial).map);
  const lum = getMaterialLuminance(mat);
  if (
    meshWrapperBox.min.y > 4.2 &&
    meshWrapperBox.max.y > shipWrapperBox.min.y + shipHeight * 0.42 &&
    midD > 5.0 &&
    maxD > 8.0 &&
    (mat.side === THREE.DoubleSide || lum > 0.36 || hasMap)
  ) {
    return 'custom-sail';
  }

  return 'standard';
}

class DisjointSet {
  private readonly parent: Int32Array;

  constructor(n: number) {
    this.parent = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }

  public find(x: number): number {
    let root = x;
    while (this.parent[root] !== root) {
      root = this.parent[root];
    }
    let cur = x;
    while (cur !== root) {
      const next = this.parent[cur];
      this.parent[cur] = root;
      cur = next;
    }
    return root;
  }

  public union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Computes per-vertex sail/flag pinning weights & per-island phase seeds
 * (`aAetherSailData`: vec2(pinWeight, phaseSeed)) in normalized ship space so
 * arbitrary uploaded models keep yardarms/hoists pinned while billowing cleanly.
 */
export function attachCustomSailData(
  mesh: THREE.Mesh,
  kind: 'custom-sail' | 'custom-flag',
): void {
  const geo = mesh.geometry;
  if (!geo || !geo.attributes.position) return;
  if (geo.getAttribute('aAetherSailData')) return;

  const posAttr = geo.attributes.position;
  const vCount = posAttr.count;
  if (vCount === 0) return;

  // Transform vertices into normalized wrapper/ship space (Y up, Z bow-forward)
  const shipPts = new Float32Array(vCount * 3);
  const v = new THREE.Vector3();
  const mat = mesh.matrixWorld;
  const qRes = 180;

  const dsu = new DisjointSet(vCount);
  const posKeyToRep = new Map<string, number>();

  for (let i = 0; i < vCount; i++) {
    v.fromBufferAttribute(posAttr, i).applyMatrix4(mat);
    shipPts[i * 3 + 0] = v.x;
    shipPts[i * 3 + 1] = v.y;
    shipPts[i * 3 + 2] = v.z;

    const key = `${Math.round(v.x * qRes)}_${Math.round(v.y * qRes)}_${Math.round(
      v.z * qRes,
    )}`;
    const existing = posKeyToRep.get(key);
    if (existing !== undefined) {
      dsu.union(existing, i);
    } else {
      posKeyToRep.set(key, i);
    }
  }

  const idx = geo.index;
  if (idx) {
    const arr = idx.array;
    for (let t = 0; t + 2 < arr.length; t += 3) {
      const a = arr[t];
      const b = arr[t + 1];
      const c = arr[t + 2];
      dsu.union(a, b);
      dsu.union(b, c);
    }
  } else {
    for (let t = 0; t + 2 < vCount; t += 3) {
      dsu.union(t, t + 1);
      dsu.union(t + 1, t + 2);
    }
  }

  interface IslandBounds {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  }

  const islands = new Map<number, IslandBounds>();
  for (let i = 0; i < vCount; i++) {
    const root = dsu.find(i);
    const sx = shipPts[i * 3 + 0];
    const sy = shipPts[i * 3 + 1];
    const sz = shipPts[i * 3 + 2];
    let b = islands.get(root);
    if (!b) {
      b = {
        minX: sx,
        maxX: sx,
        minY: sy,
        maxY: sy,
        minZ: sz,
        maxZ: sz,
      };
      islands.set(root, b);
    } else {
      if (sx < b.minX) b.minX = sx;
      if (sx > b.maxX) b.maxX = sx;
      if (sy < b.minY) b.minY = sy;
      if (sy > b.maxY) b.maxY = sy;
      if (sz < b.minZ) b.minZ = sz;
      if (sz > b.maxZ) b.maxZ = sz;
    }
  }

  const sailData = new Float32Array(vCount * 2);

  for (let i = 0; i < vCount; i++) {
    const root = dsu.find(i);
    const b = islands.get(root)!;
    const sx = shipPts[i * 3 + 0];
    const sy = shipPts[i * 3 + 1];
    const sz = shipPts[i * 3 + 2];

    const cx = (b.minX + b.maxX) * 0.5;
    const cy = (b.minY + b.maxY) * 0.5;
    const cz = (b.minZ + b.maxZ) * 0.5;
    const seed = Math.abs(Math.sin(cx * 0.37 + cy * 0.53 + cz * 0.29)) * Math.PI * 2;

    const spanX = Math.max(b.maxX - b.minX, 0.2);
    const spanY = Math.max(b.maxY - b.minY, 0.2);
    const spanZ = Math.max(b.maxZ - b.minZ, 0.2);

    let pinWeight = 0;
    if (kind === 'custom-flag') {
      if (spanZ >= spanX * 0.9) {
        // Trailing flag flying aft toward -Z from mast at maxZ
        const fly = THREE.MathUtils.clamp((b.maxZ - sz) / spanZ, 0, 1);
        pinWeight = fly * fly;
      } else {
        // Side-pointing pennant pinned closer to ship centerline
        const leftCloser = Math.abs(b.minX) <= Math.abs(b.maxX);
        const fly = leftCloser
          ? THREE.MathUtils.clamp((sx - b.minX) / spanX, 0, 1)
          : THREE.MathUtils.clamp((b.maxX - sx) / spanX, 0, 1);
        pinWeight = fly * fly;
      }
    } else {
      const yNorm = THREE.MathUtils.clamp((sy - b.minY) / spanY, 0, 1);
      const topPin = 1.0 - smoothstep(0.76, 1.0, yNorm);
      const horizNorm =
        spanZ > spanX * 1.4
          ? THREE.MathUtils.clamp((sz - b.minZ) / spanZ, 0, 1)
          : THREE.MathUtils.clamp((sx - b.minX) / spanX, 0, 1);
      const sidePin = 0.32 + 0.68 * Math.sin(horizNorm * Math.PI);
      pinWeight = THREE.MathUtils.clamp(topPin * sidePin, 0, 1);
    }

    sailData[i * 2 + 0] = pinWeight;
    sailData[i * 2 + 1] = seed;
  }

  geo.setAttribute('aAetherSailData', new THREE.BufferAttribute(sailData, 2));
}
