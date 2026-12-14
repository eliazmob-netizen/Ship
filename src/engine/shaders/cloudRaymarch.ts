import { ATMOSPHERE_GLSL } from './atmosphere';

export const FULLSCREEN_VERTEX_GLSL = /* glsl */ `
precision highp float;
in vec3 position;
in vec2 uv;
out vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const CLOUD_RAYMARCH_FRAGMENT_GLSL = /* glsl */ `
precision highp float;
precision highp sampler3D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler3D uBaseNoise;
uniform sampler3D uDetailNoise;
uniform sampler2D uWeatherMap;
uniform sampler2D uRegimeMap;
uniform sampler2D uBlueNoise;

uniform vec3 uCameraPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform float uAspect;
uniform float uTanHalfFov;
uniform float uLensEffect;
uniform float uLensBend;
uniform mat4 uInvViewProj;
uniform vec3 uSunDir;
uniform float uSunIntensity;
uniform float uTime;
uniform float uCoverage;
uniform float uUseRegimeMap;
uniform float uRegimeSpan;
uniform float uDensity;
uniform int uMaxSteps;
uniform float uSunsetBeamIntensity;

${ATMOSPHERE_GLSL}

const float CLOUD_BASE_ALT = 1050.0;
const float CLOUD_TOP_MAX  = 4050.0;
const float HIGH_CIRRUS_ALT = 8600.0;

// MSFS Weather Map lookup: rigid world-space fronts + optional beyond-horizon planned regime grid
void weatherEnvelope(
  vec2 xz,
  out float outCov,
  out float outTopAlt,
  out float outType,
  out float outSpread
) {
  vec2 uv1 = xz * 0.000028;
  vec2 uv2 = vec2(xz.x * 0.8 - xz.y * 0.6, xz.x * 0.6 + xz.y * 0.8) * 0.000072 + vec2(0.37, 0.71);

  vec4 w1 = texture(uWeatherMap, uv1);
  vec4 w2 = texture(uWeatherMap, uv2);

  float localCoverage = (uUseRegimeMap > 0.5)
    ? texture(uRegimeMap, xz / uRegimeSpan).r
    : uCoverage;

  float rawCov = mix(w1.r, w2.r, 0.22);
  float covNorm = clamp((localCoverage - 0.05) / 0.95, 0.0, 1.0);
  float thresh = mix(0.62, -0.02, pow(covNorm, 1.22));
  outCov = clamp((rawCov - thresh) / 0.36, 0.0, 1.0);

  outType = clamp(mix(w1.g, w2.g, 0.30), 0.0, 1.0);
  outSpread = clamp(mix(w1.b, w2.b, 0.25), 0.0, 1.0);

  // Broad multi-tiered relief: low misty plains alongside rounded towering cumulus domes
  float spireBurst = smoothstep(0.55, 0.95, outType) * smoothstep(0.40, 0.88, w2.g);
  float heightScale = clamp(pow(outType, 1.28) * 0.82 + spireBurst * 0.20, 0.0, 1.0) * (0.38 + 0.62 * outCov);
  outTopAlt = mix(CLOUD_BASE_ALT + 500.0, CLOUD_TOP_MAX, heightScale);
}

