import * as THREE from 'three';
import { FrigateUniforms } from './FrigateShip';

const CARRIER_CLOUD_VERTEX = /* glsl */ `
  uniform float uTime;

  attribute vec3 aPuffCenter;
  attribute float aPuffRadius;
  attribute float aPuffSeed;
  attribute float aPuffAlpha;

  varying vec3 vWorldPos;
  varying vec3 vNormalW;
  varying vec3 vLocalPos;
  varying float vPuffSeed;
  varying float vPuffAlpha;
  varying vec3 vSpherePos;

  void main() {
    vPuffSeed = aPuffSeed;
    vPuffAlpha = aPuffAlpha;
    vSpherePos = normalize(position - aPuffCenter);

    // Gentle billowing pulse on individual cumulus lobes as cloud carries ship forward
    vec3 dir = vSpherePos;
    float billow = sin(uTime * 0.85 + aPuffSeed * 19.3 + dir.z * 2.4) * 0.09
                 + cos(uTime * 1.15 + aPuffSeed * 11.7 + dir.x * 2.1) * 0.06;

    vec3 pos = aPuffCenter + (position - aPuffCenter) * (1.0 + billow);
    // Subtle wake drift backward for aft trail puffs
    float aftMask = 1.0 - smoothstep(-34.0, -6.0, aPuffCenter.z);
    pos.y += sin(uTime * 1.1 + aPuffCenter.z * 0.09) * (0.45 + aftMask * 0.9);

    vLocalPos = pos;
    vec4 wp = modelMatrix * vec4(pos, 1.0);
    vWorldPos = wp.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const CARRIER_CLOUD_FRAGMENT = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform float uSunsetWeight;
  uniform float uNightWeight;
  uniform vec3 uSunsetPrimary;
  uniform vec3 uSunsetSecondary;
  uniform vec3 uCameraPos;
  uniform sampler2D uCloudDepthTex;
  uniform vec2 uResolution;
  uniform float uCloudQuality;

  varying vec3 vWorldPos;
  varying vec3 vNormalW;
  varying vec3 vLocalPos;
  varying float vPuffSeed;
  varying float vPuffAlpha;
  varying vec3 vSpherePos;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);

    float n000 = hash31(i);
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }

  float fbmScaled(vec3 p) {
    if (uCloudQuality < 0.5) {
      return noise3(p);
    }
    float v = 0.0;
    float a = 0.56;
    v += a * noise3(p);
    p = p * 2.13 + vec3(17.1, 9.4, 23.7);
    a *= 0.48;
    v += a * noise3(p);
    if (uCloudQuality >= 1.5) {
      p = p * 2.13 + vec3(17.1, 9.4, 23.7);
      a *= 0.48;
      v += a * noise3(p);
    } else {
      v *= 1.18;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(uCameraPos - vWorldPos);

    // Grazing silhouette fade removes any polygonal edges completely
    float facing = abs(dot(N, V));
    float edgeSoft = pow(clamp(facing, 0.0, 1.0), 1.65);

    // Flowing FBM turbulence streaming backward (-Z) as the cloud carries the ship forward
    vec3 flowCoord = vLocalPos * 0.145 + vec3(vPuffSeed * 11.3, 0.0, uTime * 0.85);
    float n = fbmScaled(flowCoord);
    float fine = uCloudQuality >= 0.5
      ? noise3(vLocalPos * 0.38 + vec3(0.0, 0.0, uTime * 1.45))
      : n;

    // Eroded wispy cumulus density
    float density = smoothstep(0.18, 0.72, edgeSoft * 0.92 + (n * 0.72 + fine * 0.28 - 0.42) * 0.68);
    float alpha = density * vPuffAlpha;
    if (alpha < 0.015) discard;

    // Height and celestial multi-scattering shading matching surrounding sky clouds
    float h = clamp((vLocalPos.y + 13.5) / 16.5, 0.0, 1.0);
    vec3 activeLight = normalize(mix(uSunDir, uMoonDir, uNightWeight));
    float ndl = dot(N, activeLight) * 0.5 + 0.5;
    float sunAlign = clamp(dot(-V, activeLight) * 0.5 + 0.5, 0.0, 1.0);

    // Day cumulus colors
    vec3 dayShadow = vec3(0.38, 0.53, 0.78);
    vec3 dayLit = vec3(1.22, 1.20, 1.15);
    vec3 dayCol = mix(dayShadow, dayLit, clamp(0.22 + 0.55 * h + 0.35 * ndl, 0.0, 1.0));

    // Sunset colors
    vec3 pMax = max(uSunsetPrimary, vec3(0.01));
    vec3 sunTint = uSunsetPrimary / max(max(pMax.x, pMax.y), max(pMax.z, 1.0));
    vec3 secTint = uSunsetSecondary / max(max(uSunsetSecondary.x, uSunsetSecondary.y), max(uSunsetSecondary.z, 1.0));
    vec3 sunsetShadow = mix(vec3(0.16, 0.17, 0.36), secTint * 0.58, h * 0.65);
    vec3 sunsetLit = mix(secTint * 1.15, sunTint * 1.45, smoothstep(0.25, 0.85, sunAlign));
    vec3 sunsetCol = mix(sunsetShadow, sunsetLit, clamp(0.18 + 0.52 * h + 0.38 * ndl, 0.0, 1.0));

    // August Night moonlit silver-indigo cumulus
    vec3 nightShadow = vec3(0.014, 0.032, 0.088);
    vec3 nightLit = vec3(0.32, 0.50, 0.84);
    vec3 nightCol = mix(nightShadow, nightLit, clamp(0.15 + 0.60 * h + 0.30 * ndl, 0.0, 1.0));

    vec3 cloudCol = mix(dayCol, sunsetCol, uSunsetWeight);
    cloudCol = mix(cloudCol, nightCol, uNightWeight);

    // Warm golden ship-lantern bounce illuminating the cloud crests directly beneath hull & stern
    float dStern = length(vLocalPos - vec3(0.0, 6.0, -28.0));
    float dWaist = length(vLocalPos - vec3(0.0, 5.0, 2.0));
    float lanternGlow = (exp(-dStern * 0.075) * 0.85 + exp(-dWaist * 0.085) * 0.65)
                      * (0.15 + 0.45 * uSunsetWeight + 0.95 * uNightWeight);
    cloudCol += vec3(1.0, 0.64, 0.24) * lanternGlow * 0.48;

    // Silver-white powder crest highlight along upper foam
    cloudCol += vec3(0.12, 0.14, 0.16) * (1.0 - uNightWeight * 0.8) * smoothstep(0.55, 0.95, h) * n;

    // Volumetric occlusion if a nearer real cloud peak sits between camera and carrier cloud
    vec4 cloudSample = texture2D(uCloudDepthTex, gl_FragCoord.xy / max(uResolution, vec2(1.0)));
    float cloudDist = cloudSample.a * 5000.0;
    float shipDist = length(vWorldPos - uCameraPos);
    float frontCloud = 1.0 - smoothstep(shipDist - 24.0, shipDist + 14.0, cloudDist);

    vec3 finalCol = mix(cloudCol, cloudSample.rgb, clamp(frontCloud * 0.85, 0.0, 0.85));
    float finalAlpha = alpha * (1.0 - frontCloud * 0.65);

    gl_FragColor = vec4(finalCol, clamp(finalAlpha, 0.0, 0.86));
  }
`;

