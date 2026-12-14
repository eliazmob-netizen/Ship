import * as THREE from 'three';
import {
  createBaseCloudTexture,
  createBlueNoiseTexture,
  createDetailCloudTexture,
  createMoonTexture,
  createWeatherMapTexture,
  loadPhotographicMoonTexture,
} from './noiseGenerator';
import {
  DevicePerformanceProfile,
  detectHardwareShipQuality,
  resolveShipQualityMode,
} from './deviceProfile';
import { FrigateShip } from './FrigateShip';
import {
  CLOUD_RAYMARCH_FRAGMENT_GLSL,
  FULLSCREEN_VERTEX_GLSL,
} from './shaders/cloudRaymarch';
import { COMPOSITE_FRAGMENT_GLSL } from './shaders/composite';
import {
  computeDemoSunsetElevation,
  computeSolarPosition,
  findSolarTimeForElevation,
  formatSolarHour,
  getDailySunsetConfig,
  getLocalClockHour,
} from './solarTime';
import {
  BuiltinShipId,
  CAMERA_MODES,
  CloudSettings,
  QualityLevel,
  ResolvedShipQuality,
  SUNSET_STYLES,
  SunsetStyleConfig,
  SunsetStyleId,
  TelemetryData,
} from './types';
import { WeatherFrontPlanner } from './weatherFrontPlanner';
import { WindAudioEngine } from './windAudio';

// Pre-allocated math helpers (zero GC inside render loop)
const _viewProj = new THREE.Matrix4();
const _invViewProj = new THREE.Matrix4();
const _sunDir = new THREE.Vector3();
const _moonDir = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _camBack = new THREE.Vector3();
const _camForward = new THREE.Vector3();
const _targetPrimary = new THREE.Vector3();
const _targetSecondary = new THREE.Vector3();
const _targetZenith = new THREE.Vector3();
const _targetHorizon = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function getSunsetConfig(id: SunsetStyleId): SunsetStyleConfig {
  return SUNSET_STYLES.find((s) => s.id === id) ?? SUNSET_STYLES[0];
}