// Rigid world-space MSFS volumetric cloud density (zero uTime morphing/boiling)
float sampleCloudDensity(
  vec3 p,
  float distToCam,
  float weatherCov,
  float localTopAlt,
  float cloudType,
  float spread,
  bool fullDetail,
  out float outHeightFrac
) {
  vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
  float alt = length(p - earthCenter) - EARTH_RADIUS;

  if (weatherCov <= 0.004 || alt < CLOUD_BASE_ALT || alt > localTopAlt) {
    outHeightFrac = 0.0;
    return 0.0;
  }

  float h = clamp((alt - CLOUD_BASE_ALT) / max(localTopAlt - CLOUD_BASE_ALT, 1.0), 0.0, 1.0);
  outHeightFrac = h;

  float baseFade = smoothstep(0.0, 0.09, h);
  float topStart = mix(0.28, 0.56, cloudType);
  float topFade = 1.0 - smoothstep(topStart, 1.0, h);
  // Broad rounded cumulus domes & soft stepped bastions (no sharp pointed spires)
  float spireFactor = smoothstep(0.40, 0.92, cloudType);
  float terracedTaper = mix(1.0, 1.0 - 0.14 * smoothstep(0.36, 0.95, h), spireFactor);
  float vProfile = baseFade * topFade * terracedTaper;
  if (vProfile <= 0.002) {
    return 0.0;
  }

  vec3 baseCoord = p;
  baseCoord.xz += vec2(h * 150.0, h * 80.0);
  vec4 baseSample = texture(uBaseNoise, baseCoord * 0.00031);
  // Isotropic cauliflower puff octave creates plump, billowing domes rather than needles
  vec4 puffSample = texture(uBaseNoise, baseCoord * 0.00050 + vec3(0.23, 0.08, 0.41));

  float macro = mix(baseSample.r, baseSample.a, 0.24 + 0.38 * smoothstep(0.42, 0.95, h) * spread);
  float bumps = baseSample.g * 0.58 + baseSample.b * 0.26 + puffSample.g * 0.16;
  float baseCloud = clamp(macro * 0.65 + bumps * 0.47, 0.0, 1.0);

  float towerBonus = smoothstep(0.45, 0.85, baseCloud) * spireFactor * smoothstep(0.25, 0.75, h) * 0.11;
  float shapeMask = (vProfile + towerBonus) * mix(0.45, 1.06, weatherCov);
  float baseField = baseCloud * 0.73 + shapeMask * 0.52 - 0.47;
  float baseDensity = clamp(baseField * 2.25, 0.0, 1.0);

  if (baseDensity <= 0.002) {
    return 0.0;
  }

  float dens = baseDensity;

  if (fullDetail && distToCam < 28000.0) {
    float detailFade = 1.0 - smoothstep(11000.0, 28000.0, distToCam);
    vec4 detailSample = texture(uDetailNoise, p * 0.0019 + vec3(0.0, h * 0.14, 0.0));
    float worleyDetail = detailSample.r * 0.52 + detailSample.g * 0.32 + detailSample.b * 0.16;
    float detailMix = mix(worleyDetail, detailSample.a, 0.24);
    float detailErode = clamp(1.0 - detailMix, 0.0, 1.0);

    float erodeWeight = 0.40 * detailFade * (1.0 - baseDensity * 0.42);
    dens = clamp((baseDensity - detailErode * erodeWeight) / max(1.0 - erodeWeight * 0.5, 0.12), 0.0, 1.0);
  }

  if (dens <= 0.001) {
    return 0.0;
  }

  float islandFeather = smoothstep(0.0, 0.24, weatherCov);
  float nearFade = smoothstep(90.0, 320.0, distToCam);
  float farFade = 1.0 - smoothstep(68000.0, 91000.0, distToCam);
  return dens * islandFeather * nearFade * farFade * uDensity * 0.056;
}

// 5-step long-reach shadow march (tracks Sun by day/sunset, Moon at night)
float lightMarch(vec3 p, vec3 sunDir, float distToCam) {
  float stepSizes[5];
  stepSizes[0] = 45.0;
  stepSizes[1] = 115.0;
  stepSizes[2] = 260.0;
  stepSizes[3] = 560.0;
  stepSizes[4] = 1150.0;

  float opticalDepth = 0.0;
  vec3 pos = p;
  float nightW = getNightWeight(sunDir);
  vec3 sunTrace = normalize(vec3(sunDir.x, max(sunDir.y, 0.045), sunDir.z));
  vec3 moonTrace = normalize(vec3(uMoonDir.x, max(uMoonDir.y, 0.06), uMoonDir.z));
  vec3 traceDir = normalize(mix(sunTrace, moonTrace, nightW));

  for (int i = 0; i < 5; i++) {
    pos += traceDir * stepSizes[i];
    float cov, topAlt, cType, spread, h;
    weatherEnvelope(pos.xz, cov, topAlt, cType, spread);
    if (cov > 0.004) {
      float d = sampleCloudDensity(
        pos,
        distToCam + stepSizes[i],
        cov,
        topAlt,
        cType,
        spread,
        false,
        h
      );
      opticalDepth += d * stepSizes[i];
    }
  }

  return opticalDepth;
}

