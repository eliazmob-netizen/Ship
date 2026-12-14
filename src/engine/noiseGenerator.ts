import * as THREE from 'three';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x: number, y: number, z: number, period: number, seed: number): number {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  const pz = ((z % period) + period) % period;
  let h = (px * 374761393 + py * 668265263 + pz * 2147483647 + seed * 1597334677) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hash2(x: number, y: number, period: number, seed: number): number {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  let h = (px * 374761393 + py * 668265263 + seed * 1597334677) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function remap(val: number, minOld: number, maxOld: number, minNew: number, maxNew: number): number {
  return minNew + ((val - minOld) / (maxOld - minOld)) * (maxNew - minNew);
}

function tileableValueNoise3D(x: number, y: number, z: number, period: number, seed: number): number {
  const fx = x * period;
  const fy = y * period;
  const fz = z * period;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const iz = Math.floor(fz);
  const u = fade(fx - ix);
  const v = fade(fy - iy);
  const w = fade(fz - iz);

  const c000 = hash3(ix, iy, iz, period, seed);
  const c100 = hash3(ix + 1, iy, iz, period, seed);
  const c010 = hash3(ix, iy + 1, iz, period, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, period, seed);
  const c001 = hash3(ix, iy, iz + 1, period, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, period, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, period, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, period, seed);

  return lerp(
    lerp(lerp(c000, c100, u), lerp(c010, c110, u), v),
    lerp(lerp(c001, c101, u), lerp(c011, c111, u), v),
    w,
  );
}

function tileableValueNoise2D(x: number, y: number, period: number, seed: number): number {
  const fx = x * period;
  const fy = y * period;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const u = fade(fx - ix);
  const v = fade(fy - iy);

  const a = hash2(ix, iy, period, seed);
  const b = hash2(ix + 1, iy, period, seed);
  const c = hash2(ix, iy + 1, period, seed);
  const d = hash2(ix + 1, iy + 1, period, seed);

  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

function buildWorleyPoints3D(period: number, seed: number): Float32Array {
  const count = period * period * period;
  const pts = new Float32Array(count * 3);
  const rng = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    pts[i * 3 + 0] = rng();
    pts[i * 3 + 1] = rng();
    pts[i * 3 + 2] = rng();
  }
  return pts;
}

function tileableWorley3D(
  x: number,
  y: number,
  z: number,
  period: number,
  pts: Float32Array,
): number {
  const gx = x * period;
  const gy = y * period;
  const gz = z * period;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fy = gy - iy;
  const fz = gz - iz;

  let minDistSq = 10.0;

  for (let dz = -1; dz <= 1; dz++) {
    const cz = (((iz + dz) % period) + period) % period;
    const zBase = cz * period * period;
    for (let dy = -1; dy <= 1; dy++) {
      const cy = (((iy + dy) % period) + period) % period;
      const yBase = zBase + cy * period;
      for (let dx = -1; dx <= 1; dx++) {
        const cx = (((ix + dx) % period) + period) % period;
        const idx = (yBase + cx) * 3;
        const px = dx + pts[idx] - fx;
        const py = dy + pts[idx + 1] - fy;
        const pz = dz + pts[idx + 2] - fz;
        const d2 = px * px + py * py + pz * pz;
        if (d2 < minDistSq) minDistSq = d2;
      }
    }
  }

  return Math.max(0, 1.0 - Math.sqrt(minDistSq));
}

/**
 * MSFS / Horizon-style 80x80x80 Base Cloud 3D Texture:
 * R: Perlin-Worley macro cloud body
 * G: Low Worley FBM (periods 4, 8, 16)
 * B: Mid Worley FBM (periods 8, 16, 24)
 * A: Pure smooth Perlin FBM (for anvil/stratus blending)
 */
export function createBaseCloudTexture(size = 80): THREE.Data3DTexture {
  const data = new Uint8Array(size * size * size * 4);

  const w4 = buildWorleyPoints3D(4, 101);
  const w8 = buildWorleyPoints3D(8, 202);
  const w16 = buildWorleyPoints3D(16, 404);
  const w24 = buildWorleyPoints3D(24, 505);

  let ptr = 0;
  for (let z = 0; z < size; z++) {
    const nz = z / size;
    for (let y = 0; y < size; y++) {
      const ny = y / size;
      for (let x = 0; x < size; x++) {
        const nx = x / size;

        const pFbm =
          0.52 * tileableValueNoise3D(nx, ny, nz, 4, 11) +
          0.26 * tileableValueNoise3D(nx, ny, nz, 8, 23) +
          0.14 * tileableValueNoise3D(nx, ny, nz, 16, 37) +
          0.08 * tileableValueNoise3D(nx, ny, nz, 32, 53);

        const c4 = tileableWorley3D(nx, ny, nz, 4, w4);
        const c8 = tileableWorley3D(nx, ny, nz, 8, w8);
        const c16 = tileableWorley3D(nx, ny, nz, 16, w16);
        const c24 = tileableWorley3D(nx, ny, nz, 24, w24);

        const worleyLow = clamp01(0.625 * c4 + 0.25 * c8 + 0.125 * c16);
        const worleyMid = clamp01(0.625 * c8 + 0.25 * c16 + 0.125 * c24);

        // Classic MSFS / Schneider Perlin-Worley blend: organic sweeping silhouettes + cauliflower domes
        const perlinWorley = clamp01(remap(pFbm, (1.0 - worleyLow) * 0.55, 1.0, 0.0, 1.0));

        data[ptr++] = Math.round(perlinWorley * 255);
        data[ptr++] = Math.round(worleyLow * 255);
        data[ptr++] = Math.round(worleyMid * 255);
        data[ptr++] = Math.round(clamp01(pFbm) * 255);
      }
    }
  }

  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/**
 * 48x48x48 Detail Worley FBM 3D Texture for fine wispy & cauliflower erosion.
 */
export function createDetailCloudTexture(size = 48): THREE.Data3DTexture {
  const data = new Uint8Array(size * size * size * 4);

  const w4 = buildWorleyPoints3D(4, 707);
  const w8 = buildWorleyPoints3D(8, 808);
  const w16 = buildWorleyPoints3D(16, 909);

  let ptr = 0;
  for (let z = 0; z < size; z++) {
    const nz = z / size;
    for (let y = 0; y < size; y++) {
      const ny = y / size;
      for (let x = 0; x < size; x++) {
        const nx = x / size;
        const d1 = tileableWorley3D(nx, ny, nz, 4, w4);
        const d2 = tileableWorley3D(nx, ny, nz, 8, w8);
        const d3 = tileableWorley3D(nx, ny, nz, 16, w16);

        // High-detail Perlin turbulence blended for realistic frayed cloud wisps
        const pDetail =
          0.65 * tileableValueNoise3D(nx, ny, nz, 6, 601) +
          0.35 * tileableValueNoise3D(nx, ny, nz, 12, 701);

        data[ptr++] = Math.round(clamp01(d1) * 255);
        data[ptr++] = Math.round(clamp01(d2) * 255);
        data[ptr++] = Math.round(clamp01(d3) * 255);
        data[ptr++] = Math.round(clamp01(pDetail) * 255);
      }
    }
  }

  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/**
 * MSFS-style 512x512 Multi-Channel Weather Map:
 * R: Organic cloud street & front coverage (broad banks + detached clusters)
 * G: Cloud type (0 = flat low stratocumulus shelves, 0.5 = cumulus, 1.0 = towering congestus)
 * B: Top anvil/spread & moisture
 * A: High-altitude wispy cirrus veil
 */
export function createWeatherMapTexture(size = 512): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);

  let ptr = 0;
  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;

      // Strong multi-scale domain warp creates sweeping cloud streets & curved fronts (never round blobs!)
      const wx =
        nx +
        0.11 * (tileableValueNoise2D(nx, ny, 2, 17) - 0.5) +
        0.045 * (tileableValueNoise2D(nx, ny, 5, 31) - 0.5);
      const wy =
        ny +
        0.11 * (tileableValueNoise2D(nx, ny, 2, 47) - 0.5) +
        0.045 * (tileableValueNoise2D(nx, ny, 5, 61) - 0.5);

      // Torus-preserving integer diagonal coordinates (100% seamless across UV wrap, zero seams!)
      const sx = wx + wy;
      const sy = wy - wx;

      const cov =
        0.46 * tileableValueNoise2D(sx, sy, 3, 101) +
        0.28 * tileableValueNoise2D(wx, wy, 7, 131) +
        0.16 * tileableValueNoise2D(wx, wy, 14, 163) +
        0.10 * tileableValueNoise2D(wx, wy, 28, 197);

      const coverage = clamp01(remap(cov, 0.22, 0.78, 0.0, 1.0));

      // Cloud type map: strong contrast between flat low cloud plains and towering castle-like spires
      const typeRaw =
        0.46 * tileableValueNoise2D(wx + 0.37, wy + 0.19, 3, 211) +
        0.34 * tileableValueNoise2D(wx + 0.37, wy + 0.19, 8, 241) +
        0.20 * tileableValueNoise2D(wx + 0.37, wy + 0.19, 17, 271);
      const typeNorm = clamp01(remap(typeRaw, 0.25, 0.74, 0.0, 1.0));
      const cloudType = clamp01(typeNorm * typeNorm * (3.0 - 2.0 * typeNorm));

      const spread = clamp01(
        0.60 * tileableValueNoise2D(sx, sy, 4, 313) +
          0.40 * tileableValueNoise2D(wx, wy, 10, 353),
      );

      const cirrus = clamp01(
        0.55 * tileableValueNoise2D(sx, sy, 4, 401) +
          0.30 * tileableValueNoise2D(sx, sy, 9, 431) +
          0.15 * tileableValueNoise2D(sx, sy, 18, 461),
      );

      data[ptr++] = Math.round(coverage * 255);
      data[ptr++] = Math.round(cloudType * 255);
      data[ptr++] = Math.round(spread * 255);
      data[ptr++] = Math.round(cirrus * 255);
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

export function createBlueNoiseTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const rng = mulberry32(424242);

  const raw = new Float32Array(size * size);
  for (let i = 0; i < raw.length; i++) {
    raw[i] = rng();
  }

  const filtered = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const sx = (x + dx + size) % size;
          const sy = (y + dy + size) % size;
          sum += raw[sy * size + sx];
        }
      }
      filtered[y * size + x] = raw[y * size + x] - sum / 9;
    }
  }

  const indices = Array.from({ length: size * size }, (_, i) => i);
  indices.sort((a, b) => filtered[a] - filtered[b]);

  const ranked = new Float32Array(size * size);
  for (let rank = 0; rank < indices.length; rank++) {
    ranked[indices[rank]] = rank / (indices.length - 1);
  }

  for (let i = 0; i < size * size; i++) {
    const v = Math.round(ranked[i] * 255);
    const v2 = Math.round(((ranked[i] + 0.61803398875) % 1.0) * 255);
    const v3 = Math.round(((ranked[i] + 0.38196601125) % 1.0) * 255);
    data[i * 4 + 0] = v;
    data[i * 4 + 1] = v2;
    data[i * 4 + 2] = v3;
    data[i * 4 + 3] = 255;
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a realistic 512x512 near-side Moon map with authentic lunar maria
 * (Imbrium, Procellarum, Serenitatis, Tranquillitatis, Crisium, Nubium, Humorum),
 * Tycho & Copernicus ejecta ray systems, and 400+ 3D-foreshortened impact craters.
 * R: Albedo, G: Surface Elevation (for crisp crater rim normals), B: Bright Ray Ejecta
 */
export function createMoonTexture(size = 512): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const rng = mulberry32(19690720);

  // Near-side lunar maria basins (x: -west/+east, y: -south/+north, radius, depth)
  const maria: Array<[number, number, number, number]> = [
    [-0.28, 0.44, 0.33, 0.92],  // Mare Imbrium
    [-0.56, 0.22, 0.40, 0.86],  // Oceanus Procellarum North
    [-0.47, -0.09, 0.33, 0.82], // Oceanus Procellarum South
    [0.21, 0.41, 0.25, 0.90],   // Mare Serenitatis
    [0.39, 0.14, 0.27, 0.88],   // Mare Tranquillitatis
    [0.60, -0.06, 0.21, 0.84],  // Mare Fecunditatis
    [0.41, -0.25, 0.16, 0.80],  // Mare Nectaris
    [0.66, 0.30, 0.145, 0.94],  // Mare Crisium (isolated oval)
    [-0.46, -0.36, 0.17, 0.80], // Mare Humorum
    [-0.20, -0.34, 0.22, 0.76], // Mare Nubium
    [-0.08, 0.65, 0.17, 0.72],  // Mare Frigoris
    [0.04, 0.17, 0.14, 0.78],   // Mare Vaporum
    [-0.24, -0.14, 0.14, 0.72], // Mare Cognitum
  ];

  const mariaVecs = maria.map(([x, y, rad, depth]) => {
    const z = Math.sqrt(Math.max(0.05, 1.0 - x * x - y * y));
    const len = Math.hypot(x, y, z);
    return { x: x / len, y: y / len, z: z / len, rad, depth };
  });

  // Highland ridge markers (Montes Apenninus & Montes Caucasus between Imbrium & Serenitatis)
  const apennineA = { x: -0.04, y: 0.22 };
  const apennineB = { x: 0.09, y: 0.48 };

  // 480 multi-scale 3D craters
  const craters: Array<{
    x: number;
    y: number;
    z: number;
    rad: number;
    minDot: number;
    depth: number;
    brightFloor: boolean;
    freshRim: number;
  }> = [];

  for (let i = 0; i < 480; i++) {
    let cx = 0;
    let cy = 0;
    let r2 = 2;
    while (r2 > 0.96) {
      cx = rng() * 2 - 1;
      cy = rng() * 2 - 1;
      r2 = cx * cx + cy * cy;
    }
    const cz = Math.sqrt(1 - r2);
    const tier = i < 28 ? 0 : i < 140 ? 1 : 2;
    const rad =
      tier === 0
        ? 0.048 + rng() * 0.042
        : tier === 1
          ? 0.020 + rng() * 0.026
          : 0.008 + rng() * 0.013;
    const depth = tier === 0 ? 0.52 : tier === 1 ? 0.44 : 0.34;
    const minDot = Math.cos(rad * 1.6);
    craters.push({
      x: cx,
      y: cy,
      z: cz,
      rad,
      minDot,
      depth,
      brightFloor: rng() > 0.82,
      freshRim: 0.55 + rng() * 0.75,
    });
  }

  // Prominent named bright ray craters: Tycho, Copernicus, Kepler, Aristarchus, Proclus
  const namedRays = [
    { x: -0.14, y: -0.64, rad: 0.042, rayStrength: 1.0, rayCount: 13, phase: 0.4 },
    { x: -0.31, y: 0.16, rad: 0.044, rayStrength: 0.88, rayCount: 11, phase: 1.7 },
    { x: -0.56, y: 0.13, rad: 0.024, rayStrength: 0.58, rayCount: 8, phase: 0.9 },
    { x: -0.63, y: 0.37, rad: 0.022, rayStrength: 0.70, rayCount: 7, phase: 2.3 },
    { x: 0.55, y: 0.28, rad: 0.016, rayStrength: 0.48, rayCount: 6, phase: 1.1 },
  ].map((c) => {
    const z = Math.sqrt(Math.max(0.05, 1 - c.x * c.x - c.y * c.y));
    const l = Math.hypot(c.x, c.y, z);
    return { ...c, x: c.x / l, y: c.y / l, z: z / l };
  });

  // Plato (dark-floored crater north of Mare Imbrium)
  const platoZ = Math.sqrt(1 - 0.14 * 0.14 - 0.77 * 0.77);
  const platoL = Math.hypot(-0.14, 0.77, platoZ);
  const plato = { x: -0.14 / platoL, y: 0.77 / platoL, z: platoZ / platoL, rad: 0.032 };

  let ptr = 0;
  for (let py = 0; py < size; py++) {
    const v = ((py + 0.5) / size) * 2 - 1;
    for (let px = 0; px < size; px++) {
      const u = ((px + 0.5) / size) * 2 - 1;
      const r2 = u * u + v * v;
      const z = r2 < 1.0 ? Math.sqrt(1.0 - r2) : 0.0;
      const len = Math.max(Math.hypot(u, v, z), 1e-4);
      const nx = u / len;
      const ny = v / len;
      const nz = z / len;

      // Multi-scale organic 3D lunar regolith & coastline noise
      const sx = nx * 0.45 + 0.5;
      const sy = ny * 0.45 + 0.5;
      const sz = nz * 0.45 + 0.5;
      const warp0 = tileableValueNoise3D(sx, sy, sz, 4, 7) - 0.5;
      const warp1 = tileableValueNoise3D(sx, sy, sz, 8, 17) - 0.5;
      const warp2 = tileableValueNoise3D(sx, sy, sz, 18, 41) - 0.5;
      const micro = tileableValueNoise3D(sx, sy, sz, 34, 73);
      const fine = tileableValueNoise3D(sx, sy, sz, 68, 97);

      // 1. Lunar Maria with organically feathered coastlines + internal basalt flow variation
      let mareMask = 0.0;
      for (let m = 0; m < mariaVecs.length; m++) {
        const b = mariaVecs[m];
        const dotP = Math.max(-1, Math.min(1, nx * b.x + ny * b.y + nz * b.z));
        const coastWarp = warp0 * 0.16 + warp1 * 0.09 + warp2 * 0.04;
        const angDist = Math.acos(dotP) + coastWarp;
        if (angDist < b.rad) {
          const t = 1 - angDist / b.rad;
          const smooth = t * t * (3 - 2 * t);
          mareMask = Math.max(mareMask, smooth * b.depth);
        }
      }

      // Montes Apenninus & Caucasus bright highland corridor separating Imbrium and Serenitatis
      const abx = apennineB.x - apennineA.x;
      const aby = apennineB.y - apennineA.y;
      const tSeg = clamp01(((nx - apennineA.x) * abx + (ny - apennineA.y) * aby) / (abx * abx + aby * aby));
      const dRidge = Math.hypot(nx - (apennineA.x + abx * tSeg), ny - (apennineA.y + aby * tSeg)) + warp1 * 0.035;
      const ridgeBoost = Math.exp(-Math.pow(dRidge / 0.075, 2)) * 0.65;
      mareMask = clamp01(mareMask * (1.0 - ridgeBoost));

      // Subtle basalt lava mottling inside maria + bright southern highland contrast
      const basaltFlow = (warp1 * 0.5 + 0.5) * 0.12 + (micro - 0.5) * 0.10;
      const highlandBias = clamp01(-ny * 0.35 + 0.25) * 0.08 * (1.0 - mareMask);
      let albedo = lerp(0.86 + highlandBias, 0.36 + basaltFlow, clamp01(mareMask * 1.12)) + ridgeBoost * 0.10;
      let height = 0.55 - mareMask * 0.20 + ridgeBoost * 0.14 + (micro - 0.5) * 0.08 + (fine - 0.5) * 0.04;
      let rays = 0.0;

      // 2. Impact crater bowls & bright ejecta rims (sharper & denser in highlands)
      const craterRetention = lerp(1.0, 0.32, mareMask);
      for (let c = 0; c < craters.length; c++) {
        const cr = craters[c];
        const dotP = nx * cr.x + ny * cr.y + nz * cr.z;
        if (dotP < cr.minDot) continue;
        const ang = Math.acos(Math.min(1, dotP));
        const q = ang / cr.rad;
        if (q < 1.55) {
          const bowl = q < 0.88 ? -(1 - (q / 0.88) * (q / 0.88)) : 0;
          const rim = Math.exp(-Math.pow((q - 0.98) / 0.18, 2)) * 0.72;
          const peak = cr.rad > 0.045 && q < 0.24 ? Math.exp(-Math.pow(q / 0.12, 2)) * 0.35 : 0;
          const deltaH = (bowl * 0.72 + rim + peak) * cr.depth * craterRetention;
          height += deltaH * 0.24;
          if (q > 0.82 && q < 1.30) {
            albedo += rim * 0.15 * cr.freshRim * craterRetention;
          } else if (cr.brightFloor && q < 0.78) {
            albedo += 0.09 * (1 - q / 0.78) * craterRetention;
          } else if (q < 0.75) {
            albedo -= 0.03 * (1 - q / 0.75) * craterRetention;
          }
        }
      }

      // 3. Named bright ray craters (Tycho, Copernicus, Kepler, Aristarchus, Proclus)
      for (let k = 0; k < namedRays.length; k++) {
        const nr = namedRays[k];
        const dotP = Math.max(-1, Math.min(1, nx * nr.x + ny * nr.y + nz * nr.z));
        const ang = Math.acos(dotP);
        const q = ang / nr.rad;
        if (q < 1.65) {
          const bowl = q < 0.85 ? -(1 - (q / 0.85) * (q / 0.85)) : 0;
          const rim = Math.exp(-Math.pow((q - 0.98) / 0.16, 2)) * 0.85;
          height += (bowl * 0.65 + rim) * 0.22;
          albedo += Math.exp(-q * q * 1.3) * 0.24 * nr.rayStrength;
        }
        if (ang < 0.82) {
          const dx = nx - nr.x;
          const dy = ny - nr.y;
          const theta = Math.atan2(dy, dx);
          const wispMod = 0.72 + 0.56 * micro;
          const streaks =
            0.52 * Math.pow(0.5 + 0.5 * Math.cos(theta * nr.rayCount + nr.phase + warp0 * 2.4 + warp1 * 1.1), 3.4) +
            0.34 * Math.pow(0.5 + 0.5 * Math.cos(theta * (nr.rayCount + 7) - nr.phase * 1.6 + warp2 * 2.8), 4.5) +
            0.14 * Math.pow(0.5 + 0.5 * Math.cos(theta * (nr.rayCount * 2 + 3) + nr.phase * 0.7 + warp1 * 3.5), 5.0);
          const falloff = Math.exp(-ang * 3.1) * (1 - Math.exp(-ang * 16));
          rays += streaks * wispMod * falloff * nr.rayStrength * 0.82;
        }
      }

      // 4. Plato dark floor
      const platoAng = Math.acos(Math.min(1, nx * plato.x + ny * plato.y + nz * plato.z));
      const pq = platoAng / plato.rad;
      if (pq < 1.35) {
        if (pq < 0.82) {
          albedo = lerp(albedo, 0.30, 0.86);
          height -= 0.10;
        } else {
          height += Math.exp(-Math.pow((pq - 0.96) / 0.15, 2)) * 0.16;
          albedo += 0.08;
        }
      }

      albedo = clamp01(albedo + rays * 0.34 + (micro - 0.5) * 0.07 + (fine - 0.5) * 0.04);
      height = clamp01(height);
      rays = clamp01(rays);

      data[ptr++] = Math.round(albedo * 255);
      data[ptr++] = Math.round(height * 255);
      data[ptr++] = Math.round(rays * 255);
      data[ptr++] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Loads an authentic photographic Full Moon image, centers & crops cleanly inside its
 * circular limb (preventing black border bleed), and computes calibrated albedo/elevation/ray
 * channels on a crisp power-of-two mipmapped DataTexture.
 */
export function loadPhotographicMoonTexture(
  url: string,
  onReady: (texture: THREE.DataTexture) => void,
): () => void {
  let cancelled = false;
  const img = new Image();
  img.decoding = 'async';

  img.onload = () => {
    if (cancelled || !img.width || !img.height) return;
    const w = img.width;
    const h = img.height;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(img, 0, 0, w, h);
    const src = ctx.getImageData(0, 0, w, h).data;

    // Exact measured Moon disc center & radius inside image_5e0d2d51.png (740x740)
    const cxPx = 0.49662 * w;
    const cyPx = 0.49527 * h;
    const radPx = 0.4540 * w;

    const sampleLum = (px: number, py: number): number => {
      const x0 = Math.max(0, Math.min(w - 2, Math.floor(px)));
      const y0 = Math.max(0, Math.min(h - 2, Math.floor(py)));
      const fx = px - x0;
      const fy = py - y0;

      const idx00 = (y0 * w + x0) * 4;
      const idx10 = (y0 * w + x0 + 1) * 4;
      const idx01 = ((y0 + 1) * w + x0) * 4;
      const idx11 = ((y0 + 1) * w + x0 + 1) * 4;

      const lumAt = (i: number) => (0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2]) / 255;
      const l0 = lerp(lumAt(idx00), lumAt(idx10), fx);
      const l1 = lerp(lumAt(idx01), lumAt(idx11), fx);
      return lerp(l0, l1, fy);
    };

    const outSize = 1024;
    const out = new Uint8Array(outSize * outSize * 4);
    let ptr = 0;

    for (let dstY = 0; dstY < outSize; dstY++) {
      // DataTexture row 0 maps to v = 0 (Moon south); flip Y relative to canvas top-down image
      const ny = ((dstY + 0.5) / outSize) * 2 - 1;
      for (let dstX = 0; dstX < outSize; dstX++) {
        const nx = ((dstX + 0.5) / outSize) * 2 - 1;
        const r = Math.hypot(nx, ny);
        const clampedR = r > 0.988 ? 0.988 : r;
        const scale = r > 1e-5 ? clampedR / r : 1.0;

        const sx = nx * scale;
        const sy = ny * scale;
        let lum = sampleLum(cxPx + sx * radPx, cyPx - sy * radPx);

        // Keep outer limb crisp and free of any dark edge sliver
        if (r > 0.92 && lum < 0.24) {
          const rimLift = lerp(0.24, 0.36, clamp01((r - 0.92) / 0.08));
          lum = Math.max(lum, rimLift);
        }

        const height = clamp01(0.28 + lum * 0.62);
        const rays = clamp01((lum - 0.58) / 0.42);

        out[ptr++] = Math.round(clamp01(lum) * 255);
        out[ptr++] = Math.round(height * 255);
        out[ptr++] = Math.round(rays * 255);
        out[ptr++] = 255;
      }
    }

    const texture = new THREE.DataTexture(
      out,
      outSize,
      outSize,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;

    if (!cancelled) {
      onReady(texture);
    } else {
      texture.dispose();
    }
  };

  img.src = url;
  return () => {
    cancelled = true;
  };
}