export class CloudEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private isSoftwareGl: boolean;
  private camera: THREE.PerspectiveCamera;
  private quadScene: THREE.Scene;
  private quadCamera: THREE.OrthographicCamera;
  private quadMesh: THREE.Mesh;

  private baseNoiseTex: THREE.Data3DTexture;
  private detailNoiseTex: THREE.Data3DTexture;
  private weatherTex: THREE.DataTexture;
  private blueNoiseTex: THREE.DataTexture;
  private moonTex: THREE.DataTexture;
  private cancelMoonLoad?: () => void;
  private frontPlanner: WeatherFrontPlanner;

  private raymarchMat: THREE.RawShaderMaterial;
  private copyMat: THREE.RawShaderMaterial;
  private compositeMat: THREE.RawShaderMaterial;

  private cloudRT: THREE.WebGLRenderTarget;
  private shipRT: THREE.WebGLRenderTarget;
  private frigate: FrigateShip;

  private settings: CloudSettings;
  private observerLatitude = 50.0;
  private autoSunsetStyle: SunsetStyleId = 'rose-violet';
  private demoPhase = 0.28;
  private currentSunElevation = 12.0;
  private currentSunAzimuth = 250.0;
  private currentMoonElevation = 16.5;
  private currentMoonAzimuth = 197.0;
  private currentSolarHour = 17.6;

  private onTelemetry?: (data: TelemetryData) => void;
  private onContextLost?: (lost: boolean) => void;
  private onFlightDirectionChange?: (mode: CloudSettings['flightDirection']) => void;
  private onCameraPitchChange?: (deg: number) => void;
  private onShipQualityChange?: (resolved: ResolvedShipQuality, reason: string) => void;
  private windAudio = new WindAudioEngine();

  private deviceProfile: DevicePerformanceProfile;
  private autoShipTier: ResolvedShipQuality = 'medium';
  private fpsEvalAccum = 0;
  private fpsEvalFrames = 0;

  private frameId = 0;
  private disposed = false;

  private lastTime = performance.now();
  private simTime = 0;
  private shipTime = 0;
  private shipRockPhase = 0;
  private shipRockAccum = 0;
  private shipGustProgress = -1;
  private shipGustDir = -1;
  private smoothedDt = 1 / 60;
  private currentShipSpeed = 1.0;
  private currentShipSwayAmp = 1.0;
  private currentShipSurgeAmp = 1.0;
  private currentLensEffect = 0;
  private currentLensBend = 0;
  private lastReportedPitchDeg = -2;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;
  private telemetryTimer = 0;

  // Camera flight state (smoothly damped)
  private camPos = new THREE.Vector3(0, 4150, 0);
  private targetAltitude = 4150;
  private yaw = 0.63;
  private targetYaw = 0.63;
  private pitch = -0.035;
  private targetPitch = -0.035;
  private roll = 0;

  // Pointer & keyboard state
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private keys = new Set<string>();

  constructor(
    container: HTMLElement,
    initialSettings: CloudSettings,
    callbacks?: {
      onTelemetry?: (data: TelemetryData) => void;
      onContextLost?: (lost: boolean) => void;
      onFlightDirectionChange?: (mode: CloudSettings['flightDirection']) => void;
      onCameraPitchChange?: (deg: number) => void;
      onShipQualityChange?: (resolved: ResolvedShipQuality, reason: string) => void;
    },
  ) {
    this.container = container;
    this.settings = { ...initialSettings };
    this.lastReportedPitchDeg = initialSettings.cameraPitchDeg;
    this.currentShipSpeed = initialSettings.shipSpeed;
    this.currentShipSwayAmp = initialSettings.shipSwayAmp;
    this.currentShipSurgeAmp = initialSettings.shipSurgeAmp;
    this.onTelemetry = callbacks?.onTelemetry;
    this.onContextLost = callbacks?.onContextLost;
    this.onFlightDirectionChange = callbacks?.onFlightDirectionChange;
    this.onCameraPitchChange = callbacks?.onCameraPitchChange;
    this.onShipQualityChange = callbacks?.onShipQualityChange;

    this.isSoftwareGl = detectSoftwareWebGL();

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      alpha: false,
    });

    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const hasFloatRender =
      Boolean(gl.getExtension('EXT_color_buffer_float')) ||
      Boolean(gl.getExtension('EXT_color_buffer_half_float'));
    const rtType = hasFloatRender ? THREE.HalfFloatType : THREE.UnsignedByteType;

    this.camera = new THREE.PerspectiveCamera(
      58,
      Math.max(container.clientWidth, 1) / Math.max(container.clientHeight, 1),
      1.0,
      150000.0,
    );
    this.camera.rotation.order = 'YXZ';
    this.camera.position.copy(this.camPos);

    this.quadScene = new THREE.Scene();
    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quadGeo = new THREE.PlaneGeometry(2, 2);

    this.baseNoiseTex = createBaseCloudTexture(80);
    this.detailNoiseTex = createDetailCloudTexture(48);
    this.weatherTex = createWeatherMapTexture(512);
    this.blueNoiseTex = createBlueNoiseTexture(64);
    this.moonTex = createMoonTexture(512);
    this.frontPlanner = new WeatherFrontPlanner(initialSettings.cloudCoverage);

    const { width: rtW, height: rtH } = this.getInternalResolution();
    this.cloudRT = new THREE.WebGLRenderTarget(rtW, rtH, {
      type: rtType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

    this.shipRT = new THREE.WebGLRenderTarget(rtW, rtH, {
      type: rtType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });

    this.frigate = new FrigateShip(this.cloudRT.texture, rtW, rtH, this.renderer);
    if (initialSettings.shipSelection === 'galleon') {
      this.frigate.setBuiltinPreset('galleon');
    }

    this.deviceProfile = detectHardwareShipQuality(this.renderer, this.isSoftwareGl);
    this.autoShipTier = this.deviceProfile.tier;
    this.applyShipQuality(this.deviceProfile.reason);

    const initialSunsetId =
      initialSettings.sunsetMode !== 'auto'
        ? initialSettings.sunsetMode
        : initialSettings.timeMode === 'daily-sunset'
          ? getDailySunsetConfig(this.observerLatitude).styleId
          : this.autoSunsetStyle;
    const initialStyle = getSunsetConfig(initialSunsetId);

    this.currentLensEffect = initialSettings.lensEffect;
    this.currentLensBend = initialSettings.lensBend;

    this.raymarchMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX_GLSL,
      fragmentShader: CLOUD_RAYMARCH_FRAGMENT_GLSL,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uBaseNoise: { value: this.baseNoiseTex },
        uDetailNoise: { value: this.detailNoiseTex },
        uWeatherMap: { value: this.weatherTex },
        uRegimeMap: { value: this.frontPlanner.texture },
        uBlueNoise: { value: this.blueNoiseTex },
        uMoonTex: { value: this.moonTex },
        uCameraPos: { value: new THREE.Vector3() },
        uCamRight: { value: new THREE.Vector3(1, 0, 0) },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
        uCamForward: { value: new THREE.Vector3(0, 0, -1) },
        uAspect: { value: this.camera.aspect },
        uTanHalfFov: { value: Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)) },
        uLensEffect: { value: this.currentLensEffect },
        uLensBend: { value: this.currentLensBend },
        uInvViewProj: { value: new THREE.Matrix4() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uMoonDir: { value: new THREE.Vector3(-0.32, 0.33, -0.88).normalize() },
        uSunIntensity: { value: 21.0 },
        uTime: { value: 0 },
        uCoverage: { value: initialSettings.cloudCoverage },
        uUseRegimeMap: { value: initialSettings.autoEvolve ? 1.0 : 0.0 },
        uRegimeSpan: { value: this.frontPlanner.worldSpanMeters },
        uDensity: { value: initialSettings.cloudDensity },
        uMaxSteps: { value: this.getMaxSteps(initialSettings.quality) },
        uSunsetPrimary: { value: new THREE.Vector3(...initialStyle.primaryTint) },
        uSunsetSecondary: { value: new THREE.Vector3(...initialStyle.secondaryTint) },
        uSunsetZenith: { value: new THREE.Vector3(...initialStyle.zenithTint) },
        uSunsetHorizon: { value: new THREE.Vector3(...initialStyle.horizonTint) },
        uSunsetBeamIntensity: { value: initialStyle.beamIntensity },
        uSunsetAerosol: { value: initialStyle.aerosolGlow },
      },
    });

    this.copyMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX_GLSL,
      fragmentShader: `precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTex;
void main() {
  fragColor = vec4(texture(uTex, vUv).rgb, 1.0);
}`,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTex: { value: this.cloudRT.texture },
      },
    });

    this.compositeMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX_GLSL,
      fragmentShader: COMPOSITE_FRAGMENT_GLSL,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uSceneTex: { value: this.cloudRT.texture },
        uBlueNoise: { value: this.blueNoiseTex },
        uTexelSize: { value: new THREE.Vector2(1 / rtW, 1 / rtH) },
        uExposure: { value: 1.04 },
        uLensEffect: { value: this.currentLensEffect },
      },
    });

    this.quadMesh = new THREE.Mesh(quadGeo, this.raymarchMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);

    this.updateSolarState(0);
    this.applyCameraMode(initialSettings.cameraMode, true);
    this.bindEvents();

    this.cancelMoonLoad = loadPhotographicMoonTexture('/assets/aistudio/image_5e0d2d51.png', (tex) => {
      if (this.disposed) {
        tex.dispose();
        return;
      }
      this.moonTex.dispose();
      this.moonTex = tex;
      this.raymarchMat.uniforms.uMoonTex.value = tex;
    });

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.quadScene, this.quadCamera);
    }

    this.scheduleNextFrame();
  }

  private getScaleForQuality(q: QualityLevel): number {
    if (this.isSoftwareGl) {
      return q === 'ultra' ? 0.68 : 0.56;
    }
    if (q === 'eco') return 0.62;
    if (q === 'high') return 0.82;
    return 1.0;
  }

  private getMaxSteps(q: QualityLevel): number {
    if (this.isSoftwareGl) {
      return q === 'ultra' ? 60 : 46;
    }
    if (q === 'eco') return 52;
    if (q === 'high') return 72;
    return 96;
  }

  private getInternalResolution(): { width: number; height: number } {
    const scale = this.getScaleForQuality(this.settings.quality);
    const rtDpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.25);
    const w = Math.max(64, Math.floor(this.container.clientWidth * rtDpr * scale));
    const h = Math.max(64, Math.floor(this.container.clientHeight * rtDpr * scale));
    return { width: w, height: h };
  }

  private resizeRenderTargets(): void {
    const { width, height } = this.getInternalResolution();
    this.cloudRT.setSize(width, height);
    this.shipRT.setSize(width, height);
    this.frigate.uniforms.uResolution.value.set(width, height);
    this.compositeMat.uniforms.uTexelSize.value.set(1 / width, 1 / height);
  }

  /**
   * Determines the solar elevation angle so the sun disc projects vertically onto screen
   * at 2/3 of the distance from the visible cloud horizon up to the top edge (1/3 from top).
   */
  private computeScreenFramedSunElevation(): number {
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    const altAboveCloud = Math.max(this.camPos.y - 2350.0, 200.0);
    const horizonDipRad = -Math.sqrt((2.0 * altAboveCloud) / 6371000.0);

    const lens = THREE.MathUtils.clamp(this.currentLensEffect, 0, 1);
    const bend = THREE.MathUtils.clamp(this.currentLensBend, -1, 1);
    const lensActive =
      THREE.MathUtils.smoothstep(lens, 0.0, 0.14) * THREE.MathUtils.lerp(0.45, 1.0, lens);
    const baseScale = THREE.MathUtils.lerp(0.72, 0.56, Math.max(bend, 0.0));
    const curveGain = 0.38 + Math.max(bend, 0.0) * 0.44;
    const lensSpan = THREE.MathUtils.lerp(0.64, 1.16, lens);

    const evalCloudAngleY = (ndcY: number): number => {
      const r = Math.abs(ndcY);
      const sign = ndcY >= 0 ? 1 : -1;
      const thetaRect = Math.atan(r * tanHalfFov);
      const thetaTunnel = Math.min(
        r * lensSpan * (baseScale + curveGain * THREE.MathUtils.smoothstep(r, 0.0, 1.55)),
        2.28,
      );
      return sign * THREE.MathUtils.lerp(thetaRect, thetaTunnel, lensActive);
    };

    const targetRelHorizon = horizonDipRad - this.pitch;
    let lo = -0.95;
    let hi = 0.90;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) * 0.5;
      if (evalCloudAngleY(mid) < targetRelHorizon) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const yHorizon = THREE.MathUtils.clamp((lo + hi) * 0.5, -0.85, 0.75);
    const yTopEdge = 1.0;
    const ySun = yHorizon + (yTopEdge - yHorizon) * (2.0 / 3.0);

    const sunElevRad = this.pitch + Math.atan(ySun * tanHalfFov);
    return THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(sunElevRad), 2.0, 72.0);
  }

  private updateSolarState(dt: number): void {
    let moonElDeg = 20.0;
    let moonAzDeg = 200.0;

    const activeMode =
      CAMERA_MODES.find((m) => m.id === this.settings.cameraMode) ?? CAMERA_MODES[0];
    const maxMoonEl = Math.min(13.8, THREE.MathUtils.radToDeg(activeMode.targetPitch) + 23.5);

    if (this.settings.timeMode === 'august-night') {
      this.currentSolarHour = 23.35; // 23:21 warm August night
      this.currentSunElevation = -18.0;
      this.currentSunAzimuth = 25.0;
      moonElDeg = maxMoonEl;
      moonAzDeg = 197.0;
    } else if (this.settings.timeMode === 'noon') {
      const targetElevDeg = this.computeScreenFramedSunElevation();
      const solar = findSolarTimeForElevation(targetElevDeg, this.observerLatitude);
      this.currentSolarHour = solar.hour;
      this.currentSunElevation = solar.elevationDeg;
      this.currentSunAzimuth = solar.azimuthDeg;
      moonElDeg = -18.0;
      moonAzDeg = (solar.azimuthDeg + 180) % 360;
    } else if (this.settings.timeMode === 'daily-sunset') {
      const daily = getDailySunsetConfig(this.observerLatitude);
      this.currentSolarHour = daily.hour;
      this.currentSunElevation = daily.elevationDeg;
      this.currentSunAzimuth = daily.azimuthDeg;
      moonElDeg = 4.0;
      moonAzDeg = (daily.azimuthDeg + 150) % 360;
    } else if (this.settings.timeMode === 'auto') {
      const hour = getLocalClockHour();
      const solar = computeSolarPosition(hour, this.observerLatitude);
      this.currentSolarHour = solar.hour;
      this.currentSunElevation = solar.elevationDeg;
      this.currentSunAzimuth = solar.azimuthDeg;
      moonElDeg = THREE.MathUtils.clamp(-solar.elevationDeg * 0.65 + 6.5, -8.0, maxMoonEl);
      moonAzDeg = (solar.azimuthDeg + 155) % 360;
    } else if (this.settings.timeMode === 'demo') {
      // Smooth 18-second sunset cycle from golden late afternoon through deep dusk
      this.demoPhase = (this.demoPhase + dt / 18.0) % 1.0;
      const solar = computeDemoSunsetElevation(this.demoPhase, this.observerLatitude);
      this.currentSolarHour = solar.hour;
      this.currentSunElevation = solar.elevationDeg;
      this.currentSunAzimuth = solar.azimuthDeg;
      moonElDeg = THREE.MathUtils.clamp(-solar.elevationDeg * 0.5 + 6.0, -5.0, maxMoonEl);
      moonAzDeg = (solar.azimuthDeg + 150) % 360;
    } else {
      const solar = computeSolarPosition(this.settings.manualHour, this.observerLatitude);
      this.currentSolarHour = solar.hour;
      this.currentSunElevation = solar.elevationDeg;
      this.currentSunAzimuth = solar.azimuthDeg;
      moonElDeg = THREE.MathUtils.clamp(-solar.elevationDeg * 0.65 + 6.5, -8.0, maxMoonEl);
      moonAzDeg = (solar.azimuthDeg + 155) % 360;
    }

    this.currentMoonElevation = moonElDeg;
    this.currentMoonAzimuth = moonAzDeg;

    const elRad = THREE.MathUtils.degToRad(this.currentSunElevation);
    const azRad = THREE.MathUtils.degToRad(this.currentSunAzimuth);
    _sunDir
      .set(
        Math.sin(azRad) * Math.cos(elRad),
        Math.sin(elRad),
        Math.cos(azRad) * Math.cos(elRad),
      )
      .normalize();

    const mElRad = THREE.MathUtils.degToRad(this.currentMoonElevation);
    const mAzRad = THREE.MathUtils.degToRad(this.currentMoonAzimuth);
    _moonDir
      .set(
        Math.sin(mAzRad) * Math.cos(mElRad),
        Math.sin(mElRad),
        Math.cos(mAzRad) * Math.cos(mElRad),
      )
      .normalize();

    this.raymarchMat.uniforms.uSunDir.value.copy(_sunDir);
    this.raymarchMat.uniforms.uMoonDir.value.copy(_moonDir);

    const lowSunNorm = THREE.MathUtils.clamp((this.currentSunElevation + 2) / 28, 0, 1);
    const sunIntensity = THREE.MathUtils.lerp(24.5, 20.0, lowSunNorm);
    this.raymarchMat.uniforms.uSunIntensity.value = sunIntensity;

    const nightBlend = THREE.MathUtils.clamp((-this.currentSunElevation - 1.0) / 10.0, 0, 1);
    const dayExposure = THREE.MathUtils.lerp(1.18, 0.98, lowSunNorm);
    this.compositeMat.uniforms.uExposure.value = THREE.MathUtils.lerp(dayExposure, 1.02, nightBlend);
  }

  private updateSunsetUniforms(dt: number): void {
    const activeId =
      this.settings.sunsetMode !== 'auto'
        ? this.settings.sunsetMode
        : this.settings.timeMode === 'daily-sunset'
          ? getDailySunsetConfig(this.observerLatitude).styleId
          : this.autoSunsetStyle;
    const cfg = getSunsetConfig(activeId);

    const lerpRate = dt > 0 ? 1 - Math.exp(-3.5 * dt) : 1;
    _targetPrimary.set(...cfg.primaryTint);
    _targetSecondary.set(...cfg.secondaryTint);
    _targetZenith.set(...cfg.zenithTint);
    _targetHorizon.set(...cfg.horizonTint);

    this.raymarchMat.uniforms.uSunsetPrimary.value.lerp(_targetPrimary, lerpRate);
    this.raymarchMat.uniforms.uSunsetSecondary.value.lerp(_targetSecondary, lerpRate);
    this.raymarchMat.uniforms.uSunsetZenith.value.lerp(_targetZenith, lerpRate);
    this.raymarchMat.uniforms.uSunsetHorizon.value.lerp(_targetHorizon, lerpRate);

    this.raymarchMat.uniforms.uSunsetBeamIntensity.value = THREE.MathUtils.lerp(
      this.raymarchMat.uniforms.uSunsetBeamIntensity.value,
      cfg.beamIntensity,
      lerpRate,
    );
    this.raymarchMat.uniforms.uSunsetAerosol.value = THREE.MathUtils.lerp(
      this.raymarchMat.uniforms.uSunsetAerosol.value,
      cfg.aerosolGlow,
      lerpRate,
    );
  }

  public setWeatherContext(styleId: SunsetStyleId, latitude?: number): void {
    this.autoSunsetStyle = styleId;
    if (typeof latitude === 'number' && Number.isFinite(latitude)) {
      this.observerLatitude = latitude;
    }
  }

  public async loadCustomShipModel(file: File): Promise<{
    name: string;
    ext: string;
    buffer: ArrayBuffer;
  }> {
    const res = await this.frigate.loadCustomModel(file);
    this.settings.shipEnabled = true;
    return res;
  }

  public async loadCustomShipFromBuffer(
    name: string,
    ext: string,
    buffer: ArrayBuffer,
  ): Promise<string> {
    await this.frigate.loadCustomBuffer(name, ext, buffer);
    this.settings.shipEnabled = true;
    return name;
  }

  public setShipPreset(id: BuiltinShipId): void {
    this.frigate.setBuiltinPreset(id);
  }

  private getClosestYawForAzimuth(azDeg: number): number {
    const azRad = THREE.MathUtils.degToRad(azDeg);
    const desired = Math.atan2(-Math.sin(azRad), -Math.cos(azRad));
    const delta = Math.atan2(Math.sin(desired - this.yaw), Math.cos(desired - this.yaw));
    return this.yaw + delta;
  }

  private getTargetDirectionAzimuth(): number | null {
    if (this.settings.flightDirection === 'celestial') {
      if (this.currentSunElevation <= -4.5 && this.currentMoonElevation > 0.0) {
        return this.currentMoonAzimuth;
      }
      return this.currentSunAzimuth;
    }
    if (this.settings.flightDirection === 'sun') {
      return this.currentSunAzimuth;
    }
    if (this.settings.flightDirection === 'moon') {
      return this.currentMoonAzimuth;
    }
    if (this.settings.flightDirection === 'cardinal') {
      return this.settings.flightCardinalDeg;
    }
    return null;
  }

  private reportPitchDeg(rad: number): void {
    const deg = Math.round(THREE.MathUtils.radToDeg(rad) * 2) / 2;
    if (deg !== this.lastReportedPitchDeg) {
      this.lastReportedPitchDeg = deg;
      this.settings.cameraPitchDeg = deg;
      this.onCameraPitchChange?.(deg);
    }
  }

  public applyCameraMode(modeId: CloudSettings['cameraMode'], snap = false): void {
    const mode = CAMERA_MODES.find((m) => m.id === modeId) ?? CAMERA_MODES[0];
    this.targetAltitude = mode.targetAltitude;
    const modePitch =
      this.settings.timeMode === 'august-night' && modeId === 'cruise'
        ? -0.025
        : mode.targetPitch;

    if (snap) {
      const initPitch = Number.isFinite(this.settings.cameraPitchDeg)
        ? THREE.MathUtils.degToRad(this.settings.cameraPitchDeg)
        : modePitch;
      this.targetPitch = initPitch;
      const dirAz = this.getTargetDirectionAzimuth();
      const targetAz =
        dirAz !== null
          ? dirAz
          : this.currentSunElevation < -1.0
            ? this.currentMoonAzimuth
            : this.currentSunAzimuth + 12.0;
      const azRad = THREE.MathUtils.degToRad(targetAz);
      this.targetYaw = Math.atan2(-Math.sin(azRad), -Math.cos(azRad));
      this.camPos.y = this.targetAltitude;
      this.pitch = this.targetPitch;
      this.yaw = this.targetYaw;
    } else {
      this.targetPitch = modePitch;
      this.reportPitchDeg(modePitch);
    }
  }

  private applyShipQuality(reason: string): void {
    const resolved = resolveShipQualityMode(
      this.settings.shipQuality,
      this.autoShipTier,
    );
    this.frigate.setShipQuality(resolved, this.deviceProfile.maxAnisotropy);
    this.onShipQualityChange?.(resolved, reason);
  }

  public updateSettings(next: CloudSettings): void {
    const qualityChanged = next.quality !== this.settings.quality;
    const shipQualityChanged = next.shipQuality !== this.settings.shipQuality;
    const modeChanged = next.cameraMode !== this.settings.cameraMode;
    const audioChanged = next.audioEnabled !== this.settings.audioEnabled;
    const autoTurnedOn = next.autoEvolve && !this.settings.autoEvolve;
    const demoTurnedOn = next.timeMode === 'demo' && this.settings.timeMode !== 'demo';
    const nightTurnedOn =
      next.timeMode === 'august-night' && this.settings.timeMode !== 'august-night';
    const dirChanged =
      next.flightDirection !== this.settings.flightDirection ||
      next.flightCardinalDeg !== this.settings.flightCardinalDeg;
    const pitchChanged =
      Math.abs(next.cameraPitchDeg - this.settings.cameraPitchDeg) > 0.05;
    const shipPresetChanged =
      next.shipSelection !== this.settings.shipSelection &&
      (next.shipSelection === 'frigate' || next.shipSelection === 'galleon');

    this.settings = { ...next };

    if (shipPresetChanged) {
      this.frigate.setBuiltinPreset(next.shipSelection as BuiltinShipId);
    }

    if (shipQualityChanged) {
      if (next.shipQuality === 'auto') {
        this.autoShipTier = this.deviceProfile.tier;
        this.fpsEvalAccum = 0;
        this.fpsEvalFrames = 0;
        this.applyShipQuality(this.deviceProfile.reason);
      } else {
        this.applyShipQuality('Выбрано вручную');
      }
    }

    if (pitchChanged && !this.isDragging) {
      this.targetPitch = THREE.MathUtils.degToRad(
        THREE.MathUtils.clamp(next.cameraPitchDeg, -35, 25),
      );
      this.lastReportedPitchDeg = next.cameraPitchDeg;
    }

    if (demoTurnedOn) {
      this.demoPhase = 0.04;
      this.targetYaw = this.getClosestYawForAzimuth(244) + 0.16;
      this.targetPitch = -0.06;
      this.reportPitchDeg(this.targetPitch);
    }

    if (nightTurnedOn && next.flightDirection === 'free') {
      this.targetYaw = this.getClosestYawForAzimuth(216);
      this.targetPitch = -0.025;
      this.reportPitchDeg(this.targetPitch);
    }

    if (dirChanged) {
      const targetAz = this.getTargetDirectionAzimuth();
      if (targetAz !== null) {
        this.targetYaw = this.getClosestYawForAzimuth(targetAz);
      }
    }

    if (autoTurnedOn) {
      // Anchor existing visible sky (<72 km) at current slider value; plan next front >72 km ahead
      this.frontPlanner.reset(this.camPos.x, this.camPos.z, next.cloudCoverage);
    }

    this.raymarchMat.uniforms.uUseRegimeMap.value = next.autoEvolve ? 1.0 : 0.0;
    this.raymarchMat.uniforms.uCoverage.value = next.cloudCoverage;
    this.raymarchMat.uniforms.uDensity.value = next.cloudDensity;
    this.raymarchMat.uniforms.uMaxSteps.value = this.getMaxSteps(next.quality);

    if (modeChanged) {
      this.applyCameraMode(next.cameraMode, false);
    }
    if (qualityChanged) {
      this.resizeRenderTargets();
    }
    if (audioChanged) {
      this.windAudio.setEnabled(next.audioEnabled);
    }
  }

  private handleResize = (): void => {
    if (this.disposed) return;
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.resizeRenderTargets();
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this.isDragging = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.container.style.cursor = 'grabbing';
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    if (Math.abs(dx) > 2 && this.settings.flightDirection !== 'free') {
      this.settings.flightDirection = 'free';
      this.onFlightDirectionChange?.('free');
    }

    this.targetYaw -= dx * 0.0032;
    this.targetPitch = THREE.MathUtils.clamp(
      this.targetPitch - dy * 0.0026,
      -0.61,
      0.44,
    );
    this.reportPitchDeg(this.targetPitch);
  };

  private handlePointerUp = (): void => {
    this.isDragging = false;
    this.container.style.cursor = 'grab';
  };

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.targetAltitude = THREE.MathUtils.clamp(
      this.targetAltitude - e.deltaY * 1.4,
      1450,
      7800,
    );
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement) return;
    this.keys.add(e.code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.onContextLost?.(true);
  };

  private handleContextRestored = (): void => {
    this.onContextLost?.(false);
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    this.container.style.cursor = 'grab';
    window.addEventListener('resize', this.handleResize);
    dom.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('wheel', this.handleWheel, { passive: false });
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    dom.addEventListener('webglcontextlost', this.handleContextLost);
    dom.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 16);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private updateFrigateMotion(dt: number): void {
    const modeCfg =
      CAMERA_MODES.find((m) => m.id === this.settings.cameraMode) ?? CAMERA_MODES[0];

    // Smoothly damp ship speed & amplitudes + low-pass filter dt so frame-time variance never jerks the hull
    this.smoothedDt = THREE.MathUtils.lerp(this.smoothedDt, Math.min(dt, 0.08), 0.25);
    this.currentShipSpeed = THREE.MathUtils.damp(
      this.currentShipSpeed,
      this.settings.shipSpeed,
      4.0,
      dt,
    );
    this.currentShipSwayAmp = THREE.MathUtils.damp(
      this.currentShipSwayAmp,
      this.settings.shipSwayAmp,
      3.5,
      dt,
    );
    this.currentShipSurgeAmp = THREE.MathUtils.damp(
      this.currentShipSurgeAmp,
      this.settings.shipSurgeAmp,
      3.5,
      dt,
    );

    const shipDt = this.smoothedDt * this.currentShipSpeed;
    this.shipTime += shipDt;

    // Advance gentle rock oscillation (1 rock = half-cycle PI: tilt left -> upright -> tilt right -> upright)
    const rockStep = shipDt * 1.15;
    this.shipRockPhase += rockStep;

    if (this.shipGustProgress < 0) {
      this.shipRockAccum += rockStep / Math.PI;
      if (this.shipRockAccum >= Math.max(1, this.settings.shipGustRocks)) {
        this.shipGustProgress = 0;
        this.shipRockAccum = 0;
      }
    } else {
      this.shipGustProgress += shipDt / 11.5;
      if (this.shipGustProgress >= 1.0) {
        this.shipGustProgress = -1;
        this.shipRockAccum = 0;
        this.shipGustDir = this.shipGustDir === -1 ? 1 : -1;
      }
    }

    const flatFwdX = -Math.sin(this.yaw);
    const flatFwdZ = -Math.cos(this.yaw);
    const flatRightX = -flatFwdZ;
    const flatRightZ = flatFwdX;

    const smoother01 = (x: number) => {
      const t = THREE.MathUtils.clamp(x, 0, 1);
      return t * t * t * (t * (t * 6 - 15) + 10);
    };

    let routeOffset = 0.0;
    if (this.shipGustProgress >= 0) {
      const p = this.shipGustProgress;
      let bell = 1.0;
      if (p < 0.35) {
        bell = smoother01(p / 0.35);
      } else if (p > 0.65) {
        bell = 1.0 - smoother01((p - 0.65) / 0.35);
      }
      routeOffset = this.shipGustDir * bell;
    }

    // Light continuous rocking while cruising straight or shifting sides
    const gentleSway = Math.sin(this.shipRockPhase * 0.45) * 0.14;
    const lateralNorm = routeOffset + gentleSway * (1.0 - 0.55 * Math.abs(routeOffset));

    // Continuous smooth approach & recede along view corridor
    const surgeWave = Math.sin(this.shipTime * 0.16);

    const shipDist = 256.0 + surgeWave * 76.0 * this.currentShipSurgeAmp;
    const lateral = lateralNorm * 86.0 * this.currentShipSwayAmp;

    const bobY =
      Math.sin(this.shipTime * 0.44) * 1.8 + Math.cos(this.shipTime * 0.29) * 1.1;
    const swellPitch = Math.sin(this.shipTime * 0.31) * 1.2;

    // Anchor ship just above the cloud peaks in central view
    const refPitch = modeCfg.targetPitch;
    const shipY = this.camPos.y + shipDist * Math.sin(refPitch) - 18.0 + bobY;

    const shipX = this.camPos.x + flatFwdX * shipDist + flatRightX * lateral;
    const shipZ = this.camPos.z + flatFwdZ * shipDist + flatRightZ * lateral;

    this.frigate.root.position.set(shipX, shipY, shipZ);

    // Bow (+Z) always points toward the central horizon point ahead
    const focalAhead = 96.0;
    const targetX = this.camPos.x + flatFwdX * (shipDist + focalAhead);
    const targetZ = this.camPos.z + flatFwdZ * (shipDist + focalAhead);
    this.frigate.root.lookAt(targetX, shipY + swellPitch, targetZ);

    // Gentle wave roll (1 rock = 1 side-to-side swing) + windward heel during gust
    const rollSwell = Math.sin(this.shipRockPhase) * 0.048;
    const heelAngle =
      rollSwell - lateralNorm * 0.085 * Math.min(this.currentShipSwayAmp, 1.5);
    this.frigate.root.rotateZ(heelAngle);

    // Sync lighting uniforms with atmospheric sky/sunset/moon state
    const elDeg = this.currentSunElevation;
    const fadeIn = 1.0 - THREE.MathUtils.smoothstep(elDeg, 1.5, 19.0);
    const twilightFade = THREE.MathUtils.smoothstep(elDeg, -5.8, -0.6);
    const sunsetWeight = THREE.MathUtils.clamp(fadeIn * twilightFade, 0.0, 1.0);
    const nightWeight = THREE.MathUtils.smoothstep(-_sunDir.y, -0.01, 0.095);

    const lowSunNorm = THREE.MathUtils.clamp((elDeg + 2.0) / 28.0, 0.0, 1.0);
    const sunIntensity = THREE.MathUtils.lerp(24.5, 20.0, lowSunNorm);

    this.frigate.uniforms.uTime.value = this.simTime * 0.35 + this.shipTime * 0.65;
    this.frigate.uniforms.uSunDir.value.copy(_sunDir);
    this.frigate.uniforms.uMoonDir.value.copy(_moonDir);
    this.frigate.uniforms.uSunColor.value.set(
      sunIntensity * 1.0,
      sunIntensity * 0.92,
      sunIntensity * 0.84,
    );
    this.frigate.uniforms.uSunsetWeight.value = sunsetWeight;
    this.frigate.uniforms.uNightWeight.value = nightWeight;
    this.frigate.uniforms.uSunsetPrimary.value.copy(
      this.raymarchMat.uniforms.uSunsetPrimary.value,
    );
    this.frigate.uniforms.uSunsetSecondary.value.copy(
      this.raymarchMat.uniforms.uSunsetSecondary.value,
    );
    this.frigate.uniforms.uCameraPos.value.copy(this.camera.position);
    this.frigate.uniforms.uCloudDepthTex.value = this.cloudRT.texture;
    this.frigate.setModelTransform(
      this.settings.shipModelScale,
      this.settings.shipModelYawDeg,
    );
    this.frigate.update(dt);
  }

  private tick = (): void => {
    if (this.disposed) return;

    const now = performance.now();
    const dt = Math.min((now - this.lastTime) * 0.001, 0.25);
    this.lastTime = now;
    this.simTime += dt;

    this.updateSolarState(dt);
    this.updateSunsetUniforms(dt);

    // Keyboard flight steering or heading lock
    const turnRate = 0.75 * dt;
    const altRate = 650 * dt;
    const manualSteer =
      this.keys.has('KeyA') ||
      this.keys.has('ArrowLeft') ||
      this.keys.has('KeyD') ||
      this.keys.has('ArrowRight');

    if (manualSteer && this.settings.flightDirection !== 'free') {
      this.settings.flightDirection = 'free';
      this.onFlightDirectionChange?.('free');
    }

    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) this.targetYaw += turnRate;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) this.targetYaw -= turnRate;

    const lockedAz = this.getTargetDirectionAzimuth();
    if (lockedAz !== null && !this.isDragging) {
      this.targetYaw = this.getClosestYawForAzimuth(lockedAz);
    }
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) {
      this.targetPitch = THREE.MathUtils.clamp(this.targetPitch + 0.45 * dt, -0.61, 0.44);
      this.reportPitchDeg(this.targetPitch);
    }
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) {
      this.targetPitch = THREE.MathUtils.clamp(this.targetPitch - 0.45 * dt, -0.61, 0.44);
      this.reportPitchDeg(this.targetPitch);
    }
    if (this.keys.has('Space') || this.keys.has('KeyE')) {
      this.targetAltitude = THREE.MathUtils.clamp(this.targetAltitude + altRate, 1450, 7800);
    }
    if (this.keys.has('ShiftLeft') || this.keys.has('KeyQ')) {
      this.targetAltitude = THREE.MathUtils.clamp(this.targetAltitude - altRate, 1450, 7800);
    }

    const yawDiff = this.targetYaw - this.yaw;
    this.yaw = THREE.MathUtils.damp(this.yaw, this.targetYaw, 4.5, dt);
    this.pitch = THREE.MathUtils.damp(this.pitch, this.targetPitch, 4.8, dt);

    const targetRoll = THREE.MathUtils.clamp(-yawDiff * 0.35, -0.20, 0.20);
    this.roll = THREE.MathUtils.damp(this.roll, targetRoll, 3.8, dt);

    const modeCfg = CAMERA_MODES.find((m) => m.id === this.settings.cameraMode) ?? CAMERA_MODES[0];
    const baseSpeed = 88.0 * modeCfg.speedMultiplier * this.settings.flightSpeed;
    _forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize();

    this.camPos.x += _forward.x * baseSpeed * dt;
    this.camPos.z += _forward.z * baseSpeed * dt;
    this.camPos.y = THREE.MathUtils.damp(this.camPos.y, this.targetAltitude, 2.4, dt);

    if (this.settings.autoEvolve) {
      // Only plans new fronts strictly beyond 70 km ahead; visible sky never morphs
      this.frontPlanner.update(this.camPos.x, this.camPos.z);
    }

    this.camera.position.set(this.camPos.x, this.camPos.y, this.camPos.z);
    this.camera.rotation.set(this.pitch, this.yaw, this.roll);
    this.camera.updateMatrixWorld(true);

    this.camera.matrixWorld.extractBasis(_camRight, _camUp, _camBack);
    _camForward.copy(_camBack).negate();
    this.currentLensEffect = THREE.MathUtils.damp(
      this.currentLensEffect,
      this.settings.lensEffect,
      6.0,
      dt,
    );
    this.currentLensBend = THREE.MathUtils.damp(
      this.currentLensBend,
      this.settings.lensBend,
      6.0,
      dt,
    );

    _viewProj.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    _invViewProj.copy(_viewProj).invert();

    this.raymarchMat.uniforms.uCameraPos.value.copy(this.camera.position);
    this.raymarchMat.uniforms.uCamRight.value.copy(_camRight);
    this.raymarchMat.uniforms.uCamUp.value.copy(_camUp);
    this.raymarchMat.uniforms.uCamForward.value.copy(_camForward);
    this.raymarchMat.uniforms.uAspect.value = this.camera.aspect;
    this.raymarchMat.uniforms.uLensEffect.value = this.currentLensEffect;
    this.raymarchMat.uniforms.uLensBend.value = this.currentLensBend;
    this.raymarchMat.uniforms.uInvViewProj.value.copy(_invViewProj);
    this.raymarchMat.uniforms.uTime.value = this.simTime;

    this.quadMesh.material = this.raymarchMat;
    this.renderer.setRenderTarget(this.cloudRT);
    this.renderer.render(this.quadScene, this.quadCamera);

    if (this.settings.shipEnabled) {
      this.updateFrigateMotion(dt);

      this.copyMat.uniforms.uTex.value = this.cloudRT.texture;
      this.quadMesh.material = this.copyMat;
      this.renderer.setRenderTarget(this.shipRT);
      this.renderer.render(this.quadScene, this.quadCamera);

      this.renderer.clearDepth();
      const prevAutoClear = this.renderer.autoClear;
      this.renderer.autoClear = false;
      this.renderer.render(this.frigate.scene, this.camera);
      this.renderer.autoClear = prevAutoClear;

      this.compositeMat.uniforms.uSceneTex.value = this.shipRT.texture;
    } else {
      this.compositeMat.uniforms.uSceneTex.value = this.cloudRT.texture;
    }

    this.compositeMat.uniforms.uLensEffect.value = this.currentLensEffect;
    this.quadMesh.material = this.compositeMat;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quadScene, this.quadCamera);

    if (this.settings.audioEnabled) {
      this.windAudio.update(baseSpeed / 96.0, this.camPos.y);
    }

    this.fpsAccum += dt;
    this.fpsFrames++;
    this.fpsEvalAccum += dt;
    this.fpsEvalFrames++;

    if (
      this.settings.shipQuality === 'auto' &&
      !this.isSoftwareGl &&
      this.fpsEvalAccum >= 3.2
    ) {
      const rollingFps = this.fpsEvalFrames / this.fpsEvalAccum;
      this.fpsEvalAccum = 0;
      this.fpsEvalFrames = 0;

      if (rollingFps < 22 && this.autoShipTier === 'high') {
        this.autoShipTier = 'medium';
        this.applyShipQuality('Авто · баланс под FPS');
      } else if (rollingFps < 19 && this.autoShipTier === 'medium') {
        this.autoShipTier = 'low';
        this.applyShipQuality('Авто · плавность кадра');
      } else if (
        rollingFps >= 54 &&
        !this.deviceProfile.isMobile &&
        this.autoShipTier === 'low' &&
        this.deviceProfile.tier !== 'low'
      ) {
        this.autoShipTier = 'medium';
        this.applyShipQuality('Авто · высокий запас FPS');
      } else if (
        rollingFps >= 55 &&
        this.autoShipTier === 'medium' &&
        this.deviceProfile.tier === 'high'
      ) {
        this.autoShipTier = 'high';
        this.applyShipQuality('Авто · максимальная детализация');
      }
    }

    this.telemetryTimer += dt;
    if (this.telemetryTimer >= 0.25) {
      if (this.fpsAccum > 0) {
        this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      }
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      this.telemetryTimer = 0;

      const headingDeg =
        ((THREE.MathUtils.radToDeg(Math.atan2(_forward.x, _forward.z)) % 360) + 360) % 360;
      const localCov = this.settings.autoEvolve
        ? this.frontPlanner.sampleCoverageAt(this.camPos.x, this.camPos.z)
        : this.settings.cloudCoverage;
      const upcomingRegimeLabel = this.settings.autoEvolve
        ? this.frontPlanner.getUpcomingRegimeLabel(
            this.camPos.x,
            this.camPos.z,
            _forward.x,
            _forward.z,
          )
        : 'Фиксирована';

      this.onTelemetry?.({
        altitudeMeters: Math.round(this.camPos.y),
        speedKnots: Math.round(baseSpeed * 1.94384),
        headingDeg: Math.round(headingDeg),
        fps: this.currentFps,
        solarTimeFormatted: formatSolarHour(this.currentSolarHour),
        sunElevationDeg: Math.round(this.currentSunElevation * 10) / 10,
        localCoveragePct: Math.round(localCov * 100),
        upcomingRegimeLabel,
      });
    }

    this.scheduleNextFrame();
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    const dom = this.renderer.domElement;
    window.removeEventListener('resize', this.handleResize);
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    dom.removeEventListener('webglcontextlost', this.handleContextLost);
    dom.removeEventListener('webglcontextrestored', this.handleContextRestored);

    this.cancelMoonLoad?.();
    this.windAudio.dispose();
    this.quadMesh.geometry.dispose();
    this.raymarchMat.dispose();
    this.copyMat.dispose();
    this.compositeMat.dispose();
    this.cloudRT.dispose();
    this.shipRT.dispose();
    this.frigate.dispose();
    this.baseNoiseTex.dispose();
    this.detailNoiseTex.dispose();
    this.weatherTex.dispose();
    this.blueNoiseTex.dispose();
    this.moonTex.dispose();
    this.frontPlanner.dispose();
    this.renderer.dispose();

    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