float computeOceanCloudShadow(vec3 oceanPos, vec3 sunDir) {
  float nightW = getNightWeight(sunDir);
  vec3 activeLight = mix(sunDir, uMoonDir, nightW);
  if (activeLight.y <= -0.02) return 0.22;
  vec3 traceDir = normalize(vec3(activeLight.x, max(activeLight.y, 0.08), activeLight.z));
  float invY = 1.0 / traceDir.y;
  float tMid  = (CLOUD_BASE_ALT + 550.0) * invY;
  float tHigh = (CLOUD_BASE_ALT + 1350.0) * invY;

  vec3 p1 = oceanPos + traceDir * tMid;
  vec3 p2 = oceanPos + traceDir * tHigh;
  float c1, ta1, ct1, sp1, c2, ta2, ct2, sp2, h;
  weatherEnvelope(p1.xz, c1, ta1, ct1, sp1);
  weatherEnvelope(p2.xz, c2, ta2, ct2, sp2);

  float d1 = (c1 > 0.004) ? sampleCloudDensity(p1, 18000.0, c1, ta1, ct1, sp1, false, h) : 0.0;
  float d2 = (c2 > 0.004) ? sampleCloudDensity(p2, 18000.0, c2, ta2, ct2, sp2, false, h) : 0.0;
  float od = (d1 + d2) * 340.0;
  return mix(0.20, 1.0, exp(-od * 0.85));
}

