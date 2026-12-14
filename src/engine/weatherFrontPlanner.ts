import * as THREE from 'three';

const GRID_SIZE = 128;
const CELL_SIZE = 2800.0; // 358.4 km toroidal world coverage grid
const HORIZON_LOCK_RADIUS = 70000.0; // Never mutate cells within 70 km of camera
const PLAN_OUTER_RADIUS = 165000.0;  // Plan new fronts out to 165 km beyond horizon

interface WeatherRegime {
  targetCov: number;
  distanceRemaining: number;
  prevCov: number;
  transitionDist: number;
  transitionProgress: number;
}

/**
 * Maintains a rigid world-space 2D macro coverage grid (`uRegimeMap`).
 * Visible clouds within 70 km NEVER morph or shift; new density regimes
 * are planned exclusively beyond the 60 km horizon and smoothly approached
 * as the aircraft flies forward.
 */
export class WeatherFrontPlanner {
  public readonly texture: THREE.DataTexture;
  private data: Uint8Array;
  private slotWorldX: Int32Array;
  private slotWorldZ: Int32Array;

  private lastPlanX = 0;
  private lastPlanZ = 0;
  private regime: WeatherRegime = {
    targetCov: 0.56,
    distanceRemaining: 45000,
    prevCov: 0.56,
    transitionDist: 26000,
    transitionProgress: 1,
  };
  private rngState = 0x9e3779b9;

