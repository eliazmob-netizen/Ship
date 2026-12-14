import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { CarrierCloud } from './CarrierCloud';
import {
  attachCustomSailData,
  classifyCustomMaterialSlot,
  ShipMaterialKind,
} from './sailAnimation';
import { createShipTextures, ShipTextureBundle } from './shipTextures';
import { BuiltinShipId, ResolvedShipQuality } from './types';

export interface FrigateUniforms {
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uMoonDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Vector3 };
  uSunsetWeight: { value: number };
  uNightWeight: { value: number };
  uSunsetPrimary: { value: THREE.Vector3 };
  uSunsetSecondary: { value: THREE.Vector3 };
  uCameraPos: { value: THREE.Vector3 };
  uCloudDepthTex: { value: THREE.Texture };
  uResolution: { value: THREE.Vector2 };
  uCloudQuality: { value: number };
}

function pushTri(
  positions: number[],
  normals: number[],
  colors: number[],
  uvs: number[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  ca: THREE.Color,
  cb: THREE.Color,
  cc: THREE.Color,
  ua: [number, number],
  ub: [number, number],
  uc: [number, number],
) {
  const e1 = new THREE.Vector3().subVectors(b, a);
  const e2 = new THREE.Vector3().subVectors(c, a);
  const n = new THREE.Vector3().crossVectors(e1, e2).normalize();
  if (n.lengthSq() < 1e-6) n.set(0, 1, 0);

  positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  normals.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
  colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
}

interface HullStation {
  z: number;
  keelY: number;
  halfBeam: number;
  bulgeBeam: number;
  deckY: number;
  railY: number;
}

function buildLoftedHullGeometry(
  stations: HullStation[],
  palette: {
    waterlineHex: number;
    lowerOakHex: number;
    gunStripeHex: number;
    upperTrimHex: number;
    railHex: number;
    deckHex: number;
  },
): THREE.BufferGeometry {
  const profileT = [0.0, 0.18, 0.42, 0.66, 0.84, 1.0];
  const waterlineCol = new THREE.Color(palette.waterlineHex);
  const lowerOakCol = new THREE.Color(palette.lowerOakHex);
  const gunStripeCol = new THREE.Color(palette.gunStripeHex);
  const upperTrimCol = new THREE.Color(palette.upperTrimHex);
  const railCol = new THREE.Color(palette.railHex);

  const evalRing = (
    st: HullStation,
    side: number,
  ): Array<{ p: THREE.Vector3; col: THREE.Color; v: number }> =>
    profileT.map((t) => {
      let x = 0;
      let y = 0;
      let col = waterlineCol;

      if (t <= 0.18) {
        const q = t / 0.18;
        x = side * st.bulgeBeam * 0.38 * q;
        y = THREE.MathUtils.lerp(st.keelY, st.keelY + 1.9, q);
        col = waterlineCol;
      } else if (t <= 0.42) {
        const q = (t - 0.18) / 0.24;
        x = side * THREE.MathUtils.lerp(st.bulgeBeam * 0.38, st.bulgeBeam * 0.94, q);
        y = THREE.MathUtils.lerp(st.keelY + 1.9, st.deckY * 0.44, q);
        col = lowerOakCol;
      } else if (t <= 0.66) {
        const q = (t - 0.42) / 0.24;
        x =
          side *
          THREE.MathUtils.lerp(
            st.bulgeBeam * 0.94,
            st.bulgeBeam,
            Math.sin(q * Math.PI * 0.5),
          );
        y = THREE.MathUtils.lerp(st.deckY * 0.44, st.deckY * 0.80, q);
        col = gunStripeCol;
      } else if (t <= 0.84) {
        const q = (t - 0.66) / 0.18;
        x = side * THREE.MathUtils.lerp(st.bulgeBeam, st.halfBeam, q);
        y = THREE.MathUtils.lerp(st.deckY * 0.80, st.deckY, q);
        col = upperTrimCol;
      } else {
        const q = (t - 0.84) / 0.16;
        x = side * st.halfBeam * (1.0 - q * 0.04);
        y = THREE.MathUtils.lerp(st.deckY, st.railY, q);
        col = railCol;
      }

      return { p: new THREE.Vector3(x, y, st.z), col, v: t * 2.2 };
    });

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];

  for (const side of [1, -1]) {
    for (let s = 0; s < stations.length - 1; s++) {
      const r0 = evalRing(stations[s], side);
      const r1 = evalRing(stations[s + 1], side);
      const u0 = s * 0.85;
      const u1 = (s + 1) * 0.85;
      for (let k = 0; k < profileT.length - 1; k++) {
        const p00 = r0[k];
        const p01 = r0[k + 1];
        const p10 = r1[k];
        const p11 = r1[k + 1];
        if (side > 0) {
          pushTri(
            positions,
            normals,
            colors,
            uvs,
            p00.p,
            p10.p,
            p11.p,
            p00.col,
            p10.col,
            p11.col,
            [u0, p00.v],
            [u1, p10.v],
            [u1, p11.v],
          );
          pushTri(
            positions,
            normals,
            colors,
            uvs,
            p00.p,
            p11.p,
            p01.p,
            p00.col,
            p11.col,
            p01.col,
            [u0, p00.v],
            [u1, p11.v],
            [u0, p01.v],
          );
        } else {
          pushTri(
            positions,
            normals,
            colors,
            uvs,
            p00.p,
            p11.p,
            p10.p,
            p00.col,
            p11.col,
            p10.col,
            [u0, p00.v],
            [u1, p11.v],
            [u1, p10.v],
          );
          pushTri(
            positions,
            normals,
            colors,
            uvs,
            p00.p,
            p01.p,
            p11.p,
            p00.col,
            p01.col,
            p11.col,
            [u0, p00.v],
            [u0, p01.v],
            [u1, p11.v],
          );
        }
      }
    }
  }

  // Stern transom cap
  const transomL = evalRing(stations[0], -1);
  const transomR = evalRing(stations[0], 1);
  const transomCol = new THREE.Color(palette.lowerOakHex);
  for (let k = 0; k < profileT.length - 1; k++) {
    pushTri(
      positions,
      normals,
      colors,
      uvs,
      transomL[k].p,
      transomR[k].p,
      transomR[k + 1].p,
      transomCol,
      transomCol,
      transomCol,
      [0, k * 0.3],
      [1, k * 0.3],
      [1, (k + 1) * 0.3],
    );
    pushTri(
      positions,
      normals,
      colors,
      uvs,
      transomL[k].p,
      transomR[k + 1].p,
      transomL[k + 1].p,
      transomCol,
      transomCol,
      transomCol,
      [0, k * 0.3],
      [1, (k + 1) * 0.3],
      [0, (k + 1) * 0.3],
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function buildPlankedDeckGeometry(
  stations: HullStation[],
  deckHex: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const deckCol = new THREE.Color(0xffffff).lerp(new THREE.Color(deckHex), 0.25);

  for (let s = 0; s < stations.length - 1; s++) {
    const a = stations[s];
    const b = stations[s + 1];
    const pL0 = new THREE.Vector3(-a.halfBeam * 0.96, a.deckY, a.z);
    const pR0 = new THREE.Vector3(a.halfBeam * 0.96, a.deckY, a.z);
    const pL1 = new THREE.Vector3(-b.halfBeam * 0.96, b.deckY, b.z);
    const pR1 = new THREE.Vector3(b.halfBeam * 0.96, b.deckY, b.z);
    pushTri(
      positions,
      normals,
      colors,
      uvs,
      pL0,
      pR0,
      pR1,
      deckCol,
      deckCol,
      deckCol,
      [0, s * 0.45],
      [1.0, s * 0.45],
      [1.0, (s + 1) * 0.45],
    );
    pushTri(
      positions,
      normals,
      colors,
      uvs,
      pL0,
      pR1,
      pL1,
      deckCol,
      deckCol,
      deckCol,
      [0, s * 0.45],
      [1.0, (s + 1) * 0.45],
      [0, (s + 1) * 0.45],
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function buildSquareSailGeometry(
  topWidth: number,
  bottomWidth: number,
  height: number,
  belly: number,
): THREE.BufferGeometry {
  const segX = 18;
  const segY = 14;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= segY; iy++) {
    const v = iy / segY;
    const waistTaper = 1.0 - 0.035 * Math.sin(v * Math.PI);
    const w = THREE.MathUtils.lerp(bottomWidth, topWidth, v) * waistTaper;
    const archCurve = Math.sin(v * Math.PI);
    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const x = (u - 0.5) * w;
      // Authentic arched sail foot ("roach") lifting softly across the middle
      const roach = Math.sin(u * Math.PI) * (1.0 - v) * height * 0.085;
      const y = (v - 1.0) * height + roach;
      const zBelly = Math.sin(u * Math.PI) * archCurve * belly;
      positions.push(x, y, zBelly);

      // Subtle weathered canvas shading near clews, bolt-ropes, and yard head
      const seamAO = 0.84 + 0.16 * Math.sin(u * Math.PI) * (0.35 + 0.65 * Math.sin(v * Math.PI));
      colors.push(seamAO, seamAO * 0.985, seamAO * 0.955);
      uvs.push(u, v);
    }
  }

  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iy * (segX + 1) + ix;
      const b = a + 1;
      const c = a + (segX + 1);
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function buildTriangularJibGeometry(
  pTop: THREE.Vector3,
  pFwd: THREE.Vector3,
  pAft: THREE.Vector3,
  belly = 1.6,
): THREE.BufferGeometry {
  const seg = 10;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= seg; i++) {
    const u = i / seg;
    for (let j = 0; j <= seg - i; j++) {
      const v = j / seg;
      const w = 1.0 - u - v;
      const pt = new THREE.Vector3()
        .addScaledVector(pTop, w)
        .addScaledVector(pFwd, u)
        .addScaledVector(pAft, v);
      const centerWeight =
        Math.sin(Math.min(1, u + v) * Math.PI) *
        Math.sin(Math.min(1, w + u) * Math.PI);
      pt.x += centerWeight * belly;
      positions.push(pt.x, pt.y, pt.z);
      const ao = 0.85 + 0.15 * centerWeight;
      colors.push(ao, ao * 0.985, ao * 0.955);
      uvs.push(u, w);
    }
  }

  let rowStart = 0;
  for (let i = 0; i < seg; i++) {
    const rowLen = seg - i + 1;
    const nextRowStart = rowStart + rowLen;
    for (let j = 0; j < seg - i; j++) {
      const a = rowStart + j;
      const b = a + 1;
      const cIdx = nextRowStart + j;
      indices.push(a, b, cIdx);
      if (j < seg - i - 1) {
        const d = cIdx + 1;
        indices.push(b, d, cIdx);
      }
    }
    rowStart = nextRowStart;
  }

  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();

  // Ensure front-face normals always align with the windward belly direction
  const normAttr = geo.attributes.normal;
  if (normAttr && normAttr.count > 0) {
    const sampleIdx = Math.floor(normAttr.count * 0.4);
    if (normAttr.getX(sampleIdx) * belly < 0) {
      for (let t = 0; t + 2 < indices.length; t += 3) {
        const tmp = indices[t + 1];
        indices[t + 1] = indices[t + 2];
        indices[t + 2] = tmp;
      }
      geo.setIndex(indices);
      geo.computeVertexNormals();
    }
  }
  return geo;
}

function buildFlagGeometry(length: number, height: number): THREE.BufferGeometry {
  const segX = 10;
  const segY = 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= segY; iy++) {
    const v = iy / segY;
    const y = (v - 0.5) * height;
    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const z = -u * length;
      const yTaper = y * (1.0 - u * 0.45);
      positions.push(0, yTaper, z);
      uvs.push(u, v);
    }
  }

  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iy * (segX + 1) + ix;
      const b = a + 1;
      const c = a + (segX + 1);
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

export class FrigateShip {
  public readonly scene = new THREE.Scene();
  public readonly root = new THREE.Group();
  public readonly uniforms: FrigateUniforms;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly textures: ShipTextureBundle;
  private readonly carrierCloud: CarrierCloud;
  private readonly modelHolder = new THREE.Group();
  private readonly frigateGroup = new THREE.Group();
  private readonly galleonGroup = new THREE.Group();
  private customGroup: THREE.Group | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private customDisposables: Array<{ dispose: () => void }> = [];
  private builtinDisposables: Array<{ dispose: () => void }> = [];

  // Realistic 4-light HDR atmospheric & ship-lantern rig
  private readonly dirLight = new THREE.DirectionalLight(0xfff4e0, 3.2);
  private readonly bounceFillLight = new THREE.DirectionalLight(0x96bdf7, 1.05);
  private readonly hemiLight = new THREE.HemisphereLight(0x8dbdff, 0x3b4d68, 1.35);
  private readonly sternLanternLight = new THREE.PointLight(0xffa63d, 38.0, 48.0, 1.6);
  private readonly deckLanternLight = new THREE.PointLight(0xffb44c, 32.0, 44.0, 1.6);

  // Live sky/cloud PMREM environment reflections for PBR wood, brass & sails
  private readonly pmremGen: THREE.PMREMGenerator;
  private readonly envCanvas: HTMLCanvasElement;
  private readonly envCtx: CanvasRenderingContext2D;
  private readonly envSourceTex: THREE.CanvasTexture;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private lastEnvUpdate = -10;
  private lastEnvSunset = -1;
  private lastEnvNight = -1;
  private lastEnvPrimaryR = -1;
  private qualityTier: ResolvedShipQuality = 'medium';
  private maxAniso = 4;
  private envUpdateInterval = 0.6;
  private activeLanternLights = 2;
  private builtinBumpMaterials: Array<{ mat: THREE.MeshStandardMaterial; baseBump: number }> = [];

  constructor(
    cloudDepthTex: THREE.Texture,
    width: number,
    height: number,
    renderer: THREE.WebGLRenderer,
  ) {
    this.renderer = renderer;
    this.textures = createShipTextures();
    this.pmremGen = new THREE.PMREMGenerator(renderer);
    this.pmremGen.compileEquirectangularShader();

    this.envCanvas = document.createElement('canvas');
    this.envCanvas.width = 128;
    this.envCanvas.height = 64;
    this.envCtx = this.envCanvas.getContext('2d')!;
    this.envSourceTex = new THREE.CanvasTexture(this.envCanvas);
    this.envSourceTex.colorSpace = THREE.SRGBColorSpace;
    this.envSourceTex.mapping = THREE.EquirectangularReflectionMapping;

    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uMoonDir: { value: new THREE.Vector3(0, 0.3, -1) },
      uSunColor: { value: new THREE.Vector3(20, 19, 18) },
      uSunsetWeight: { value: 0 },
      uNightWeight: { value: 0 },
      uSunsetPrimary: { value: new THREE.Vector3(1.4, 0.7, 0.4) },
      uSunsetSecondary: { value: new THREE.Vector3(1.1, 0.5, 0.8) },
      uCameraPos: { value: new THREE.Vector3() },
      uCloudDepthTex: { value: cloudDepthTex },
      uResolution: { value: new THREE.Vector2(width, height) },
      uCloudQuality: { value: 1.0 },
    };

    // Scene lighting rig
    this.scene.add(this.hemiLight);
    this.scene.add(this.dirLight);
    this.scene.add(this.bounceFillLight);
    this.sternLanternLight.position.set(0, 13.5, -29.0);
    this.deckLanternLight.position.set(0, 14.0, 2.0);
    this.modelHolder.add(this.sternLanternLight);
    this.modelHolder.add(this.deckLanternLight);

    // Build both realistic built-in ships
    this.buildFrigatePreset();
    this.buildGalleonPreset();

    this.galleonGroup.visible = false;
    this.frigateGroup.frustumCulled = false;
    this.galleonGroup.frustumCulled = false;
    this.modelHolder.frustumCulled = false;
    this.modelHolder.add(this.frigateGroup);
    this.modelHolder.add(this.galleonGroup);

    // Carrier cumulus cradle beneath hull & trailing behind stern
    this.carrierCloud = new CarrierCloud(this.uniforms);
    this.root.add(this.carrierCloud.mesh);

    this.root.add(this.modelHolder);
    this.root.frustumCulled = false;
    this.scene.add(this.root);

    this.refreshEnvironmentMap(true);
  }

  private injectMaterialHooks(
    mat: THREE.Material,
    kind: ShipMaterialKind,
    localScale = 1.0,
  ): void {
    const uniforms = this.uniforms;
    const isTransparent = mat.transparent === true;
    const isLitMat = !(mat as THREE.MeshBasicMaterial).isMeshBasicMaterial;
    const isSail = kind === 'sail' || kind === 'custom-sail';
    const isFlag = kind === 'flag' || kind === 'custom-flag';
    const isCustomAnimated = kind === 'custom-sail' || kind === 'custom-flag';

    const prevKey = mat.customProgramCacheKey?.bind(mat);
    mat.customProgramCacheKey = () =>
      (prevKey ? prevKey() + '|' : '') +
      `aether-ship-${kind}-${isTransparent ? 'tr' : 'op'}-${isLitMat ? 'lit' : 'basic'}-v4`;

    const prevOnBeforeCompile = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      if (prevOnBeforeCompile) {
        prevOnBeforeCompile.call(mat, shader, renderer);
      }

      shader.uniforms.uCloudDepthTex = uniforms.uCloudDepthTex;
      shader.uniforms.uResolution = uniforms.uResolution;
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uSunDir = uniforms.uSunDir;
      shader.uniforms.uMoonDir = uniforms.uMoonDir;
      shader.uniforms.uNightWeight = uniforms.uNightWeight;
      shader.uniforms.uSunsetWeight = uniforms.uSunsetWeight;
      shader.uniforms.uSunsetPrimary = uniforms.uSunsetPrimary;
      shader.uniforms.uCameraPos = uniforms.uCameraPos;
      shader.uniforms.uAetherLocalScale = { value: localScale };

      if (!shader.vertexShader.includes('vShipCamDist')) {
        let beginNormalInject = '#include <beginnormal_vertex>';
        let beginVertInject = '#include <begin_vertex>';

        if (kind === 'sail') {
          if (isLitMat) {
            beginNormalInject = `#include <beginnormal_vertex>
            float aetherNTopPin = 1.0 - smoothstep(0.76, 1.0, uv.y);
            float aetherNSidePin = 0.30 + 0.70 * sin(uv.x * 3.14159265);
            float aetherNMask = aetherNTopPin * aetherNSidePin;
            float aetherNWaveX = cos(uTime * 2.25 - uv.x * 5.2 + uv.y * 3.1 + position.y * 0.09) * 0.13;
            float aetherNWaveY = sin(uTime * 3.40 + uv.x * 8.4 - uv.y * 2.6) * 0.08;
            objectNormal = normalize(objectNormal + vec3(aetherNWaveX * aetherNMask, aetherNWaveY * aetherNMask, 0.0));`;
          }
          beginVertInject = `#include <begin_vertex>
          float aetherTopPin = 1.0 - smoothstep(0.76, 1.0, uv.y);
          float aetherSidePin = 0.30 + 0.70 * sin(uv.x * 3.14159265);
          float aetherMask = aetherTopPin * aetherSidePin;
          float aetherGust = sin(uTime * 0.92 + position.y * 0.08 + position.z * 0.05) * 0.55 + 0.45;
          float aetherWave = sin(uTime * 2.25 - uv.x * 5.2 + uv.y * 3.1 + position.y * 0.09) * 0.55
                           + cos(uTime * 3.40 + uv.x * 8.4 - uv.y * 2.6) * 0.24;
          float aetherPush = aetherMask * (0.45 + aetherGust * 0.65 + aetherWave);
          transformed += normal * aetherPush;
          transformed.y += (1.0 - uv.y) * aetherSidePin * (0.14 + aetherGust * 0.24 + aetherWave * 0.12);`;
        } else if (kind === 'flag') {
          beginVertInject = `#include <begin_vertex>
          float aetherTip = uv.x;
          float aetherFlutter = sin(uTime * 3.6 - aetherTip * 6.2 + position.y * 0.2) * 1.15
                              + sin(uTime * 5.8 - aetherTip * 10.5) * 0.35;
          transformed.x += aetherTip * aetherTip * aetherFlutter;
          transformed.y += cos(uTime * 2.5 - aetherTip * 4.4) * aetherTip * aetherTip * 0.36;`;
        } else if (kind === 'custom-sail') {
          const pushDir = isLitMat ? 'normal' : 'vec3(0.0, 0.0, 1.0)';
          if (isLitMat) {
            beginNormalInject = `#include <beginnormal_vertex>
            float aetherNWeight = aAetherSailData.x;
            float aetherNSeed = aAetherSailData.y;
            float aetherNScale = max(uAetherLocalScale, 0.0001);
            vec3 aetherNP = position * aetherNScale;
            float aetherNWx = cos(uTime * 2.20 - aetherNP.x * 0.28 + aetherNP.y * 0.19 + aetherNSeed * 2.3) * 0.12;
            float aetherNWy = sin(uTime * 3.25 + aetherNP.z * 0.24 - aetherNP.x * 0.34) * 0.08;
            objectNormal = normalize(objectNormal + vec3(aetherNWx * aetherNWeight, aetherNWy * aetherNWeight, 0.0));`;
          }
          beginVertInject = `#include <begin_vertex>
          float aetherWeight = aAetherSailData.x;
          float aetherSeed = aAetherSailData.y;
          float aetherScale = max(uAetherLocalScale, 0.0001);
          vec3 aetherP = position * aetherScale;
          float aetherGust = sin(uTime * 0.95 + aetherSeed + aetherP.y * 0.06) * 0.55 + 0.45;
          float aetherWave = sin(uTime * 2.20 - aetherP.x * 0.28 + aetherP.y * 0.19 + aetherSeed * 2.3) * 0.52
                           + cos(uTime * 3.25 + aetherP.z * 0.24 - aetherP.x * 0.34) * 0.22;
          float aetherPush = aetherWeight * (0.38 + aetherGust * 0.62 + aetherWave) / aetherScale;
          transformed += ${pushDir} * aetherPush;
          transformed.y += aetherWeight * (0.12 + aetherGust * 0.22) / aetherScale;`;
        } else if (kind === 'custom-flag') {
          const flagDir = isLitMat ? 'normal' : 'vec3(1.0, 0.0, 0.0)';
          beginVertInject = `#include <begin_vertex>
          float aetherTip = aAetherSailData.x;
          float aetherSeed = aAetherSailData.y;
          float aetherScale = max(uAetherLocalScale, 0.0001);
          vec3 aetherP = position * aetherScale;
          float aetherFlutter = sin(uTime * 3.6 + aetherSeed - aetherP.z * 0.45 - aetherP.x * 0.35) * 0.88
                              + sin(uTime * 5.7 + aetherSeed * 1.7 - aetherP.z * 0.85) * 0.30;
          transformed += ${flagDir} * (aetherTip * aetherFlutter / aetherScale);
          transformed.y += aetherTip * cos(uTime * 2.5 - aetherP.z * 0.4) * (0.30 / aetherScale);`;
        }

        const customAttrPars = isCustomAnimated
          ? `\n            attribute vec2 aAetherSailData;`
          : '';

        let vertShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform float uTime;
            uniform float uAetherLocalScale;
            varying float vShipCamDist;
            varying vec3 vAetherWorldPos;${customAttrPars}`,
          )
          .replace('#include <begin_vertex>', beginVertInject)
          .replace(
            '#include <project_vertex>',
            `#include <project_vertex>
            vShipCamDist = length(mvPosition.xyz);
            vAetherWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
          );

        if (isLitMat && (isSail || isFlag)) {
          vertShader = vertShader.replace(
            '#include <beginnormal_vertex>',
            beginNormalInject,
          );
        }

        shader.vertexShader = vertShader;
      }

      if (!shader.fragmentShader.includes('aetherCloudSample')) {
        let fragShader = shader.fragmentShader.replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uCloudDepthTex;
          uniform vec2 uResolution;
          uniform vec3 uSunDir;
          uniform vec3 uMoonDir;
          uniform float uNightWeight;
          uniform float uSunsetWeight;
          uniform vec3 uSunsetPrimary;
          uniform vec3 uCameraPos;
          varying float vShipCamDist;
          varying vec3 vAetherWorldPos;`,
        );

        if (isSail && isLitMat && fragShader.includes('#include <lights_fragment_end>')) {
          fragShader = fragShader.replace(
            '#include <lights_fragment_end>',
            `#include <lights_fragment_end>
            vec3 aetherV = normalize(uCameraPos - vAetherWorldPos);
            float aetherBackSun = pow(max(dot(-aetherV, uSunDir), 0.0), 2.4) * (1.0 - uNightWeight);
            float aetherBackMoon = pow(max(dot(-aetherV, uMoonDir), 0.0), 2.4) * uNightWeight;
            vec3 aetherSunHue = mix(vec3(1.0, 0.94, 0.85), clamp(uSunsetPrimary, 0.0, 2.2), uSunsetWeight);
            vec3 aetherTrans = aetherSunHue * aetherBackSun * 0.55 + vec3(0.58, 0.78, 1.0) * aetherBackMoon * 0.38;
            reflectedLight.directDiffuse += diffuseColor.rgb * aetherTrans;`,
          );
        }

        const veilSnippet = isTransparent
          ? `vec4 aetherCloudSample = texture2D(uCloudDepthTex, gl_FragCoord.xy / max(uResolution, vec2(1.0)));
          float aetherCloudDist = aetherCloudSample.a * 5000.0;
          float aetherVeil = 1.0 - smoothstep(vShipCamDist - 24.0, vShipCamDist + 16.0, aetherCloudDist);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, aetherCloudSample.rgb, clamp(aetherVeil * 0.35, 0.0, 0.35));
          gl_FragColor.a *= (1.0 - clamp(aetherVeil * 0.85, 0.0, 0.85));
          #include <dithering_fragment>`
          : `vec4 aetherCloudSample = texture2D(uCloudDepthTex, gl_FragCoord.xy / max(uResolution, vec2(1.0)));
          float aetherCloudDist = aetherCloudSample.a * 5000.0;
          float aetherVeil = 1.0 - smoothstep(vShipCamDist - 24.0, vShipCamDist + 16.0, aetherCloudDist);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, aetherCloudSample.rgb, clamp(aetherVeil, 0.0, 0.94));
          #include <dithering_fragment>`;

        fragShader = fragShader.replace('#include <dithering_fragment>', veilSnippet);

        shader.fragmentShader = fragShader;
      }
    };
    mat.needsUpdate = true;
  }

  private buildShipPresetInto(
    targetGroup: THREE.Group,
    config: {
      isGalleon: boolean;
      stations: HullStation[];
      palette: {
        waterlineHex: number;
        lowerOakHex: number;
        gunStripeHex: number;
        upperTrimHex: number;
        railHex: number;
        deckHex: number;
      };
      cannonRows: number;
      cannonPerSide: number;
      mastConfigs: Array<{
        z: number;
        baseY: number;
        height: number;
        rad: number;
        scale: number;
      }>;
      sailTint: number;
      flagMap: THREE.Texture;
      hasSpritsail: boolean;
    },
  ): void {
    const hullMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      bumpMap: this.textures.woodBump,
      bumpScale: 0.24,
      roughnessMap: this.textures.woodRoughness,
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    this.injectMaterialHooks(hullMat, 'standard');

    const deckMat = new THREE.MeshStandardMaterial({
      map: this.textures.deckMap,
      bumpMap: this.textures.deckBump,
      bumpScale: 0.19,
      roughnessMap: this.textures.deckRoughness,
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.03,
      side: THREE.DoubleSide,
    });
    this.injectMaterialHooks(deckMat, 'standard');

    const timberMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      bumpMap: this.textures.woodBump,
      bumpScale: 0.16,
      roughnessMap: this.textures.woodRoughness,
      color: config.isGalleon ? 0x623b23 : 0x734b2f,
      roughness: 0.80,
      metalness: 0.05,
    });
    this.injectMaterialHooks(timberMat, 'standard');

    const mastMat = new THREE.MeshStandardMaterial({
      map: this.textures.mastMap,
      bumpMap: this.textures.mastBump,
      bumpScale: 0.22,
      color: config.isGalleon ? 0xc29c74 : 0xd0ac84,
      roughness: 0.72,
      metalness: 0.04,
    });
    this.injectMaterialHooks(mastMat, 'standard');

    const brassMat = new THREE.MeshStandardMaterial({
      map: this.textures.brassMap,
      bumpMap: this.textures.brassBump,
      bumpScale: 0.06,
      roughnessMap: this.textures.brassRoughness,
      color: 0xe6bb64,
      roughness: 0.34,
      metalness: 0.88,
    });
    this.injectMaterialHooks(brassMat, 'standard');

    const ironMat = new THREE.MeshStandardMaterial({
      map: this.textures.ironMap,
      bumpMap: this.textures.ironBump,
      bumpScale: 0.14,
      color: 0x68707a,
      roughness: 0.52,
      metalness: 0.80,
    });
    this.injectMaterialHooks(ironMat, 'standard');

    const sailMat = new THREE.MeshStandardMaterial({
      map: config.isGalleon ? this.textures.galleonSailMap : this.textures.sailMap,
      bumpMap: this.textures.sailBump,
      bumpScale: 0.12,
      roughnessMap: this.textures.sailRoughness,
      vertexColors: true,
      color: config.sailTint,
      roughness: 0.86,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    this.injectMaterialHooks(sailMat, 'sail');

    const windowMat = new THREE.MeshStandardMaterial({
      map: this.textures.cabinWindowMap,
      emissiveMap: this.textures.cabinWindowMap,
      emissive: new THREE.Color(0xffb44a),
      emissiveIntensity: 1.9,
      roughness: 0.22,
      metalness: 0.18,
      side: THREE.DoubleSide,
    });
    this.injectMaterialHooks(windowMat, 'standard');

    const lanternMat = new THREE.MeshStandardMaterial({
      color: 0xffe08a,
      emissive: new THREE.Color(0xff9d2e),
      emissiveIntensity: 3.4,
      roughness: 0.2,
    });
    this.injectMaterialHooks(lanternMat, 'standard');

    const flagMat = new THREE.MeshStandardMaterial({
      map: config.flagMap,
      bumpMap: this.textures.sailBump,
      bumpScale: 0.05,
      roughness: 0.78,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    this.injectMaterialHooks(flagMat, 'flag');

    this.builtinBumpMaterials.push(
      { mat: hullMat, baseBump: 0.24 },
      { mat: deckMat, baseBump: 0.19 },
      { mat: timberMat, baseBump: 0.16 },
      { mat: mastMat, baseBump: 0.22 },
      { mat: brassMat, baseBump: 0.06 },
      { mat: ironMat, baseBump: 0.14 },
      { mat: sailMat, baseBump: 0.12 },
      { mat: flagMat, baseBump: 0.05 },
    );

    this.builtinDisposables.push(
      hullMat,
      deckMat,
      timberMat,
      mastMat,
      brassMat,
      ironMat,
      sailMat,
      windowMat,
      lanternMat,
      flagMat,
    );

    // 1. Sculpted timber hull & dedicated planked teak deck
    const hullGeo = buildLoftedHullGeometry(config.stations, config.palette);
    const deckGeo = buildPlankedDeckGeometry(config.stations, config.palette.deckHex);
    this.builtinDisposables.push(hullGeo, deckGeo);
    const hullMesh = new THREE.Mesh(hullGeo, hullMat);
    hullMesh.frustumCulled = false;
    targetGroup.add(hullMesh);

    const deckMesh = new THREE.Mesh(deckGeo, deckMat);
    deckMesh.frustumCulled = false;
    targetGroup.add(deckMesh);

    // 2. Keel bar, cutwater stem & rudder at stern
    const keelGeo = new THREE.BoxGeometry(0.95, 1.8, 66);
    this.builtinDisposables.push(keelGeo);
    const keel = new THREE.Mesh(keelGeo, timberMat);
    keel.position.set(0, -3.7, -1);
    keel.frustumCulled = false;
    targetGroup.add(keel);

    const rudderGeo = new THREE.BoxGeometry(0.55, 6.4, 3.2);
    this.builtinDisposables.push(rudderGeo);
    const rudder = new THREE.Mesh(rudderGeo, timberMat);
    rudder.position.set(0, 1.5, -34.8);
    rudder.frustumCulled = false;
    targetGroup.add(rudder);

    // 3. Carved Bowsprit, Figurehead & Anchor
    const bowspritGeo = new THREE.CylinderGeometry(0.32, 0.66, 24, 10);
    this.builtinDisposables.push(bowspritGeo);
    const bowsprit = new THREE.Mesh(bowspritGeo, mastMat);
    bowsprit.position.set(0, config.isGalleon ? 16.4 : 15.2, 41.2);
    bowsprit.rotation.x = Math.PI * 0.37;
    bowsprit.frustumCulled = false;
    targetGroup.add(bowsprit);

    const figureheadGeo = new THREE.ConeGeometry(0.95, 4.4, 7);
    this.builtinDisposables.push(figureheadGeo);
    const figurehead = new THREE.Mesh(figureheadGeo, brassMat);
    figurehead.position.set(0, 10.6, 36.2);
    figurehead.rotation.x = Math.PI * 0.35;
    figurehead.frustumCulled = false;
    targetGroup.add(figurehead);

    if (config.hasSpritsail) {
      const spritYardGeo = new THREE.CylinderGeometry(0.22, 0.28, 13.5, 8);
      const spritSailGeo = buildSquareSailGeometry(12.2, 13.2, 7.6, 2.2);
      this.builtinDisposables.push(spritYardGeo, spritSailGeo);
      const sy = new THREE.Mesh(spritYardGeo, mastMat);
      sy.position.set(0, 15.8, 43.0);
      sy.rotation.z = Math.PI * 0.5;
      sy.frustumCulled = false;
      targetGroup.add(sy);
      const ss = new THREE.Mesh(spritSailGeo, sailMat);
      ss.position.set(0, 15.6, 43.2);
      ss.rotation.x = 0.22;
      ss.frustumCulled = false;
      targetGroup.add(ss);
    }

    // 3b. Bow Headrails, Dolphin-Striker Spar & Twin Cathead Anchors
    const headrailGeo = new THREE.BoxGeometry(0.28, 0.36, 9.2);
    const strikerGeo = new THREE.CylinderGeometry(0.14, 0.22, 4.2, 6);
    const catheadGeo = new THREE.BoxGeometry(2.6, 0.48, 0.55);
    const anchorRingGeo = new THREE.TorusGeometry(0.55, 0.14, 6, 12);
    const anchorShankGeo = new THREE.CylinderGeometry(0.11, 0.15, 2.5, 6);
    const anchorFlukeGeo = new THREE.TorusGeometry(0.92, 0.14, 6, 10, Math.PI * 0.9);
    this.builtinDisposables.push(
      headrailGeo,
      strikerGeo,
      catheadGeo,
      anchorRingGeo,
      anchorShankGeo,
      anchorFlukeGeo,
    );

    const dolphinStriker = new THREE.Mesh(strikerGeo, timberMat);
    dolphinStriker.position.set(0, 14.5, 43.2);
    dolphinStriker.rotation.x = 0.25;
    dolphinStriker.frustumCulled = false;
    targetGroup.add(dolphinStriker);

    for (const s of [-1, 1]) {
      const hr = new THREE.Mesh(headrailGeo, brassMat);
      hr.position.set(s * 1.45, 11.9, 34.4);
      hr.rotation.y = s * -0.26;
      hr.rotation.x = -0.22;
      hr.frustumCulled = false;
      targetGroup.add(hr);

      const cat = new THREE.Mesh(catheadGeo, timberMat);
      cat.position.set(s * 5.0, 11.4, 24.5);
      cat.rotation.y = s * -0.35;
      cat.frustumCulled = false;
      targetGroup.add(cat);

      const ax = s * 5.85;
      const ay = 9.3;
      const az = 24.8;
      const aShank = new THREE.Mesh(anchorShankGeo, ironMat);
      aShank.position.set(ax, ay, az);
      aShank.frustumCulled = false;
      targetGroup.add(aShank);

      const aRing = new THREE.Mesh(anchorRingGeo, ironMat);
      aRing.position.set(ax, ay + 1.35, az);
      aRing.rotation.y = Math.PI * 0.5;
      aRing.frustumCulled = false;
      targetGroup.add(aRing);

      const aFluke = new THREE.Mesh(anchorFlukeGeo, ironMat);
      aFluke.position.set(ax, ay - 0.5, az);
      aFluke.rotation.z = -Math.PI * 0.95;
      aFluke.rotation.y = Math.PI * 0.5;
      aFluke.frustumCulled = false;
      targetGroup.add(aFluke);
    }

    // 4. Deck Companionway Cabin, Twin Cargo Hatch Gratings, Capstan, Helm Wheel & Longboat
    const cabinGeo = new THREE.BoxGeometry(6.8, 3.2, 9.5);
    const boatHullGeo = new THREE.CylinderGeometry(1.5, 1.0, 7.8, 8, 1, false, 0, Math.PI);
    const hatchFrameGeo = new THREE.BoxGeometry(4.4, 0.65, 5.2);
    const hatchGrateGeo = new THREE.BoxGeometry(3.8, 0.72, 4.6);
    const capstanGeo = new THREE.CylinderGeometry(0.68, 0.95, 1.85, 8);
    const helmRimGeo = new THREE.TorusGeometry(1.05, 0.11, 6, 16);
    const helmStandGeo = new THREE.BoxGeometry(0.95, 1.75, 0.75);
    this.builtinDisposables.push(
      cabinGeo,
      boatHullGeo,
      hatchFrameGeo,
      hatchGrateGeo,
      capstanGeo,
      helmRimGeo,
      helmStandGeo,
    );

    const deckCabin = new THREE.Mesh(cabinGeo, timberMat);
    deckCabin.position.set(0, config.isGalleon ? 12.6 : 10.6, -24.5);
    deckCabin.frustumCulled = false;
    targetGroup.add(deckCabin);

    const longboat = new THREE.Mesh(boatHullGeo, timberMat);
    longboat.rotation.z = Math.PI * 0.5;
    longboat.rotation.y = Math.PI * 0.5;
    longboat.position.set(0, 9.3, 4.0);
    longboat.frustumCulled = false;
    targetGroup.add(longboat);

    for (const hz of [10.8, -8.5]) {
      const hFrame = new THREE.Mesh(hatchFrameGeo, timberMat);
      hFrame.position.set(0, 8.95, hz);
      hFrame.frustumCulled = false;
      targetGroup.add(hFrame);
      const hGrate = new THREE.Mesh(hatchGrateGeo, ironMat);
      hGrate.position.set(0, 8.98, hz);
      hGrate.frustumCulled = false;
      targetGroup.add(hGrate);
    }

    const capstan = new THREE.Mesh(capstanGeo, timberMat);
    capstan.position.set(0, 9.75, -13.5);
    capstan.frustumCulled = false;
    targetGroup.add(capstan);

    const helmY = config.isGalleon ? 15.2 : 12.4;
    const helmStand = new THREE.Mesh(helmStandGeo, timberMat);
    helmStand.position.set(0, helmY, -25.8);
    helmStand.frustumCulled = false;
    targetGroup.add(helmStand);

    const helmWheel = new THREE.Mesh(helmRimGeo, brassMat);
    helmWheel.position.set(0, helmY + 0.85, -25.2);
    helmWheel.frustumCulled = false;
    targetGroup.add(helmWheel);

    // 5. Ornate Stern Gallery Windows, Port/Starboard Quarter-Galleries & Gilded Trim
    const sternBaseY = config.isGalleon ? 12.5 : 10.8;
    const sternWinGeo = new THREE.BoxGeometry(config.isGalleon ? 7.8 : 6.6, 2.5, 0.7);
    const qGalleryGeo = new THREE.BoxGeometry(1.15, 2.6, 5.2);
    const qGalleryWinGeo = new THREE.BoxGeometry(1.25, 1.55, 3.8);
    const qGalleryDomeGeo = new THREE.ConeGeometry(1.1, 1.6, 6);
    this.builtinDisposables.push(
      sternWinGeo,
      qGalleryGeo,
      qGalleryWinGeo,
      qGalleryDomeGeo,
    );

    const sternWin = new THREE.Mesh(sternWinGeo, windowMat);
    sternWin.position.set(0, sternBaseY, -34.0);
    sternWin.frustumCulled = false;
    targetGroup.add(sternWin);

    for (const s of [-1, 1]) {
      const qx = s * (config.isGalleon ? 5.25 : 4.75);
      const qz = -31.2;
      const qBody = new THREE.Mesh(qGalleryGeo, timberMat);
      qBody.position.set(qx, sternBaseY, qz);
      qBody.rotation.y = s * 0.24;
      qBody.frustumCulled = false;
      targetGroup.add(qBody);

      const qWin = new THREE.Mesh(qGalleryWinGeo, windowMat);
      qWin.position.set(qx + s * 0.08, sternBaseY + 0.1, qz);
      qWin.rotation.y = s * 0.24;
      qWin.frustumCulled = false;
      targetGroup.add(qWin);

      const qDome = new THREE.Mesh(qGalleryDomeGeo, brassMat);
      qDome.position.set(qx, sternBaseY + 1.9, qz);
      qDome.frustumCulled = false;
      targetGroup.add(qDome);
    }

    if (config.isGalleon) {
      const upperSternWinGeo = new THREE.BoxGeometry(6.2, 2.0, 0.7);
      const balconyGeo = new THREE.BoxGeometry(8.8, 0.65, 1.6);
      this.builtinDisposables.push(upperSternWinGeo, balconyGeo);
      const upperWin = new THREE.Mesh(upperSternWinGeo, windowMat);
      upperWin.position.set(0, 15.6, -33.7);
      upperWin.frustumCulled = false;
      targetGroup.add(upperWin);

      const balcony = new THREE.Mesh(balconyGeo, brassMat);
      balcony.position.set(0, 10.8, -34.2);
      balcony.frustumCulled = false;
      targetGroup.add(balcony);
    }

    const lanternGeo = new THREE.OctahedronGeometry(0.68, 1);
    const lanternCapGeo = new THREE.ConeGeometry(0.75, 0.7, 6);
    this.builtinDisposables.push(lanternGeo, lanternCapGeo);

    const topSternY = config.isGalleon ? 18.2 : 14.8;
    const lanternPositions: Array<[number, number, number]> = [
      [0, topSternY + 0.5, -34.4],
      [-2.9, topSternY, -34.1],
      [2.9, topSternY, -34.1],
      [0, 11.4, 15.0],
      [0, 10.8, -2.5],
      [0, config.isGalleon ? 15.0 : 12.4, -20.5],
    ];
    for (const [lx, ly, lz] of lanternPositions) {
      const l = new THREE.Mesh(lanternGeo, lanternMat);
      l.position.set(lx, ly, lz);
      l.frustumCulled = false;
      targetGroup.add(l);
      const cap = new THREE.Mesh(lanternCapGeo, brassMat);
      cap.position.set(lx, ly + 0.72, lz);
      cap.frustumCulled = false;
      targetGroup.add(cap);
    }

    // 6. Broadside Brass & Iron Cannons
    const cannonGeo = new THREE.CylinderGeometry(0.21, 0.31, 2.15, 8);
    const portGeo = new THREE.BoxGeometry(0.35, 0.95, 1.05);
    this.builtinDisposables.push(cannonGeo, portGeo);

    for (let row = 0; row < config.cannonRows; row++) {
      const rowYOffset = row * 2.15;
      for (let i = 0; i < config.cannonPerSide; i++) {
        const z = -16.5 + i * (32.0 / Math.max(config.cannonPerSide - 1, 1));
        const y = 5.9 + rowYOffset + Math.abs(z) * 0.025;
        const beam = z > 10 ? 7.1 : z < -10 ? 7.5 : 9.15;
        for (const s of [-1, 1]) {
          const port = new THREE.Mesh(portGeo, ironMat);
          port.position.set(s * (beam - 0.15), y, z);
          port.frustumCulled = false;
          targetGroup.add(port);

          const cannon = new THREE.Mesh(
            cannonGeo,
            row === 0 ? ironMat : brassMat,
          );
          cannon.position.set(s * (beam + 0.55), y, z);
          cannon.rotation.z = s * Math.PI * 0.5;
          cannon.frustumCulled = false;
          targetGroup.add(cannon);
        }
      }
    }

    // 7. Three Tall Masts, Fighting Tops, Yards, Sails, Pennants & Ratline Ladders
    const riggingPts: number[] = [];
    const addRope = (a: THREE.Vector3, b: THREE.Vector3) => {
      riggingPts.push(a.x, a.y, a.z, b.x, b.y, b.z);
    };

    for (let mIdx = 0; mIdx < config.mastConfigs.length; mIdx++) {
      const mc = config.mastConfigs[mIdx];
      const mastGeo = new THREE.CylinderGeometry(
        mc.rad * 0.32,
        mc.rad,
        mc.height,
        10,
      );
      this.builtinDisposables.push(mastGeo);
      const mast = new THREE.Mesh(mastGeo, mastMat);
      mast.position.set(0, mc.baseY + mc.height * 0.5, mc.z);
      mast.rotation.x = -0.025;
      mast.frustumCulled = false;
      targetGroup.add(mast);

      const topY = mc.baseY + mc.height * 0.44;
      const topZ = mc.z - mc.height * 0.44 * 0.025;
      const topGeo = new THREE.CylinderGeometry(
        2.2 * mc.scale,
        1.5 * mc.scale,
        0.58,
        10,
      );
      const topRailGeo = new THREE.TorusGeometry(2.15 * mc.scale, 0.09, 5, 12);
      const crossTreeGeo = new THREE.BoxGeometry(3.2 * mc.scale, 0.24, 0.34);
      this.builtinDisposables.push(topGeo, topRailGeo, crossTreeGeo);

      const topMesh = new THREE.Mesh(topGeo, timberMat);
      topMesh.position.set(0, topY, topZ);
      topMesh.frustumCulled = false;
      targetGroup.add(topMesh);

      const topRail = new THREE.Mesh(topRailGeo, timberMat);
      topRail.position.set(0, topY + 0.65, topZ);
      topRail.rotation.x = Math.PI * 0.5;
      topRail.frustumCulled = false;
      targetGroup.add(topRail);

      const crossY = mc.baseY + mc.height * 0.72;
      const crossZ = mc.z - mc.height * 0.72 * 0.025;
      const crossTree = new THREE.Mesh(crossTreeGeo, timberMat);
      crossTree.position.set(0, crossY, crossZ);
      crossTree.frustumCulled = false;
      targetGroup.add(crossTree);

      const tiers = [
        {
          frac: 0.42,
          width: 22.8 * mc.scale,
          sailH: 12.2 * mc.scale,
          belly: 3.3 * mc.scale,
        },
        {
          frac: 0.70,
          width: 18.0 * mc.scale,
          sailH: 11.2 * mc.scale,
          belly: 2.7 * mc.scale,
        },
        {
          frac: 0.92,
          width: 12.6 * mc.scale,
          sailH: 8.6 * mc.scale,
          belly: 2.0 * mc.scale,
        },
      ];

      for (const tier of tiers) {
        const yYard = mc.baseY + mc.height * tier.frac;
        const zYard = mc.z - mc.height * tier.frac * 0.025;

        const yardGeo = new THREE.CylinderGeometry(
          0.20 * mc.scale,
          0.28 * mc.scale,
          tier.width,
          8,
        );
        this.builtinDisposables.push(yardGeo);
        const yard = new THREE.Mesh(yardGeo, mastMat);
        yard.position.set(0, yYard, zYard);
        yard.rotation.z = Math.PI * 0.5;
        yard.rotation.y = 0.08;
        yard.frustumCulled = false;
        targetGroup.add(yard);

        const sailGeo = buildSquareSailGeometry(
          tier.width * 0.92,
          tier.width * 1.03,
          tier.sailH,
          tier.belly,
        );
        this.builtinDisposables.push(sailGeo);
        const sail = new THREE.Mesh(sailGeo, sailMat);
        sail.position.set(0, yYard - 0.15, zYard + 0.35);
        sail.rotation.y = 0.08;
        sail.frustumCulled = false;
        targetGroup.add(sail);

        addRope(
          new THREE.Vector3(-tier.width * 0.46, yYard, zYard),
          new THREE.Vector3(0, yYard + tier.sailH * 0.42, zYard),
        );
        addRope(
          new THREE.Vector3(tier.width * 0.46, yYard, zYard),
          new THREE.Vector3(0, yYard + tier.sailH * 0.42, zYard),
        );
      }

      // Masthead Pennant
      const flagGeo = buildFlagGeometry(7.8 * mc.scale, 1.45 * mc.scale);
      this.builtinDisposables.push(flagGeo);
      const flag = new THREE.Mesh(flagGeo, flagMat);
      flag.position.set(0, mc.baseY + mc.height + 0.25, mc.z - mc.height * 0.025);
      flag.frustumCulled = false;
      targetGroup.add(flag);

      // Shrouds + horizontal ratline ladder rungs
      const deckBeam = mIdx === 0 ? 6.6 : mIdx === 1 ? 8.3 : 6.4;
      const deckRailY = mIdx === 2 && config.isGalleon ? 13.2 : 10.6;
      const shroudBottomsL: THREE.Vector3[] = [];
      const shroudBottomsR: THREE.Vector3[] = [];
      const shroudTopL = new THREE.Vector3(-0.75, topY, topZ);
      const shroudTopR = new THREE.Vector3(0.75, topY, topZ);

      for (let s = 0; s < 4; s++) {
        const zDeck = mc.z - 2.6 + s * 1.75;
        const bL = new THREE.Vector3(-deckBeam, deckRailY, zDeck);
        const bR = new THREE.Vector3(deckBeam, deckRailY, zDeck);
        shroudBottomsL.push(bL);
        shroudBottomsR.push(bR);
        addRope(bL, shroudTopL);
        addRope(bR, shroudTopR);
      }

      // Horizontal ratlines up the shroud ladders
      for (let r = 1; r <= 7; r++) {
        const t = r / 8;
        const l0 = new THREE.Vector3().lerpVectors(shroudBottomsL[0], shroudTopL, t);
        const l1 = new THREE.Vector3().lerpVectors(shroudBottomsL[3], shroudTopL, t);
        addRope(l0, l1);
        const r0 = new THREE.Vector3().lerpVectors(shroudBottomsR[0], shroudTopR, t);
        const r1 = new THREE.Vector3().lerpVectors(shroudBottomsR[3], shroudTopR, t);
        addRope(r0, r1);
      }
    }

    // 8. Triangular Fore Jibs & Aft Spanker
    const jibs: Array<[THREE.Vector3, THREE.Vector3, THREE.Vector3]> = [
      [
        new THREE.Vector3(0, 42.5, 15.5),
        new THREE.Vector3(0, 19.8, 50.0),
        new THREE.Vector3(0, 15.4, 30.5),
      ],
      [
        new THREE.Vector3(0, 35.5, 15.7),
        new THREE.Vector3(0, 17.2, 43.0),
        new THREE.Vector3(0, 14.0, 25.2),
      ],
      [
        new THREE.Vector3(0, 28.0, 16.0),
        new THREE.Vector3(0, 14.6, 37.0),
        new THREE.Vector3(0, 12.8, 22.0),
      ],
    ];
    for (const [a, b, c] of jibs) {
      const jibGeo = buildTriangularJibGeometry(a, b, c, 1.5);
      this.builtinDisposables.push(jibGeo);
      const jib = new THREE.Mesh(jibGeo, sailMat);
      jib.frustumCulled = false;
      targetGroup.add(jib);
      addRope(a, b);
    }

    const spankerGeo = buildTriangularJibGeometry(
      new THREE.Vector3(0, config.isGalleon ? 35.0 : 32.5, -21.2),
      new THREE.Vector3(0, config.isGalleon ? 16.5 : 14.8, -37.2),
      new THREE.Vector3(0, config.isGalleon ? 16.0 : 14.4, -21.0),
      1.85,
    );
    this.builtinDisposables.push(spankerGeo);
    const spanker = new THREE.Mesh(spankerGeo, sailMat);
    spanker.frustumCulled = false;
    targetGroup.add(spanker);

    // Forestays, backstays & bowsprit bobstay
    addRope(new THREE.Vector3(0, 44.5, 15.4), new THREE.Vector3(0, 54.0, -2.5));
    addRope(new THREE.Vector3(0, 54.0, -2.5), new THREE.Vector3(0, 43.0, -21.5));
    addRope(new THREE.Vector3(0, 19.8, 50.0), new THREE.Vector3(0, 10.0, 33.5));
    addRope(new THREE.Vector3(0, 19.8, 50.0), new THREE.Vector3(0, 12.6, 43.2));
    addRope(new THREE.Vector3(0, 12.6, 43.2), new THREE.Vector3(0, 8.2, 34.0));

    // Stern Ensign
    const ensignGeo = buildFlagGeometry(6.8, 2.7);
    this.builtinDisposables.push(ensignGeo);
    const ensign = new THREE.Mesh(ensignGeo, flagMat);
    ensign.position.set(0, config.isGalleon ? 19.0 : 15.8, -34.4);
    ensign.frustumCulled = false;
    targetGroup.add(ensign);

    const rigGeo = new THREE.BufferGeometry();
    rigGeo.setAttribute('position', new THREE.Float32BufferAttribute(riggingPts, 3));
    const rigMat = new THREE.LineBasicMaterial({ color: 0x2c2017 });
    this.builtinDisposables.push(rigGeo, rigMat);
    const rigging = new THREE.LineSegments(rigGeo, rigMat);
    rigging.frustumCulled = false;
    targetGroup.add(rigging);
  }

  private buildFrigatePreset(): void {
    this.buildShipPresetInto(this.frigateGroup, {
      isGalleon: false,
      stations: [
        { z: -34.0, keelY: 1.5, halfBeam: 4.4, bulgeBeam: 5.2, deckY: 12.2, railY: 14.4 },
        { z: -27.5, keelY: -1.6, halfBeam: 6.4, bulgeBeam: 7.4, deckY: 11.4, railY: 13.4 },
        { z: -18.0, keelY: -3.2, halfBeam: 7.8, bulgeBeam: 8.8, deckY: 9.6, railY: 11.4 },
        { z: -6.0, keelY: -3.5, halfBeam: 8.4, bulgeBeam: 9.5, deckY: 8.6, railY: 10.3 },
        { z: 7.5, keelY: -3.3, halfBeam: 8.2, bulgeBeam: 9.3, deckY: 8.8, railY: 10.5 },
        { z: 18.5, keelY: -2.4, halfBeam: 6.6, bulgeBeam: 7.5, deckY: 9.8, railY: 11.6 },
        { z: 27.5, keelY: -0.6, halfBeam: 3.4, bulgeBeam: 4.2, deckY: 10.8, railY: 12.4 },
        { z: 35.0, keelY: 4.5, halfBeam: 0.25, bulgeBeam: 0.35, deckY: 11.8, railY: 13.0 },
      ],
      palette: {
        waterlineHex: 0x3b281c,
        lowerOakHex: 0x62412b,
        gunStripeHex: 0x8d6336,
        upperTrimHex: 0xd0a04c,
        railHex: 0x704a30,
        deckHex: 0x9c7852,
      },
      cannonRows: 1,
      cannonPerSide: 9,
      mastConfigs: [
        { z: 16.5, baseY: 9.2, height: 39.0, rad: 0.72, scale: 0.86 },
        { z: -1.5, baseY: 8.6, height: 47.0, rad: 0.86, scale: 1.0 },
        { z: -20.5, baseY: 11.2, height: 34.0, rad: 0.62, scale: 0.72 },
      ],
      sailTint: 0xfbf4e6,
      flagMap: this.textures.flagFrigateMap,
      hasSpritsail: false,
    });
  }

  private buildGalleonPreset(): void {
    this.buildShipPresetInto(this.galleonGroup, {
      isGalleon: true,
      stations: [
        { z: -34.0, keelY: 1.8, halfBeam: 4.8, bulgeBeam: 5.8, deckY: 16.2, railY: 18.8 },
        { z: -27.0, keelY: -1.6, halfBeam: 6.8, bulgeBeam: 8.0, deckY: 14.6, railY: 17.0 },
        { z: -18.0, keelY: -3.4, halfBeam: 8.2, bulgeBeam: 9.5, deckY: 11.4, railY: 13.4 },
        { z: -6.0, keelY: -3.7, halfBeam: 8.9, bulgeBeam: 10.3, deckY: 8.9, railY: 10.8 },
        { z: 8.0, keelY: -3.5, halfBeam: 8.7, bulgeBeam: 10.0, deckY: 9.2, railY: 11.2 },
        { z: 19.0, keelY: -2.4, halfBeam: 7.0, bulgeBeam: 8.0, deckY: 11.8, railY: 13.8 },
        { z: 28.0, keelY: -0.5, halfBeam: 3.8, bulgeBeam: 4.7, deckY: 12.8, railY: 14.6 },
        { z: 35.5, keelY: 4.8, halfBeam: 0.30, bulgeBeam: 0.42, deckY: 13.5, railY: 14.9 },
      ],
      palette: {
        waterlineHex: 0x332118,
        lowerOakHex: 0x523121,
        gunStripeHex: 0x8b2c2a,
        upperTrimHex: 0xdcb056,
        railHex: 0x623925,
        deckHex: 0x8f6b47,
      },
      cannonRows: 2,
      cannonPerSide: 10,
      mastConfigs: [
        { z: 17.0, baseY: 10.6, height: 41.0, rad: 0.78, scale: 0.90 },
        { z: -1.5, baseY: 8.9, height: 50.0, rad: 0.92, scale: 1.06 },
        { z: -20.8, baseY: 14.0, height: 35.5, rad: 0.66, scale: 0.78 },
      ],
      sailTint: 0xf7e7ce,
      flagMap: this.textures.flagGalleonMap,
      hasSpritsail: true,
    });
  }

  public setBuiltinPreset(id: BuiltinShipId): void {
    this.clearCustomModel();
    this.frigateGroup.visible = id === 'frigate';
    this.galleonGroup.visible = id === 'galleon';
  }

  public setModelTransform(scale: number, yawDeg: number): void {
    const clamped = THREE.MathUtils.clamp(scale, 0.3, 3.0);
    this.modelHolder.scale.setScalar(clamped);
    this.modelHolder.rotation.y = THREE.MathUtils.degToRad(yawDeg);
    this.carrierCloud.mesh.scale.setScalar(
      THREE.MathUtils.clamp(clamped, 0.45, 2.4),
    );
  }

  public setShipQuality(quality: ResolvedShipQuality, maxHardwareAniso: number): void {
    this.qualityTier = quality;
    const hwMax = Math.max(1, maxHardwareAniso);

    if (quality === 'low') {
      this.maxAniso = 1;
      this.envUpdateInterval = 2.4;
      this.activeLanternLights = 0;
      this.uniforms.uCloudQuality.value = 0.0;
    } else if (quality === 'medium') {
      this.maxAniso = Math.min(hwMax, 4);
      this.envUpdateInterval = 0.65;
      this.activeLanternLights = 1;
      this.uniforms.uCloudQuality.value = 1.0;
    } else {
      this.maxAniso = Math.min(hwMax, 8);
      this.envUpdateInterval = 0.35;
      this.activeLanternLights = 2;
      this.uniforms.uCloudQuality.value = 2.0;
    }

    this.textures.setAnisotropy(this.maxAniso);

    const bumpMult = quality === 'low' ? 0.5 : quality === 'medium' ? 0.88 : 1.05;
    for (const item of this.builtinBumpMaterials) {
      item.mat.bumpScale = item.baseBump * bumpMult;
    }

    if (this.customGroup) {
      this.customGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m) continue;
          const rec = m as unknown as Record<string, unknown>;
          for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
            const tex = rec[key] as THREE.Texture | undefined;
            if (tex && !key.endsWith('Bump')) {
              if (tex.anisotropy !== this.maxAniso) {
                tex.anisotropy = this.maxAniso;
                tex.needsUpdate = true;
              }
            }
          }
        }
      });
    }
  }

  private refreshEnvironmentMap(force = false): void {
    const t = this.uniforms.uTime.value;
    const sunsetW = this.uniforms.uSunsetWeight.value;
    const nightW = this.uniforms.uNightWeight.value;
    const pR = this.uniforms.uSunsetPrimary.value.x;

    if (
      !force &&
      t - this.lastEnvUpdate < this.envUpdateInterval &&
      Math.abs(sunsetW - this.lastEnvSunset) < 0.08 &&
      Math.abs(nightW - this.lastEnvNight) < 0.08 &&
      Math.abs(pR - this.lastEnvPrimaryR) < 0.12
    ) {
      return;
    }

    this.lastEnvUpdate = t;
    this.lastEnvSunset = sunsetW;
    this.lastEnvNight = nightW;
    this.lastEnvPrimaryR = pR;

    const ctx = this.envCtx;
    const pTint = this.uniforms.uSunsetPrimary.value;
    const sTint = this.uniforms.uSunsetSecondary.value;

    const toRgb = (r: number, g: number, b: number) =>
      `rgb(${Math.round(THREE.MathUtils.clamp(r, 0, 1) * 255)},${Math.round(
        THREE.MathUtils.clamp(g, 0, 1) * 255,
      )},${Math.round(THREE.MathUtils.clamp(b, 0, 1) * 255)})`;

    const zen = new THREE.Color(0.20, 0.45, 0.88)
      .lerp(new THREE.Color(0.18, 0.22, 0.52), sunsetW)
      .lerp(new THREE.Color(0.03, 0.06, 0.16), nightW);

    const pMax = Math.max(pTint.x, pTint.y, pTint.z, 1.0);
    const sMax = Math.max(sTint.x, sTint.y, sTint.z, 1.0);
    const hor = new THREE.Color(0.68, 0.84, 1.0)
      .lerp(
        new THREE.Color(
          (pTint.x / pMax) * 0.95,
          (pTint.y / pMax) * 0.82,
          (sTint.z / sMax) * 0.85,
        ),
        sunsetW,
      )
      .lerp(new THREE.Color(0.14, 0.22, 0.42), nightW);

    const cloudBounce = new THREE.Color(0.76, 0.82, 0.90)
      .lerp(new THREE.Color(0.62, 0.45, 0.52), sunsetW)
      .lerp(new THREE.Color(0.08, 0.14, 0.28), nightW);

    const g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0.0, toRgb(zen.r, zen.g, zen.b));
    g.addColorStop(0.45, toRgb(hor.r, hor.g, hor.b));
    g.addColorStop(0.56, toRgb(hor.r * 0.92, hor.g * 0.92, hor.b * 0.95));
    g.addColorStop(1.0, toRgb(cloudBounce.r, cloudBounce.g, cloudBounce.b));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 64);

    // Subtle warm sun or cool moon highlight blob in upper horizon
    const glow = ctx.createRadialGradient(64, 24, 1, 64, 24, 22);
    const discCol =
      nightW > 0.5
        ? 'rgba(185,215,255,0.55)'
        : sunsetW > 0.35
          ? 'rgba(255,195,120,0.85)'
          : 'rgba(255,250,235,0.80)';
    glow.addColorStop(0, discCol);
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 128, 64);

    this.envSourceTex.needsUpdate = true;
    const nextEnvRT = this.pmremGen.fromEquirectangular(this.envSourceTex);
    this.scene.environment = nextEnvRT.texture;
    this.scene.environmentIntensity = THREE.MathUtils.lerp(1.1, 0.72, nightW);

    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
    }
    this.envRenderTarget = nextEnvRT;
  }

  public update(dt: number): void {
    if (this.mixer) {
      this.mixer.update(dt);
    }

    this.refreshEnvironmentMap(false);

    const sunDir = this.uniforms.uSunDir.value;
    const moonDir = this.uniforms.uMoonDir.value;
    const nightW = this.uniforms.uNightWeight.value;
    const sunsetW = this.uniforms.uSunsetWeight.value;
    const pTint = this.uniforms.uSunsetPrimary.value;
    const sTint = this.uniforms.uSunsetSecondary.value;

    const pMax = Math.max(pTint.x, pTint.y, pTint.z, 1.0);
    const sMax = Math.max(sTint.x, sTint.y, sTint.z, 1.0);
    const pr = pTint.x / pMax;
    const pg = pTint.y / pMax;
    const pb = pTint.z / pMax;
    const sr = sTint.x / sMax;
    const sg = sTint.y / sMax;
    const sb = sTint.z / sMax;

    // 1. Primary celestial key light (Sun by day/sunset, Moon by night)
    const activeDir = nightW > 0.52 ? moonDir : sunDir;
    this.dirLight.position.set(
      activeDir.x,
      Math.max(activeDir.y, 0.16),
      activeDir.z,
    );

    const dayCol = new THREE.Color(1.0, 0.96, 0.88);
    const sunsetCol = new THREE.Color(pr, pg, pb);
    const moonCol = new THREE.Color(0.72, 0.85, 1.0);
    this.dirLight.color
      .copy(dayCol)
      .lerp(sunsetCol, sunsetW)
      .lerp(moonCol, nightW);
    this.dirLight.intensity = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(3.4, 3.0, sunsetW),
      1.15,
      nightW,
    );

    // 2. Camera-facing sky & sunlit cloud bounce fill (prevents dark backlit silhouettes!)
    const camPos = this.uniforms.uCameraPos.value;
    const toCamX = camPos.x - this.root.position.x;
    const toCamZ = camPos.z - this.root.position.z;
    const len = Math.hypot(toCamX, toCamZ) || 1;
    this.bounceFillLight.position.set(
      toCamX / len + 0.35,
      0.42,
      toCamZ / len - 0.15,
    );

    const fillDay = new THREE.Color(0.68, 0.84, 1.0);
    const fillSunset = new THREE.Color(sr * 0.92, sg * 0.78, sb * 0.96);
    const fillNight = new THREE.Color(0.28, 0.44, 0.78);
    this.bounceFillLight.color
      .copy(fillDay)
      .lerp(fillSunset, sunsetW)
      .lerp(fillNight, nightW);
    this.bounceFillLight.intensity = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(1.15, 0.95, sunsetW),
      0.52,
      nightW,
    );

    // 3. Hemisphere zenith-sky to cloud-top bounce ambient
    const skyDay = new THREE.Color(0.55, 0.74, 1.0);
    const skySunset = new THREE.Color(sr, sg * 0.88, sb);
    const skyNight = new THREE.Color(0.14, 0.25, 0.52);
    this.hemiLight.color
      .copy(skyDay)
      .lerp(skySunset, sunsetW)
      .lerp(skyNight, nightW);

    const gDay = new THREE.Color(0.45, 0.52, 0.64);
    const gSunset = new THREE.Color(0.38, 0.26, 0.36);
    const gNight = new THREE.Color(0.08, 0.13, 0.26);
    this.hemiLight.groundColor
      .copy(gDay)
      .lerp(gSunset, sunsetW)
      .lerp(gNight, nightW);
    this.hemiLight.intensity = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(1.45, 1.22, sunsetW),
      0.72,
      nightW,
    );

    // 4. Warm golden deck & stern cabin lantern glow (scaled by Ship Quality tier)
    const flicker = 0.94 + 0.06 * Math.sin(this.uniforms.uTime.value * 5.2);
    const lanternScale = (0.25 + 0.55 * sunsetW + 1.05 * nightW) * flicker;
    this.sternLanternLight.intensity =
      this.activeLanternLights >= 1 ? 42.0 * lanternScale : 0.0;
    this.deckLanternLight.intensity =
      this.activeLanternLights >= 2 ? 34.0 * lanternScale : 0.0;
  }

  private clearCustomModel(): void {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    if (this.customGroup) {
      this.modelHolder.remove(this.customGroup);
      this.customGroup = null;
    }
    for (const d of this.customDisposables) {
      d.dispose();
    }
    this.customDisposables = [];
  }

  public async loadCustomBuffer(
    name: string,
    ext: string,
    buffer: ArrayBuffer,
  ): Promise<string> {
    const cleanExt = ext.toLowerCase();
    let loadedRoot: THREE.Object3D;
    let clips: THREE.AnimationClip[] = [];

    if (cleanExt === 'glb' || cleanExt === 'gltf') {
      const draco = new DRACOLoader();
      draco.setDecoderPath('/draco/');
      const loader = new GLTFLoader();
      loader.setDRACOLoader(draco);
      try {
        const gltf = await loader.parseAsync(buffer.slice(0), '');
        loadedRoot = gltf.scene || gltf.scenes?.[0];
        clips = gltf.animations ?? [];
      } finally {
        draco.dispose();
      }
    } else if (cleanExt === 'obj') {
      const text = new TextDecoder().decode(buffer);
      loadedRoot = new OBJLoader().parse(text);
    } else if (cleanExt === 'fbx') {
      loadedRoot = new FBXLoader().parse(buffer.slice(0), '');
      clips =
        (loadedRoot as THREE.Group & { animations?: THREE.AnimationClip[] })
          .animations ?? [];
    } else {
      throw new Error(
        'Неподдерживаемый формат. Используйте .glb, .gltf, .obj или .fbx',
      );
    }

    if (!loadedRoot) {
      throw new Error('Не удалось прочитать 3D-сцену из файла.');
    }

    loadedRoot.updateMatrixWorld(true);

    // Strip embedded ocean/water/shadow-catcher/pedestal slabs bundled in downloaded models
    const rawBox = new THREE.Box3().setFromObject(loadedRoot);
    if (rawBox.isEmpty()) {
      throw new Error('В выбранном файле нет видимой 3D-геометрии.');
    }
    const rawSize = new THREE.Vector3();
    rawBox.getSize(rawSize);
    const rawMaxHoriz = Math.max(rawSize.x, rawSize.z, 0.001);

    const artifactNameRe =
      /water|ocean|sea|wave|shadow|ground|floor|terrain|grid|plane|pedestal|backdrop|sky|circle|baseplate/i;
    const candidateMeshes: THREE.Mesh[] = [];
    const hiddenArtifacts: THREE.Object3D[] = [];

    loadedRoot.traverse((obj) => {
      const maybeLine = obj as THREE.Object3D & {
        isLine?: boolean;
        isPoints?: boolean;
      };
      if (maybeLine.isLine || maybeLine.isPoints) {
        const lBox = new THREE.Box3().setFromObject(obj);
        const lSize = new THREE.Vector3();
        const lCenter = new THREE.Vector3();
        lBox.getSize(lSize);
        lBox.getCenter(lCenter);
        if (
          lSize.y < Math.max(lSize.x, lSize.z) * 0.08 &&
          lCenter.y < rawBox.min.y + rawSize.y * 0.28
        ) {
          obj.visible = false;
          hiddenArtifacts.push(obj);
        }
        return;
      }

      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      candidateMeshes.push(mesh);

      const mBox = new THREE.Box3().setFromObject(mesh);
      if (mBox.isEmpty()) return;
      const mSize = new THREE.Vector3();
      const mCenter = new THREE.Vector3();
      mBox.getSize(mSize);
      mBox.getCenter(mCenter);

      const horiz = Math.max(mSize.x, mSize.z, 0.001);
      let cur: THREE.Object3D | null = mesh;
      let hasArtifactName = false;
      while (cur && cur !== loadedRoot.parent) {
        if (cur.name && artifactNameRe.test(cur.name)) {
          hasArtifactName = true;
          break;
        }
        cur = cur.parent;
      }

      const mats = Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material];
      const hasTransparentMat = mats.some((m) => m && m.transparent === true);
      const nearBottom = mCenter.y < rawBox.min.y + rawSize.y * 0.25;

      const isNamedFlatArtifact = hasArtifactName && mSize.y < horiz * 0.16;
      const isUnnamedBottomSlab =
        nearBottom && mSize.y < horiz * 0.045 && horiz > rawMaxHoriz * 0.35;
      const isBottomShadowQuad =
        nearBottom &&
        hasTransparentMat &&
        mSize.y < horiz * 0.09 &&
        horiz > rawMaxHoriz * 0.22;

      if (isNamedFlatArtifact || isUnnamedBottomSlab || isBottomShadowQuad) {
        mesh.visible = false;
        hiddenArtifacts.push(mesh);
      }
    });

    // Fallback: never leave the ship empty if everything matched a filter
    const visibleMeshes = candidateMeshes.filter((m) => m.visible);
    if (visibleMeshes.length === 0) {
      for (const h of hiddenArtifacts) h.visible = true;
    }

    const computeVisibleBox = (target: THREE.Object3D): THREE.Box3 => {
      const b = new THREE.Box3();
      const tmp = new THREE.Box3();
      target.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.visible && m.geometry) {
          m.geometry.computeBoundingBox();
          if (m.geometry.boundingBox) {
            tmp.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
            b.union(tmp);
          }
        }
      });
      return b.isEmpty() ? new THREE.Box3().setFromObject(target) : b;
    };

    let box = computeVisibleBox(loadedRoot);
    const size = new THREE.Vector3();
    box.getSize(size);
    const pivot = new THREE.Group();
    pivot.add(loadedRoot);

    // Align longest horizontal dimension along Z (ship bow-to-stern axis)
    if (size.x > size.z * 1.15) {
      loadedRoot.rotation.y += Math.PI * 0.5;
      pivot.updateMatrixWorld(true);
      box = computeVisibleBox(pivot);
      box.getSize(size);
    }

    const center = new THREE.Vector3();
    box.getCenter(center);

    const dominantSpan = Math.max(size.z, size.x * 1.25, size.y * 1.05, 0.001);
    const targetSpan = 76.0;
    const normScale = targetSpan / dominantSpan;

    const wrapper = new THREE.Group();
    pivot.scale.setScalar(normScale);
    pivot.position.set(
      -center.x * normScale,
      -box.min.y * normScale - 3.5,
      -center.z * normScale,
    );
    wrapper.add(pivot);
    wrapper.frustumCulled = false;
    wrapper.updateMatrixWorld(true);

    const shipWrapperBox = computeVisibleBox(wrapper);
    const meshSlotKinds = new Map<
      THREE.Mesh,
      Array<'standard' | 'custom-sail' | 'custom-flag'>
    >();
    const matKindsSeen = new Map<
      THREE.Material,
      Set<'standard' | 'custom-sail' | 'custom-flag'>
    >();

    // Pass 1: classify every visible mesh & material slot as sail, flag, or rigid structure
    wrapper.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible) return;
      const mBox = new THREE.Box3();
      if (mesh.geometry) {
        mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) {
          mBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
        }
      }

      const mats = Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material];
      const kinds: Array<'standard' | 'custom-sail' | 'custom-flag'> = [];
      for (const mat of mats) {
        if (!mat) {
          kinds.push('standard');
          continue;
        }
        const k = classifyCustomMaterialSlot(
          mesh,
          mat,
          loadedRoot,
          mBox,
          shipWrapperBox,
        );
        kinds.push(k);
        let seen = matKindsSeen.get(mat);
        if (!seen) {
          seen = new Set();
          matKindsSeen.set(mat, seen);
        }
        seen.add(k);
      }
      meshSlotKinds.set(mesh, kinds);
    });

    const tracked = new Set<{ dispose: () => void }>();
    const geoKindMap = new Map<THREE.BufferGeometry, 'custom-sail' | 'custom-flag'>();
    const scaleTmp = new THREE.Vector3();

    // Pass 2: attach sail pinning weights, isolate shared materials, and hook wind shaders
    wrapper.traverse((obj) => {
      obj.frustumCulled = false;
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;

      if (mesh.geometry) {
        if (mesh.visible && !mesh.geometry.attributes.normal) {
          mesh.geometry.computeVertexNormals();
        }
        tracked.add(mesh.geometry);
      }

      const isArrayMat = Array.isArray(mesh.material);
      const mats = isArrayMat
        ? [...(mesh.material as THREE.Material[])]
        : [mesh.material as THREE.Material];
      const slotKinds = meshSlotKinds.get(mesh);

      let meshAnimKind: 'custom-sail' | 'custom-flag' | null = null;
      if (mesh.visible && slotKinds) {
        if (slotKinds.includes('custom-flag')) meshAnimKind = 'custom-flag';
        else if (slotKinds.includes('custom-sail')) meshAnimKind = 'custom-sail';
      }

      if (mesh.visible && meshAnimKind && mesh.geometry) {
        const prevGeoKind = geoKindMap.get(mesh.geometry);
        if (prevGeoKind && prevGeoKind !== meshAnimKind) {
          mesh.geometry = mesh.geometry.clone();
          tracked.add(mesh.geometry);
        }
        geoKindMap.set(mesh.geometry, meshAnimKind);
        attachCustomSailData(mesh, meshAnimKind);
      }

      scaleTmp.setFromMatrixScale(mesh.matrixWorld);
      const avgScale =
        (Math.abs(scaleTmp.x) + Math.abs(scaleTmp.y) + Math.abs(scaleTmp.z)) / 3 ||
        normScale;

      let replacedAnyMat = false;
      for (let i = 0; i < mats.length; i++) {
        let mat = mats[i];
        if (!mat) continue;

        const slotKind = slotKinds?.[i] ?? 'standard';
        const seen = matKindsSeen.get(mat);
        if (
          mesh.visible &&
          slotKind !== 'standard' &&
          seen &&
          seen.size > 1
        ) {
          mat = mat.clone();
          mats[i] = mat;
          replacedAnyMat = true;
        }

        tracked.add(mat);

        if (mesh.visible) {
          if (cleanExt === 'obj' || slotKind !== 'standard') {
            mat.side = THREE.DoubleSide;
          }
          const stdMat = mat as THREE.MeshStandardMaterial;
          if (stdMat.isMeshStandardMaterial) {
            stdMat.envMapIntensity = Math.max(stdMat.envMapIntensity ?? 1.0, 1.15);

            // Add subtle procedural micro-relief to untextured uploaded models without overwriting real artist maps
            const hasRelMap = Boolean(stdMat.normalMap || stdMat.bumpMap);
            if (!hasRelMap) {
              const hasUv = Boolean(mesh.geometry?.attributes?.uv);
              if (slotKind === 'custom-sail' || slotKind === 'custom-flag') {
                stdMat.bumpMap = this.textures.sailBump;
                stdMat.bumpScale = slotKind === 'custom-flag' ? 0.04 : 0.08;
                if (!stdMat.roughnessMap) stdMat.roughness = Math.max(stdMat.roughness ?? 0.85, 0.78);
              } else if (hasUv && (stdMat.metalness ?? 0) < 0.45) {
                stdMat.bumpMap = this.textures.woodBump;
                stdMat.bumpScale = this.qualityTier === 'low' ? 0.04 : 0.08;
              } else if (hasUv && (stdMat.metalness ?? 0) >= 0.45) {
                stdMat.bumpMap = this.textures.ironBump;
                stdMat.bumpScale = 0.05;
              }
            }
          }
          this.injectMaterialHooks(mat, slotKind, avgScale);
        }

        const rec = mat as unknown as Record<string, unknown>;
        for (const key of [
          'map',
          'normalMap',
          'roughnessMap',
          'metalnessMap',
          'emissiveMap',
          'aoMap',
          'alphaMap',
        ]) {
          const tex = rec[key] as THREE.Texture | undefined;
          if (tex) {
            if (mesh.visible) {
              tex.anisotropy = Math.max(tex.anisotropy || 1, this.maxAniso);
            }
            if (typeof tex.dispose === 'function') {
              tracked.add(tex);
            }
          }
        }
      }

      if (replacedAnyMat) {
        mesh.material = isArrayMat ? mats : mats[0];
      }
    });

    this.clearCustomModel();
    this.customGroup = wrapper;
    this.customDisposables = Array.from(tracked);
    this.frigateGroup.visible = false;
    this.galleonGroup.visible = false;
    this.modelHolder.add(wrapper);

    if (clips.length > 0) {
      this.mixer = new THREE.AnimationMixer(loadedRoot);
      for (const clip of clips) {
        this.mixer.clipAction(clip).play();
      }
    }

    return name;
  }

  public async loadCustomModel(file: File): Promise<{
    name: string;
    ext: string;
    buffer: ArrayBuffer;
  }> {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const buffer = await file.arrayBuffer();
    await this.loadCustomBuffer(file.name, ext, buffer);
    return { name: file.name, ext, buffer };
  }

  public dispose(): void {
    this.clearCustomModel();
    this.carrierCloud.dispose();
    for (const d of this.builtinDisposables) {
      d.dispose();
    }
    this.textures.dispose();
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
    }
    this.envSourceTex.dispose();
    this.pmremGen.dispose();
  }
}