// MSFS 3-Octave Multi-Scattering + Sunset & Silver-Moonlight Night Lighting
vec3 computeCloudLighting(
  float opticalDepthSun,
  float localDensity,
  float cosTheta,
  float cosMoon,
  float h,
  vec3 sunDir,
  vec3 sunCol,
  vec3 skyAmbientTop,
  vec3 skyAmbientHoriz
) {
  float nightW = getNightWeight(sunDir);
  float activeCos = mix(cosTheta, cosMoon, nightW);

  float ext0 = 1.00; float wt0 = 0.60; float g0 = 0.74;
  float ext1 = 0.34; float wt1 = 0.28; float g1 = 0.34;
  float ext2 = 0.10; float wt2 = 0.12; float g2 = 0.05;

  float p0 = henyeyGreenstein(activeCos, g0);
  float p1 = henyeyGreenstein(activeCos, g1);
  float p2 = henyeyGreenstein(activeCos, g2);

  float phase0 = clamp(mix(0.32, 1.38, clamp(p0 * 0.45, 0.0, 1.0)), 0.28, 1.48);
  float phase1 = clamp(mix(0.45, 1.12, clamp(p1 * 0.85, 0.0, 1.0)), 0.40, 1.18);
  float phase2 = 0.65 + 0.25 * clamp(p2 * 2.0, 0.0, 1.0);

  float powder = 1.0 - exp(-opticalDepthSun * 2.1 - localDensity * 18.0);
  float powderFactor = mix(0.76, 1.0, powder);

  float oct0 = wt0 * exp(-opticalDepthSun * ext0) * phase0 * powderFactor;
  float oct1 = wt1 * exp(-opticalDepthSun * ext1) * phase1;
  float oct2 = wt2 * exp(-opticalDepthSun * ext2) * phase2;

  float sunsetW = getSunsetWeight(sunDir);

  float sunAlign = clamp(cosTheta * 0.5 + 0.5, 0.0, 1.0);
  vec3 primaryRimTint = mix(vec3(1.0), uSunsetPrimary * 1.15, sunsetW);
  vec3 secondaryBounceTint = mix(vec3(1.0), uSunsetSecondary * 1.15, sunsetW);
  vec3 rimHighlight = mix(secondaryBounceTint, primaryRimTint, smoothstep(0.15, 0.85, sunAlign));

  float underglowMix = sunsetW * (1.0 - smoothstep(0.05, 0.75, h)) * 0.55;
  vec3 directColor0 = sunCol * mix(rimHighlight, uSunsetPrimary * 1.25, underglowMix);
  vec3 directColor1 = sunCol * mix(vec3(1.0), uSunsetSecondary * 1.18, sunsetW * 0.85);
  vec3 directColor2 = sunCol * mix(vec3(1.0), mix(uSunsetSecondary, uSunsetZenith * 2.2, 0.35), sunsetW * 0.75);

  vec3 dayDirect = (directColor0 * oct0 + directColor1 * oct1 + directColor2 * oct2) * 0.084;

  // Soft luminous silver-pearl & steel-indigo moonlit clouds
  float moonSoftScatter = exp(-opticalDepthSun * 0.36);
  float moonSilver = pow(max(cosMoon, 0.0), 6.0) * 0.55 + pow(max(cosMoon, 0.0), 22.0) * 0.45;
  float moonPhaseSoft = mix(0.45, 1.15, moonSoftScatter) * (0.65 + 0.35 * phase1);
  vec3 moonLightCol = mix(
    vec3(0.26, 0.46, 0.84),
    vec3(0.86, 0.94, 1.00),
    smoothstep(0.22, 0.90, moonSoftScatter)
  ) * (oct0 * 0.78 + oct1 * 0.85 + oct2 * 0.75 + moonPhaseSoft * 0.28 + moonSilver * oct0) * 0.62;
  vec3 direct = mix(dayDirect, moonLightCol, nightW);

  float sunVis = exp(-opticalDepthSun * 0.45);
  float ao = mix(0.32, 1.0, sunVis) * (0.44 + 0.56 * pow(h, 0.82));
  vec3 ambBase = mix(skyAmbientHoriz * 0.56, skyAmbientTop * 1.12, clamp(0.22 + 0.78 * h, 0.0, 1.0));
  vec3 dayFill = ambBase * vec3(0.84, 0.94, 1.12) + vec3(0.052, 0.100, 0.172) * clamp(sunDir.y * 2.0 + 0.30, 0.15, 1.0);
  vec3 sunsetShadowFill = mix(
    uSunsetZenith * 0.45,
    uSunsetSecondary * 0.32 + uSunsetZenith * 0.30,
    smoothstep(0.25, 0.95, h) * (0.4 + 0.6 * sunAlign)
  );
  vec3 twilightFill = mix(dayFill, max(dayFill * 0.48, sunsetShadowFill), sunsetW * 0.78);
  vec3 nightFill = mix(
    vec3(0.0036, 0.0092, 0.032),
    vec3(0.0240, 0.0520, 0.125),
    smoothstep(0.08, 0.92, h) * (0.45 + 0.55 * clamp(cosMoon * 0.5 + 0.5, 0.0, 1.0))
  );
  vec3 coolFill = mix(twilightFill, nightFill, nightW);

  return direct + coolFill * ao * mix(0.92, 1.0, nightW);
}