  constructor(initialCoverage = 0.56) {
    this.data = new Uint8Array(GRID_SIZE * GRID_SIZE * 4);
    this.slotWorldX = new Int32Array(GRID_SIZE * GRID_SIZE);
    this.slotWorldZ = new Int32Array(GRID_SIZE * GRID_SIZE);

    this.texture = new THREE.DataTexture(
      this.data,
      GRID_SIZE,
      GRID_SIZE,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.wrapT = THREE.RepeatWrapping;
    this.texture.generateMipmaps = false;

    this.reset(0, 0, initialCoverage);
  }

  public get worldSpanMeters(): number {
    return GRID_SIZE * CELL_SIZE;
  }

  private nextRand(): number {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return ((x >>> 0) % 100000) / 100000;
  }

  private pickNextRegime(currentCov: number): void {
    // Alternate meaningfully between sparse scattered, broken cumulus, and dense carpet fronts
    const r = this.nextRand();
    let nextTarget: number;
    if (currentCov > 0.72) {
      nextTarget = r < 0.55 ? 0.14 + this.nextRand() * 0.14 : 0.45 + this.nextRand() * 0.16;
    } else if (currentCov < 0.30) {
      nextTarget = r < 0.55 ? 0.80 + this.nextRand() * 0.16 : 0.48 + this.nextRand() * 0.18;
    } else {
      nextTarget = r < 0.5 ? 0.84 + this.nextRand() * 0.13 : 0.12 + this.nextRand() * 0.14;
    }

    this.regime = {
      prevCov: currentCov,
      targetCov: nextTarget,
      distanceRemaining: 38000 + this.nextRand() * 34000,
      transitionDist: 24000 + this.nextRand() * 12000,
      transitionProgress: 0,
    };
  }

  private evaluateRegimeAtDist(travelDelta: number): number {
    if (travelDelta > 0) {
      if (this.regime.transitionProgress < 1) {
        this.regime.transitionProgress = Math.min(
          1,
          this.regime.transitionProgress + travelDelta / this.regime.transitionDist,
        );
      } else {
        this.regime.distanceRemaining -= travelDelta;
        if (this.regime.distanceRemaining <= 0) {
          this.pickNextRegime(this.regime.targetCov);
        }
      }
    }

    const t = this.regime.transitionProgress;
    const smooth = t * t * (3 - 2 * t);
    return this.regime.prevCov + (this.regime.targetCov - this.regime.prevCov) * smooth;
  }

  private writeCell(gx: number, gz: number, worldX: number, worldZ: number, cov01: number): void {
    const sx = ((gx % GRID_SIZE) + GRID_SIZE) % GRID_SIZE;
    const sz = ((gz % GRID_SIZE) + GRID_SIZE) % GRID_SIZE;
    const idx = sz * GRID_SIZE + sx;
    const val = Math.max(0, Math.min(255, Math.round(cov01 * 255)));
    this.data[idx * 4 + 0] = val;
    this.data[idx * 4 + 1] = val;
    this.data[idx * 4 + 2] = val;
    this.data[idx * 4 + 3] = 255;
    this.slotWorldX[idx] = worldX;
    this.slotWorldZ[idx] = worldZ;
  }

  /**
   * Initializes visible sky out to 72 km at `initialCoverage` so toggling Auto
   * causes ZERO visual pop, then pre-plans an approaching front beyond the horizon.
   */
  public reset(camX: number, camZ: number, initialCoverage: number): void {
    const centerGX = Math.floor(camX / CELL_SIZE);
    const centerGZ = Math.floor(camZ / CELL_SIZE);

    this.lastPlanX = camX;
    this.lastPlanZ = camZ;
    this.regime = {
      prevCov: initialCoverage,
      targetCov: initialCoverage,
      distanceRemaining: 14000,
      transitionDist: 28000,
      transitionProgress: 1,
    };

    // Pre-plan a realistic target just beyond the horizon
    const firstAheadCov =
      initialCoverage > 0.68
        ? 0.20
        : initialCoverage < 0.34
          ? 0.84
          : 0.90;

    const half = GRID_SIZE >> 1;
    for (let dz = -half; dz < half; dz++) {
      const gz = centerGZ + dz;
      for (let dx = -half; dx < half; dx++) {
        const gx = centerGX + dx;
        const wx = (gx + 0.5) * CELL_SIZE;
        const wz = (gz + 0.5) * CELL_SIZE;
        const dist = Math.hypot(wx - camX, wz - camZ);

        // Keep entire visible disc (0..72 km) cleanly locked to initialCoverage
        // Blend smoothly into next planned front at 72..106 km beyond horizon
        const blend = Math.max(0, Math.min(1, (dist - 72000) / 34000));
        const smooth = blend * blend * (3 - 2 * blend);
        const cov = initialCoverage + (firstAheadCov - initialCoverage) * smooth;
        this.writeCell(gx, gz, gx, gz, cov);
      }
    }

    this.regime = {
      prevCov: initialCoverage,
      targetCov: firstAheadCov,
      distanceRemaining: 42000,
      transitionDist: 28000,
      transitionProgress: 1,
    };

    this.texture.needsUpdate = true;
  }

  /**
   * Advances beyond-horizon planning as the aircraft moves through world space.
   * Cells within 70 km of the camera are strictly untouched.
   */
  public update(camX: number, camZ: number): void {
    const moved = Math.hypot(camX - this.lastPlanX, camZ - this.lastPlanZ);
    if (moved < 1200) return;

    const plannedCov = this.evaluateRegimeAtDist(moved);
    this.lastPlanX = camX;
    this.lastPlanZ = camZ;

    const centerGX = Math.floor(camX / CELL_SIZE);
    const centerGZ = Math.floor(camZ / CELL_SIZE);
    const half = GRID_SIZE >> 1;
    let dirty = false;

    for (let dz = -half; dz < half; dz++) {
      const gz = centerGZ + dz;
      for (let dx = -half; dx < half; dx++) {
        const gx = centerGX + dx;
        const sx = ((gx % GRID_SIZE) + GRID_SIZE) % GRID_SIZE;
        const sz = ((gz % GRID_SIZE) + GRID_SIZE) % GRID_SIZE;
        const idx = sz * GRID_SIZE + sx;

        // Only overwrite slots that wrapped from far behind into the beyond-horizon ring
        if (this.slotWorldX[idx] === gx && this.slotWorldZ[idx] === gz) {
          continue;
        }

        const wx = (gx + 0.5) * CELL_SIZE;
        const wz = (gz + 0.5) * CELL_SIZE;
        const dist = Math.hypot(wx - camX, wz - camZ);

        if (dist > HORIZON_LOCK_RADIUS && dist <= PLAN_OUTER_RADIUS) {
          // Smoothly blend with current front value to avoid crisp tile seams
          const prevVal = this.data[idx * 4] / 255;
          const blended = prevVal * 0.35 + plannedCov * 0.65;
          this.writeCell(gx, gz, gx, gz, blended);
          dirty = true;
        }
      }
    }

    if (dirty) {
      this.texture.needsUpdate = true;
    }
  }

  public sampleCoverageAt(worldX: number, worldZ: number): number {
    const fx = worldX / CELL_SIZE - 0.5;
    const fz = worldZ / CELL_SIZE - 0.5;
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;

    const get = (gx: number, gz: number) => {
      const sx = ((gx % GRID_SIZE) + GRID_SIZE) % GRID_SIZE;
      const sz = ((gz % GRID_SIZE) + GRID_SIZE) % GRID_SIZE;
      return this.data[(sz * GRID_SIZE + sx) * 4] / 255;
    };

    const c00 = get(ix, iz);
    const c10 = get(ix + 1, iz);
    const c01 = get(ix, iz + 1);
    const c11 = get(ix + 1, iz + 1);
    const a = c00 + (c10 - c00) * tx;
    const b = c01 + (c11 - c01) * tx;
    return a + (b - a) * tz;
  }

  public getUpcomingRegimeLabel(
    camX: number,
    camZ: number,
    fwdX: number,
    fwdZ: number,
  ): string {
    const aheadCov = this.sampleCoverageAt(camX + fwdX * 78000, camZ + fwdZ * 78000);
    if (aheadCov < 0.32) return 'Редкие облака';
    if (aheadCov < 0.66) return 'Переменная';
    return 'Сплошной ковёр';
  }

  public dispose(): void {
    this.texture.dispose();
  }
}