interface PuffSpec {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  alpha: number;
  seed: number;
}

export class CarrierCloud {
  public readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;

  constructor(uniforms: FrigateUniforms) {
    const puffs: PuffSpec[] = [];

    // 1. Main billowing cloud cushion supporting the keel & hull centerline
    for (let i = 0; i < 11; i++) {
      const z = -34 + i * 7.5;
      const bowTaper = 1.0 - Math.max(0, (z - 22) / 30) * 0.45;
      puffs.push({
        x: Math.sin(i * 1.9) * 2.5,
        y: -5.2 + Math.cos(i * 1.4) * 1.0,
        z,
        rx: 13.5 * bowTaper,
        ry: 6.8,
        rz: 11.0,
        alpha: 0.78,
        seed: 0.1 + i * 0.13,
      });
    }

    // 2. Port & Starboard foam crests hugging the waterline flanks
    for (let i = 0; i < 9; i++) {
      const z = -28 + i * 7.8;
      const beam = z > 18 ? 7.5 : z < -18 ? 9.5 : 12.2;
      for (const side of [-1, 1]) {
        puffs.push({
          x: side * (beam + (i % 2) * 2.2),
          y: -2.4 + Math.sin(i * 2.1 + side) * 1.2,
          z: z + side * 1.5,
          rx: 9.2,
          ry: 5.4,
          rz: 9.5,
          alpha: 0.64,
          seed: 0.37 + i * 0.19 + (side > 0 ? 0.5 : 0),
        });
      }
    }

    // 3. Forward surging bow wave crest pushed ahead of the stem
    for (const [bx, by, bz, brx, bry, brz, ba] of [
      [0, -1.5, 38, 9.5, 5.2, 8.8, 0.62],
      [-5.5, -1.8, 34, 7.8, 4.6, 7.8, 0.54],
      [5.5, -1.8, 34, 7.8, 4.6, 7.8, 0.54],
    ] as Array<[number, number, number, number, number, number, number]>) {
      puffs.push({
        x: bx,
        y: by,
        z: bz,
        rx: brx,
        ry: bry,
        rz: brz,
        alpha: ba,
        seed: 0.81 + bx * 0.07,
      });
    }

    // 4. Sweeping billowing cumulus wake streaming aft behind the stern
    for (let i = 0; i < 8; i++) {
      const z = -38 - i * 6.8;
      const spread = 4.0 + i * 2.2;
      const fade = 1.0 - i / 8.8;
      for (const side of [-1, 1]) {
        puffs.push({
          x: side * spread * 0.55,
          y: -4.2 - i * 0.35,
          z,
          rx: 8.5 + i * 1.1,
          ry: 5.2 * (0.7 + 0.3 * fade),
          rz: 9.8,
          alpha: 0.58 * fade,
          seed: 0.52 + i * 0.23 + (side > 0 ? 0.4 : 0),
        });
      }
    }

    // Merge all puff ellipsoids into one draw call
    const baseSphere = new THREE.SphereGeometry(1, 16, 12);
    const basePos = baseSphere.attributes.position;
    const baseNorm = baseSphere.attributes.normal;
    const baseIdx = baseSphere.index!;

    const vertCount = basePos.count;
    const totalVerts = puffs.length * vertCount;
    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const centers = new Float32Array(totalVerts * 3);
    const radii = new Float32Array(totalVerts);
    const seeds = new Float32Array(totalVerts);
    const alphas = new Float32Array(totalVerts);
    const indices: number[] = [];

    for (let pIdx = 0; pIdx < puffs.length; pIdx++) {
      const p = puffs[pIdx];
      const vOff = pIdx * vertCount;

      for (let v = 0; v < vertCount; v++) {
        const dst = vOff + v;
        const sx = basePos.getX(v);
        const sy = basePos.getY(v);
        const sz = basePos.getZ(v);

        positions[dst * 3 + 0] = p.x + sx * p.rx;
        positions[dst * 3 + 1] = p.y + sy * p.ry;
        positions[dst * 3 + 2] = p.z + sz * p.rz;

        const nx = baseNorm.getX(v) / p.rx;
        const ny = baseNorm.getY(v) / p.ry;
        const nz = baseNorm.getZ(v) / p.rz;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        normals[dst * 3 + 0] = nx / nLen;
        normals[dst * 3 + 1] = ny / nLen;
        normals[dst * 3 + 2] = nz / nLen;

        centers[dst * 3 + 0] = p.x;
        centers[dst * 3 + 1] = p.y;
        centers[dst * 3 + 2] = p.z;

        radii[dst] = p.ry;
        seeds[dst] = p.seed;
        alphas[dst] = p.alpha;
      }

      for (let k = 0; k < baseIdx.count; k++) {
        indices.push(vOff + baseIdx.getX(k));
      }
    }

    baseSphere.dispose();

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setIndex(indices);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    this.geometry.setAttribute('aPuffCenter', new THREE.BufferAttribute(centers, 3));
    this.geometry.setAttribute('aPuffRadius', new THREE.BufferAttribute(radii, 1));
    this.geometry.setAttribute('aPuffSeed', new THREE.BufferAttribute(seeds, 1));
    this.geometry.setAttribute('aPuffAlpha', new THREE.BufferAttribute(alphas, 1));

    this.material = new THREE.ShaderMaterial({
      uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
      vertexShader: CARRIER_CLOUD_VERTEX,
      fragmentShader: CARRIER_CLOUD_FRAGMENT,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.FrontSide,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