// High-altitude streaked cirrus veil (reflects vivid sunset rose/gold at dusk!)
vec3 applyHighCirrus(
  vec3 skyColor,
  vec3 ro,
  vec3 rd,
  vec3 sunDir,
  float sunIntensity,
  float cosTheta
) {
  vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
  float camAlt = length(ro - earthCenter) - EARTH_RADIUS;
  if (camAlt >= HIGH_CIRRUS_ALT - 100.0 || rd.y <= 0.015) return skyColor;

  vec2 hitCirrus = raySphereIntersect(ro, rd, earthCenter, EARTH_RADIUS + HIGH_CIRRUS_ALT);
  float tC = hitCirrus.y;
  if (tC <= 0.0 || tC > 130000.0) return skyColor;

  vec3 pC = ro + rd * tC;
  vec2 cuv1 = vec2(pC.x * 0.9 + pC.z * 0.45, -pC.x * 0.35 + pC.z * 1.15) * 0.000022;
  vec2 cuv2 = pC.xz * 0.000065 + vec2(0.19, 0.53);

  float wCirrus = texture(uWeatherMap, cuv1).a;
  float streak = texture(uBaseNoise, vec3(cuv2 * 3.5, 0.35)).a;
  float covScale = mix(0.55, 1.0, clamp(uCoverage, 0.0, 1.0));
  float mask = smoothstep(0.46, 0.86, wCirrus * 0.72 + streak * 0.44) * covScale;
  float horizFade = smoothstep(0.015, 0.14, rd.y) * (1.0 - smoothstep(75000.0, 128000.0, tC));
  float alpha = mask * horizFade * 0.32;

  if (alpha <= 0.002) return skyColor;

  float sunsetW = getSunsetWeight(sunDir);
  float nightW = getNightWeight(sunDir);
  alpha *= mix(1.0, 0.22, nightW);

  vec3 sunCol = getSunTransmittance(pC, normalize(vec3(sunDir.x, max(sunDir.y, 0.01), sunDir.z))) * sunIntensity;
  float fwd = 0.75 + 0.55 * pow(max(cosTheta, 0.0), 4.0);
  vec3 sunsetCirrusTint = mix(vec3(1.0), mix(uSunsetSecondary, uSunsetPrimary, pow(max(cosTheta * 0.5 + 0.5, 0.0), 2.0)) * 1.4, sunsetW);
  vec3 dayCirrusCol = sunCol * sunsetCirrusTint * fwd * 0.062 + mix(vec3(0.16, 0.24, 0.36), uSunsetSecondary * 0.35, sunsetW) * clamp(sunDir.y * 2.5 + 0.35, 0.10, 1.0);
  float moonGlow = pow(max(dot(rd, uMoonDir), 0.0), 4.0);
  vec3 nightCirrusCol = vec3(0.006, 0.018, 0.056) + vec3(0.048, 0.11, 0.26) * moonGlow;
  vec3 cirrusCol = mix(dayCirrusCol, nightCirrusCol, nightW);
  return mix(skyColor, cirrusCol, alpha);
}

// Fast 5-tap volumetric crepuscular sunbeams streaming through gaps between cloud banks
vec3 computeVolumetricSunbeams(
  vec3 ro,
  vec3 rd,
  vec3 sunDir,
  float maxDist,
  float cosTheta,
  float blueJitter
) {
  float sunsetW = getSunsetWeight(sunDir);
  float sunVis = smoothstep(-0.09, -0.01, sunDir.y);
  if (sunsetW <= 0.02 || cosTheta < 0.08 || sunVis <= 0.005) {
    return vec3(0.0);
  }

  float angularEnvelope = pow(clamp((cosTheta - 0.08) / 0.92, 0.0, 1.0), 2.2);
  float rayRange = clamp(maxDist, 6000.0, 42000.0);
  vec3 traceSun = normalize(vec3(sunDir.x, max(sunDir.y, 0.05), sunDir.z));
  float shaftSum = 0.0;

  for (int i = 0; i < 5; i++) {
    float frac = (float(i) + 0.25 + 0.5 * blueJitter) / 5.0;
    float t = frac * rayRange;
    vec3 p = ro + rd * t;

    // Sample shadow further along the solar ray to see if a cloud gap lets light stream through
    vec3 shadowPos = p + traceSun * 1650.0;
    float cov, topAlt, cType, spread;
    weatherEnvelope(shadowPos.xz, cov, topAlt, cType, spread);

    float blocked = 0.0;
    if (cov > 0.08) {
      float n = texture(uBaseNoise, shadowPos * 0.00030).r;
      blocked = smoothstep(0.18, 0.62, cov * 0.72 + n * 0.42);
    }

    float openBeam = 1.0 - blocked * 0.88;
    float heightMask = smoothstep(-0.08, 0.35, 1.0 - abs(p.y - 2400.0) / 3600.0);
    shaftSum += openBeam * heightMask * (0.65 + 0.35 * (1.0 - frac));
  }

  shaftSum /= 5.0;
  vec3 beamHue = mix(uSunsetSecondary, uSunsetPrimary, pow(max(cosTheta, 0.0), 1.6));
  float forwardBoost = 0.38 + 0.85 * pow(max(cosTheta, 0.0), 5.0);
  float nightW = getNightWeight(sunDir);
  return beamHue * shaftSum * angularEnvelope * forwardBoost * sunsetW * sunVis * uSunsetBeamIntensity * 0.16 * (1.0 - nightW);
}

void main() {
  vec2 p = (vUv * 2.0 - 1.0) * vec2(uAspect, 1.0);
  float r = length(p);
  vec2 dir2d = (r > 1e-5) ? (p / r) : vec2(0.0);
  float thetaRect = atan(r * uTanHalfFov);

  float lens = clamp(uLensEffect, 0.0, 1.0);
  float bend = clamp(uLensBend, -1.0, 1.0);
  float lensActive = smoothstep(0.0, 0.14, lens) * mix(0.45, 1.0, lens);

  vec2 pCloud = p;
  pCloud.y -= bend * 0.44 * (p.x * p.x) * lensActive;
  float rCloud = length(pCloud);
  vec2 dirCloud = (rCloud > 1e-5) ? (pCloud / rCloud) : vec2(0.0);

  float baseScale = mix(0.72, 0.56, max(bend, 0.0));
  float curveGain = 0.38 + max(bend, 0.0) * 0.44;
  float thetaTunnel = min(
    rCloud * mix(0.64, 1.16, lens) * (baseScale + curveGain * smoothstep(0.0, 1.55, rCloud)),
    2.28
  );
  float thetaCloud = mix(thetaRect, thetaTunnel, lensActive);

  vec3 radialAxis = dir2d.x * uCamRight + dir2d.y * uCamUp;
  vec3 radialCloud = dirCloud.x * uCamRight + dirCloud.y * uCamUp;
  vec3 rdRect  = normalize(cos(thetaRect) * uCamForward + sin(thetaRect) * radialAxis);
  vec3 rdCloud = normalize(cos(thetaCloud) * uCamForward + sin(thetaCloud) * radialCloud);
  vec3 ro = uCameraPos;

  vec3 sunDir = normalize(uSunDir);
  float cosThetaBg = dot(rdRect, sunDir);
  float cosThetaCloud = dot(rdCloud, sunDir);
  float cosMoonCloud = dot(rdCloud, uMoonDir);

  vec3 skyTransmittance;
  vec3 skyColor = computeSkyAndSun(ro, rdRect, sunDir, uSunIntensity, uTime, skyTransmittance);

  vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
  vec2 hitEarthBg = raySphereIntersect(ro, rdRect, earthCenter, EARTH_RADIUS);
  if (hitEarthBg.x <= 0.0) {
    skyColor = applyHighCirrus(skyColor, ro, rdRect, sunDir, uSunIntensity, cosThetaBg);
  }

  vec2 hitOuter = raySphereIntersect(ro, rdCloud, earthCenter, EARTH_RADIUS + CLOUD_TOP_MAX);
  vec2 hitInner = raySphereIntersect(ro, rdCloud, earthCenter, EARTH_RADIUS + CLOUD_BASE_ALT);
  vec2 hitEarthCloud = raySphereIntersect(ro, rdCloud, earthCenter, EARTH_RADIUS);

  float camAlt = length(ro - earthCenter) - EARTH_RADIUS;
  float tStart = 0.0;
  float tEnd = 0.0;

  if (camAlt > CLOUD_TOP_MAX) {
    if (hitOuter.x > 0.0) {
      tStart = hitOuter.x;
      tEnd = (hitInner.x > 0.0) ? hitInner.x : hitOuter.y;
    }
  } else if (camAlt < CLOUD_BASE_ALT) {
    if (hitInner.y > 0.0) {
      tStart = hitInner.y;
      tEnd = hitOuter.y;
    }
  } else {
    tStart = 0.0;
    tEnd = (hitInner.x > 0.0) ? min(hitInner.x, hitOuter.y) : hitOuter.y;
  }

  if (hitEarthCloud.x > 0.0) {
    tEnd = min(tEnd, hitEarthCloud.x);
  }

  float maxMarchDist = 92000.0;
  tEnd = min(tEnd, maxMarchDist);

  vec3 dummyTrans;
  vec3 skyTopAmbient = computeSkyOnly(ro, normalize(vec3(0.0, 1.0, 0.0)), sunDir, uSunIntensity, dummyTrans);
  vec3 horizonDir = normalize(vec3(rdCloud.x, 0.12, rdCloud.z));
  vec3 skyHorizAmbient = computeSkyOnly(ro, horizonDir, sunDir, uSunIntensity, dummyTrans);

  vec3 accumLight = vec3(0.0);
  float transmittance = 1.0;
  float weightedDist = 0.0;
  float totalWeight = 0.0;
  float firstCloudDist = 5000.0;

  float blue = texture(uBlueNoise, gl_FragCoord.xy / 64.0).r;

  if (tEnd > tStart + 1.0) {
    float stepScale = 64.0 / max(float(uMaxSteps), 32.0);
    float t = tStart + 34.0 * stepScale * blue;

    int maxIter = clamp(uMaxSteps + 40, 72, 128);
    for (int i = 0; i < 128; i++) {
      if (i >= maxIter || t >= tEnd || transmittance < 0.014) break;

      vec3 pos = ro + rdCloud * t;
      float alt = length(pos - earthCenter) - EARTH_RADIUS;
      float cov, topAlt, cType, spread;
      weatherEnvelope(pos.xz, cov, topAlt, cType, spread);

      if (cov <= 0.004 || alt > topAlt + 50.0 || alt < CLOUD_BASE_ALT - 30.0) {
        float coarseDt = clamp((135.0 + (t - tStart) * 0.038) * stepScale, 120.0, 1250.0);
        t += coarseDt;
        continue;
      }

      float fineDt = clamp((36.0 + (t - tStart) * 0.0045) * stepScale, 34.0, 175.0);
      float curDt = min(fineDt, max(tEnd - t, 1.0));

      float h;
      float density = sampleCloudDensity(pos, t, cov, topAlt, cType, spread, true, h);

      if (density > 0.00025) {
        float odSun = lightMarch(pos, sunDir, t);
        vec3 sunCol = getSunTransmittance(pos, sunDir) * uSunIntensity;

        vec3 luminance = computeCloudLighting(
          odSun,
          density,
          cosThetaCloud,
          cosMoonCloud,
          h,
          sunDir,
          sunCol,
          skyTopAmbient,
          skyHorizAmbient
        );

        float stepTrans = exp(-density * curDt);
        vec3 stepScatter = luminance * (1.0 - stepTrans);

        accumLight += transmittance * stepScatter;

        float w = transmittance * (1.0 - stepTrans);
        weightedDist += t * w;
        totalWeight += w;

        transmittance *= stepTrans;
        if (transmittance < 0.78 && firstCloudDist > 4999.0) {
          firstCloudDist = t;
        }
      }

      t += curDt;
    }
  }

  vec3 bgColor = skyColor;
  if (hitEarthBg.x > 0.0 && transmittance > 0.015) {
    vec3 oceanPos = ro + rdRect * hitEarthBg.x;
    float oceanShadow = computeOceanCloudShadow(oceanPos, sunDir);
    bgColor = shadeCalmOcean(ro, rdRect, hitEarthBg.x, sunDir, uSunIntensity, uTime, oceanShadow);
  }

  // Volumetric crepuscular sunbeams streaming through gaps in clouds
  float beamSpan = (totalWeight > 0.0005) ? min(weightedDist / totalWeight, 42000.0) : ((hitEarthBg.x > 0.0) ? min(hitEarthBg.x, 42000.0) : 42000.0);
  vec3 sunbeams = computeVolumetricSunbeams(ro, rdRect, sunDir, beamSpan, cosThetaBg, blue);
  float normCloudDepth = clamp(firstCloudDist / 5000.0, 0.0, 1.0);

  if (totalWeight > 0.0005) {
    float effDist = weightedDist / totalWeight;
    vec3 apTrans, apInScatter;
    computeAerialPerspective(ro, rdCloud, min(effDist, 82000.0), sunDir, uSunIntensity, apTrans, apInScatter);
    vec3 cloudFinal = accumLight * apTrans + apInScatter * (1.0 - transmittance);
    fragColor = vec4(bgColor * transmittance + cloudFinal + sunbeams * mix(0.35, 1.0, transmittance), normCloudDepth);
  } else {
    fragColor = vec4(bgColor + sunbeams, normCloudDepth);
  }
}
`;
