// Physically-Based Deep Cerulean / Sunset / August Starry Night Sky, Moon, Milky Way & Ocean (GLSL3)

export const ATMOSPHERE_GLSL = /* glsl */ `
const float EARTH_RADIUS = 6371000.0;
const float ATMO_RADIUS  = 6431000.0;
const float PI = 3.14159265359;

const vec3 BETA_RAYLEIGH = vec3(5.802e-6, 13.558e-6, 33.100e-6);
const float H_RAYLEIGH   = 8000.0;

const vec3 BETA_MIE_SCAT = vec3(0.850e-6);
const vec3 BETA_MIE_EXT  = vec3(0.980e-6);
const float H_MIE        = 1150.0;

const vec3 BETA_OZONE    = vec3(0.650e-6, 1.881e-6, 0.085e-6);

uniform sampler2D uMoonTex;
uniform vec3 uMoonDir;
uniform vec3 uSunsetPrimary;
uniform vec3 uSunsetSecondary;
uniform vec3 uSunsetZenith;
uniform vec3 uSunsetHorizon;
uniform float uSunsetAerosol;

float getSunsetWeight(vec3 sunDir) {
  float elDeg = degrees(asin(clamp(sunDir.y, -1.0, 1.0)));
  float fadeIn = 1.0 - smoothstep(1.5, 19.0, elDeg);
  float twilightFade = smoothstep(-5.8, -0.6, elDeg);
  return clamp(fadeIn * twilightFade, 0.0, 1.0);
}

float getNightWeight(vec3 sunDir) {
  return smoothstep(0.01, -0.095, sunDir.y);
}

vec2 raySphereIntersect(vec3 ro, vec3 rd, vec3 center, float radius) {
  vec3 oc = ro - center;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - radius * radius;
  float disc = b * b - c;
  if (disc < 0.0) return vec2(-1.0);
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

float rayleighPhase(float cosTheta) {
  return (3.0 / (16.0 * PI)) * (1.0 + cosTheta * cosTheta);
}

float henyeyGreenstein(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return (1.0 / (4.0 * PI)) * ((1.0 - g2) / pow(denom, 1.5));
}

// Fast seamless 3D hashes & value noise for stars, Milky Way dust lanes, and lunar maria
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float nightNoise3D(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);

  float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
}

float nightFbm3(vec3 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 4; i++) {
    v += a * nightNoise3D(p);
    p = p * 2.07 + vec3(13.1, 7.7, 19.3);
    a *= 0.48;
  }
  return v;
}

float nightFbm5(vec3 p) {
  float v = 0.0;
  float a = 0.50;
  for (int i = 0; i < 5; i++) {
    v += a * nightNoise3D(p);
    p = p * 2.09 + vec3(13.1, 7.7, 19.3);
    a *= 0.50;
  }
  return v;
}

float nightBillowFbm(vec3 p) {
  float v = 0.0;
  float a = 0.50;
  for (int i = 0; i < 5; i++) {
    float n = nightNoise3D(p);
    float ridge = 1.0 - abs(n * 2.0 - 1.0);
    v += a * (ridge * ridge);
    p = p * 2.13 + vec3(7.3, 15.9, 4.1);
    a *= 0.50;
  }
  return v;
}

vec3 starLatticeLayer(
  vec3 dir,
  float scale,
  float densityThresh,
  float pxAngle,
  float starPxSize,
  float haloSpread,
  bool withSparkle,
  float time
) {
  vec3 p = dir * scale;
  vec3 base = floor(p);
  float pxInCell = max(pxAngle * scale, 0.004);
  float sigma = clamp(pxInCell * starPxSize, 0.016, 0.072);
  float searchRad = min(sigma * haloSpread, 0.72);
  vec3 accum = vec3(0.0);

  for (int dz = -1; dz <= 1; dz++) {
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec3 cell = base + vec3(float(dx), float(dy), float(dz));
        vec3 rnd = hash33(cell);
        if (rnd.x < densityThresh) continue;

        vec3 starPt = cell + 0.22 + 0.56 * rnd;
        vec3 diff = p - starPt;
        float d = length(diff);
        if (d < searchRad) {
          float edgeFade = smoothstep(searchRad, searchRad * 0.18, d);
          float mag = pow(clamp((rnd.x - densityThresh) / (1.0 - densityThresh), 0.0, 1.0), 1.45);

          float coreSig = sigma * (0.52 + 0.58 * mag);
          float core = exp(-(d * d) / max(coreSig * coreSig, 1e-7));

          // Soft dreamy fairytale inner & outer bokeh aura
          float innerGlowSig = sigma * (1.65 + 1.45 * mag);
          float innerGlow = exp(-(d * d) / max(innerGlowSig * innerGlowSig, 1e-6)) * (0.28 + 0.55 * mag);
          float outerAura = exp(-d / max(sigma * (1.25 + 1.30 * mag), 1e-5)) * (0.14 + 0.42 * mag);

          float sparkle = 0.0;
          if (withSparkle && mag > 0.55) {
            vec3 sDir = normalize(starPt);
            vec3 refUp = (abs(sDir.y) > 0.96) ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
            vec3 sRight = normalize(cross(sDir, refUp));
            vec3 sUp = cross(sRight, sDir);
            float sx = dot(diff, sRight);
            float sy = dot(diff, sUp);
            float rayLen = sigma * (3.6 + 3.2 * mag);
            float rayThin = max(sigma * 0.36, 1e-5);
            float rH = exp(-abs(sy) / rayThin) * exp(-abs(sx) / rayLen);
            float rV = exp(-abs(sx) / rayThin) * exp(-abs(sy) / rayLen);
            sparkle = (rH + rV) * smoothstep(0.55, 0.95, mag) * 0.95;
          }

          vec3 iceWhite = vec3(0.95, 0.98, 1.00);
          vec3 sapphire = vec3(0.28, 0.74, 1.00);
          vec3 warmGold = vec3(1.00, 0.72, 0.28);
          vec3 haloTint = (rnd.y < 0.32)
            ? warmGold
            : ((rnd.y > 0.66) ? sapphire : vec3(0.76, 0.90, 1.00));

          float twinkle = 0.87 + 0.13 * sin(time * (1.25 + rnd.y * 1.95) + rnd.z * 62.83);
          vec3 coreCol = mix(haloTint, iceWhite, 0.85) * (core * (1.1 + 5.2 * mag) + sparkle * 1.4);
          vec3 auraCol = haloTint * (innerGlow + outerAura);
          accum += (coreCol + auraCol) * edgeFade * twinkle;
        }
      }
    }
  }
  return accum;
}

// Soft, dreamy indigo-azure Milky Way clouds in the upper-left sky (no gritty pixel noise)
vec3 computeMilkyWay(vec3 rd) {
  vec3 galNormal = normalize(vec3(0.473, -0.535, -0.700));
  vec3 galRight  = normalize(cross(vec3(0.0, 1.0, 0.0), galNormal));
  vec3 galFwd    = cross(galNormal, galRight);
  vec3 sagDir    = normalize(vec3(-0.74, 0.34, -0.58));

  float galLat = dot(rd, galNormal);
  float coreAng = acos(clamp(dot(rd, sagDir), -1.0, 1.0));
  float sagBoost = exp(-coreAng * coreAng * 3.8);

  float coreBand  = exp(-galLat * galLat * (9.5 - 4.0 * sagBoost));
  float outerGlow = exp(-galLat * galLat * 3.6) * 0.35;
  float bandEnv   = coreBand + outerGlow;
  if (bandEnv < 0.008) return vec3(0.0);

  vec3 galCoord = vec3(dot(rd, galRight), galLat * 1.15, dot(rd, galFwd));
  vec3 warp = vec3(
    nightFbm3(galCoord * 2.2 + vec3(1.3, 4.1, 2.7)),
    nightFbm3(galCoord * 2.2 + vec3(8.2, 1.9, 5.4)),
    nightFbm3(galCoord * 2.2 + vec3(3.7, 7.6, 0.9))
  ) - 0.5;
  vec3 p = galCoord + warp * 0.55;

  float macroClouds = nightFbm5(p * 2.8 + vec3(2.1, 0.7, 4.3));
  float billowWisps = nightBillowFbm(p * 4.8 + vec3(9.4, 3.2, 1.8));
  float softDetail  = nightFbm5(p * 9.5 + vec3(4.2, 6.8, 11.1));
  float cloudField  = macroClouds * 0.48 + billowWisps * 0.34 + softDetail * 0.18;

  float cloudMask = smoothstep(0.32, 0.78, cloudField);
  float knotMask  = smoothstep(0.55, 0.85, cloudField);

  // Soft dark cosmic dust pockets
  float dustFbm  = nightFbm5(p * 3.8 + vec3(5.3, 1.1, 8.2));
  float dustMask = smoothstep(0.48, 0.70, dustFbm) * exp(-galLat * galLat * 16.0);
  float visibleArm = bandEnv * cloudMask * (1.0 - dustMask * 0.82);

  vec3 deepIndigo = vec3(0.008, 0.032, 0.145);
  vec3 midAzure   = vec3(0.032, 0.125, 0.380);
  vec3 iceMist    = vec3(0.180, 0.360, 0.680);

  vec3 milkyCol = mix(deepIndigo, midAzure, smoothstep(0.25, 0.72, cloudField + sagBoost * 0.25));
  milkyCol = mix(milkyCol, iceMist, clamp(knotMask * (0.28 + 0.65 * sagBoost), 0.0, 0.85));

  return milkyCol * visibleArm * (0.72 + 0.75 * sagBoost);
}

vec3 evalMeteor(
  vec3 rd,
  float time,
  float pxAngle,
  float period,
  float phaseOffset,
  float activeDur,
  float slotSeed,
  float baseAz,
  bool lockAz
) {
  float shifted = time + phaseOffset;
  float localT = mod(shifted, period);
  if (localT > activeDur) return vec3(0.0);

  float cycleIdx = floor(shifted / period);
  vec3 rndA = hash33(vec3(slotSeed, cycleIdx * 1.73, 19.3));
  vec3 rndB = hash33(vec3(slotSeed * 3.17, cycleIdx * 2.41, 47.1));

  float az = lockAz ? (baseAz + (rndA.x - 0.5) * 0.72) : (rndA.x * 6.2831853);
  float el = mix(0.24, 0.80, rndA.y);
  vec3 pStart = normalize(vec3(cos(el) * sin(az), sin(el), cos(el) * cos(az)));

  // Fast hemisphere cull
  float cosS = dot(rd, pStart);
  if (cosS < 0.72) return vec3(0.0);

  vec3 pEast = normalize(cross(vec3(0.0, 1.0, 0.0), pStart));
  vec3 pNorth = cross(pStart, pEast);

  float slant = lockAz
    ? (mix(-0.75, 0.75, fract(cycleIdx * 0.618 + 0.15)) + (rndA.z - 0.5) * 0.35)
    : mix(-1.05, 1.05, rndA.z);
  vec3 mFwd = normalize(pEast * slant - pNorth * mix(0.58, 1.0, rndB.x));
  vec3 mSide = normalize(cross(pStart, mFwd));

  float along = atan(dot(rd, mFwd), cosS);
  float perp = asin(clamp(dot(rd, mSide), -1.0, 1.0));

  float u = clamp(localT / activeDur, 0.0, 1.0);
  float arcLen = mix(0.16, 0.33, rndB.y);
  float progress = 1.0 - pow(1.0 - u, 1.85);
  float head = arcLen * progress;
  float tailLen = mix(0.032, 0.165, pow(sin(u * PI), 0.7)) * (0.78 + 0.44 * rndB.z);

  float behind = head - along;
  if (behind < -0.025 || behind > tailLen + 0.015) return vec3(0.0);

  float tNorm = clamp(behind / max(tailLen, 1e-4), 0.0, 1.0);
  float sigmaPerp = max(pxAngle * mix(1.55, 0.36, tNorm), 0.00055);
  float crossProf = exp(-(perp * perp) / (sigmaPerp * sigmaPerp));

  // Crisp glowing meteor head + tapered ionized vapor tail
  float headDist = length(vec2(behind, perp));
  float headSig = max(pxAngle * 1.9, 0.00075);
  float headFlare = exp(-(headDist * headDist) / (headSig * headSig)) * 2.6;
  float headHalo = exp(-headDist / max(pxAngle * 5.5, 0.002)) * 0.45;

  float trailGate = smoothstep(-0.002, 0.004, behind) * smoothstep(tailLen, tailLen * 0.08, behind);
  float trailFlicker = 0.86 + 0.14 * sin(along * 170.0 + rndA.x * 40.0);
  float trailProf = pow(max(1.0 - tNorm, 0.0), 1.95) * trailGate * crossProf * trailFlicker;

  float lifeEnv = smoothstep(0.0, 0.16, u) * (1.0 - smoothstep(0.58, 1.0, u));
  float bright = mix(0.85, 1.45, rndB.z) * lifeEnv;

  vec3 headCol = vec3(1.00, 0.98, 0.90);
  vec3 tailTint = mix(vec3(0.48, 0.86, 1.00), vec3(1.00, 0.80, 0.46), smoothstep(0.35, 0.85, rndB.x));
  vec3 streakCol = headCol * (headFlare + headHalo) + mix(headCol, tailTint, smoothstep(0.05, 0.55, tNorm)) * trailProf * 1.45;
  return streakCol * bright;
}

vec3 computeMeteors(vec3 rd, float time, float pxAngle) {
  if (rd.y < 0.02) return vec3(0.0);
  vec3 total = vec3(0.0);

  // 4 staggered solitary shooting stars across random sky regions
  total += evalMeteor(rd, time, pxAngle, 7.9,  6.5, 1.15, 11.3, 0.0, false);
  total += evalMeteor(rd, time, pxAngle, 10.7, 2.8, 1.25, 27.9, 0.0, false);
  total += evalMeteor(rd, time, pxAngle, 13.4, 8.1, 1.10, 43.1, 0.0, false);
  total += evalMeteor(rd, time, pxAngle, 9.3,  4.4, 1.20, 61.7, 0.0, false);

  // Periodic Perseid-style cluster burst (several meteors streaking in loose succession)
  float burstPeriod = 19.0;
  float burstShift = time + 11.0;
  float burstCycle = floor(burstShift / burstPeriod);
  float burstLocal = mod(burstShift, burstPeriod);
  if (burstLocal < 6.8) {
    vec3 bRnd = hash33(vec3(burstCycle * 3.7, 89.2, 13.4));
    float radiantAz = bRnd.x * 6.2831853;
    for (int i = 0; i < 6; i++) {
      float fi = float(i);
      float delay = fi * 0.82 + hash31(vec3(fi, burstCycle, 5.1)) * 0.35;
      float slotAz = radiantAz + (i >= 4 ? 2.6 : 0.0);
      total += evalMeteor(rd, time, pxAngle, burstPeriod, 11.0 - delay, 1.15, 101.0 + fi * 17.0, slotAz, true);
    }
  }

  return total;
}

vec3 computeStarfield(vec3 rd, vec3 moonDir, float nightW, float time) {
  float pxAngle = clamp(length(fwidth(rd)), 0.0005, 0.003);
  if (nightW <= 0.01 || rd.y < -0.02) return vec3(0.0);

  float horizonFade = smoothstep(-0.01, 0.12, rd.y);
  float cosMoon = dot(rd, moonDir);
  // Mask stars cleanly up to the Full Moon disc edge (~4.15 deg)
  float moonMask = smoothstep(0.9975, 0.9967, cosMoon);

  // 4 lush fairytale star tiers: radiant hero stars -> luminous jewels -> bright -> sparkling dust
  vec3 s1 = starLatticeLayer(rd, 21.0, 0.918, pxAngle, 2.35, 6.2, true, time);
  vec3 s2 = starLatticeLayer(rd, 42.0, 0.888, pxAngle, 1.75, 4.6, false, time);
  vec3 s3 = starLatticeLayer(rd, 78.0, 0.858, pxAngle, 1.30, 3.6, false, time);
  vec3 s4 = starLatticeLayer(rd, 132.0, 0.840, pxAngle, 0.95, 3.0, false, time);

  vec3 milky = computeMilkyWay(rd);
  float milkyLuma = clamp(dot(milky, vec3(0.25, 0.5, 0.25)) * 2.2, 0.0, 1.0);
  vec3 stars = s1 * 1.35 + s2 * 0.82 + s3 * 0.48 + s4 * (0.24 + 0.42 * milkyLuma);
  vec3 meteors = computeMeteors(rd, time, pxAngle);

  float milkyMoonFade = mix(0.65, 1.0, smoothstep(0.99, 0.93, cosMoon));
  return (stars + meteors + milky * milkyMoonFade) * horizonFade * moonMask * nightW;
}

vec3 computeMoonAndGlow(vec3 rd, vec3 moonDir, vec3 sunDir, float nightW) {
  float vis = clamp(nightW * 1.15 + smoothstep(0.18, -0.02, sunDir.y) * 0.35, 0.0, 1.0);
  if (vis <= 0.01 || moonDir.y < -0.08) return vec3(0.0);

  float cosM = dot(rd, moonDir);
  float horizVis = smoothstep(-0.04, 0.03, rd.y);
  float moonRad = radians(4.15);
  float cosEdge = cos(moonRad);

  // Soft, luminous silver-ice & royal moonlight aura wrapping smoothly around the disc
  float innerHalo = pow(max(cosM, 0.0), 210.0) * 0.72;
  float midHalo   = pow(max(cosM, 0.0), 62.0) * 0.20;
  float wideGlow  = pow(max(cosM, 0.0), 14.0) * 0.038;
  vec3 glow = (
    vec3(0.78, 0.90, 1.00) * innerHalo +
    vec3(0.30, 0.58, 0.98) * midHalo +
    vec3(0.06, 0.20, 0.58) * wideGlow
  ) * vis * horizVis;

  if (cosM > cosEdge - 0.001) {
    vec3 mRight = normalize(cross(moonDir, vec3(0.0, 1.0, 0.0)));
    vec3 mUp    = cross(mRight, moonDir);
    vec2 localXY = vec2(dot(rd, mRight), dot(rd, mUp)) / sin(moonRad);
    float r2 = dot(localXY, localXY);

    if (r2 <= 1.0) {
      float nz = sqrt(max(1.0 - r2, 0.0));
      vec3 nMoon = normalize(localXY.x * mRight + localXY.y * mUp + nz * moonDir);

      // Sample 1024x1024 calibrated photographic Moon map (maria, Tycho rays, craters)
      vec2 moonUv = localXY * 0.5 + 0.5;
      float eps = 1.0 / 1024.0;
      vec3 moonSample = texture(uMoonTex, moonUv).rgb;
      float hL = texture(uMoonTex, moonUv - vec2(eps, 0.0)).g;
      float hR = texture(uMoonTex, moonUv + vec2(eps, 0.0)).g;
      float hD = texture(uMoonTex, moonUv - vec2(0.0, eps)).g;
      float hU = texture(uMoonTex, moonUv + vec2(0.0, eps)).g;

      vec3 bumpedN = normalize(nMoon + mRight * ((hL - hR) * 0.65) + mUp * ((hD - hU) * 0.65));
      float albedo = moonSample.r;
      float rays = moonSample.b;

      // Soft photographic contrast curve calibrated for AgX tone mapping
      float photoTone = pow(clamp(albedo, 0.0, 1.0), 1.32);

      // Gentle 3D Full Moon sphere rounding without darkening photographic maria
      vec3 lunarSun = normalize(moonDir * 0.985 + mRight * 0.14 + mUp * 0.10);
      float ndl = max(dot(bumpedN, lunarSun), 0.0);
      float macroShade = smoothstep(-0.30, 0.35, dot(nMoon, lunarSun));
      float lit = mix(0.84, 1.04, macroShade * (0.88 + 0.12 * ndl));

      // Neutral photographic lunar silver-ash maria & luminous pearl highlands
      vec3 mareSilver = vec3(0.24, 0.26, 0.31);
      vec3 highlandPearl = vec3(0.99, 0.99, 1.00);
      vec3 surfaceCol = mix(mareSilver, highlandPearl, photoTone);
      surfaceCol += vec3(0.96, 0.98, 1.00) * rays * 0.18;

      // Subtle atmospheric moonlight rim veil blending disc softly into halo
      float rimSoftGlow = pow(clamp(1.0 - nz, 0.0, 1.0), 3.0) * 0.34;
      float discAA = smoothstep(1.0, 0.974, sqrt(r2));
      vec3 moonCol = (surfaceCol * lit * 2.65 + vec3(0.86, 0.93, 1.00) * rimSoftGlow) * vis * horizVis;
      glow = mix(glow, moonCol, discAA);
    }
  }

  return glow;
}

vec3 atmoDensities(float h) {
  float hc = max(h, 150.0);
  float hr = exp(-hc / H_RAYLEIGH);
  float hm = exp(-hc / H_MIE);
  float ho = max(0.0, 1.0 - abs(hc - 24000.0) / 15000.0);
  return vec3(hr, hm, ho);
}

vec3 getSunTransmittance(vec3 pos, vec3 sunDir) {
  vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
  float alt = max(length(pos - earthCenter) - EARTH_RADIUS, 0.0);
  float horizonDip = -sqrt(2.0 * alt / EARTH_RADIUS);
  float relEl = sunDir.y - horizonDip;
  if (relEl < -0.13) return vec3(0.0);

  float sinEl = max(relEl + 0.055, 0.0);
  float airmass = clamp(1.0 / (sinEl + 0.03 * exp(-10.0 * sinEl)), 1.0, 22.0);

  float hr = exp(-alt / H_RAYLEIGH) * H_RAYLEIGH;
  float hm = exp(-alt / H_MIE) * H_MIE;
  float ho = max(0.0, 1.0 - max(alt - 24000.0, 0.0) / 15000.0) * 6500.0;

  vec3 tau = (BETA_RAYLEIGH * hr + BETA_MIE_EXT * hm + BETA_OZONE * ho) * airmass;
  float grazingFade = smoothstep(-0.125, -0.025, relEl);
  return exp(-tau) * grazingFade;
}

vec3 computeSkyOnly(
  vec3 ro,
  vec3 rd,
  vec3 sunDir,
  float sunIntensity,
  out vec3 outSkyTransmittance
) {
  vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
  vec2 atmoHit = raySphereIntersect(ro, rd, earthCenter, ATMO_RADIUS);
  vec2 earthHit = raySphereIntersect(ro, rd, earthCenter, EARTH_RADIUS);

  float tStart = max(atmoHit.x, 0.0);
  float tEnd = min(atmoHit.y, 160000.0);
  if (earthHit.x > 0.0) {
    tEnd = min(tEnd, earthHit.x);
  }

  if (tEnd <= tStart) {
    outSkyTransmittance = vec3(1.0);
    return vec3(0.0);
  }

  const int VIEW_STEPS = 6;
  float dt = (tEnd - tStart) / float(VIEW_STEPS);

  float cosTheta = dot(rd, sunDir);
  float phaseR = rayleighPhase(cosTheta);
  float phaseM = henyeyGreenstein(cosTheta, 0.80);

  vec3 totalR = vec3(0.0);
  vec3 totalM = vec3(0.0);
  vec3 viewOD = vec3(0.0);

  for (int i = 0; i < VIEW_STEPS; i++) {
    float t = tStart + (float(i) + 0.5) * dt;
    vec3 p = ro + rd * t;
    float alt = length(p - earthCenter) - EARTH_RADIUS;
    vec3 dens = atmoDensities(alt);

    viewOD += dens * dt;
    vec3 viewTrans = exp(-(BETA_RAYLEIGH * viewOD.x + BETA_MIE_EXT * viewOD.y + BETA_OZONE * viewOD.z));
    vec3 sunTrans = getSunTransmittance(p, sunDir);

    totalR += viewTrans * sunTrans * dens.x * dt;
    totalM += viewTrans * sunTrans * dens.y * dt;
  }

  outSkyTransmittance = exp(-(BETA_RAYLEIGH * viewOD.x + BETA_MIE_EXT * viewOD.y + BETA_OZONE * viewOD.z));

  float solarScatterFade = smoothstep(-0.085, 0.015, sunDir.y);
  vec3 sky = sunIntensity * (totalR * BETA_RAYLEIGH * phaseR + totalM * BETA_MIE_SCAT * phaseM) * solarScatterFade;

  float sunUp = clamp(sunDir.y * 2.5 + 0.30, 0.0, 1.0) * solarScatterFade;
  sky += vec3(0.010, 0.042, 0.115) * sunUp * (1.0 - outSkyTransmittance.b * 0.40);

  // Stylized sunset atmospheric dispersion + crisp twilight cobalt zenith
  float sunsetW = getSunsetWeight(sunDir);
  if (sunsetW > 0.001) {
    float horizMask = exp(-max(rd.y + 0.015, 0.0) * 10.5);
    float zenithMask = smoothstep(0.04, 0.48, max(rd.y, 0.0));
    float sunFocus = pow(clamp(cosTheta * 0.5 + 0.5, 0.0, 1.0), 3.0);
    float twilightDim = smoothstep(-0.10, -0.005, sunDir.y) * 0.65 + 0.35;

    vec3 sunsetGlow =
      uSunsetHorizon * horizMask * (0.14 + 0.86 * sunFocus) * 0.42 * uSunsetAerosol * twilightDim +
      uSunsetSecondary * horizMask * (1.0 - sunFocus) * 0.14 * twilightDim;

    float antiSun = pow(clamp(-cosTheta * 0.5 + 0.5, 0.0, 1.0), 2.2);
    float beltHeight = exp(-pow((rd.y - 0.050) / 0.065, 2.0));
    vec3 beltOfVenus = uSunsetSecondary * antiSun * beltHeight * 0.14 * twilightDim;

    vec3 twilightZenith = uSunsetZenith * (0.28 + 0.24 * twilightDim);
    sky = mix(sky, mix(sky * 0.65, twilightZenith, 0.65), zenithMask * sunsetW * 0.72);
    sky += (sunsetGlow + beltOfVenus) * sunsetW;
  }

  // Deep royal sapphire midnight-blue sky & soft matte misty indigo-slate horizon
  float nightW = getNightWeight(sunDir);
  if (nightW > 0.001) {
    float horizSoft = exp(-max(rd.y, 0.0) * 6.2);
    float matteVeil = exp(-max(rd.y, 0.0) * 18.0);
    float midBand = exp(-max(rd.y - 0.02, 0.0) * 2.8);
    float moonScatter = pow(clamp(dot(rd, uMoonDir) * 0.5 + 0.5, 0.0, 1.0), 3.2);

    vec3 zenithCol = vec3(0.00018, 0.00085, 0.0095);
    vec3 midCol    = vec3(0.00068, 0.00330, 0.0255);
    vec3 horizCol  = vec3(0.00320, 0.01120, 0.0460);
    vec3 matteHaze = vec3(0.00680, 0.01450, 0.0360);

    vec3 nightBase = mix(zenithCol, midCol, midBand);
    nightBase = mix(nightBase, horizCol, horizSoft);
    nightBase = mix(nightBase, matteHaze, matteVeil * 0.55);
    nightBase += vec3(0.0020, 0.0082, 0.0340) * moonScatter * (0.35 + 0.65 * horizSoft);
    sky += nightBase * nightW;
  }

  return sky;
}

vec3 computeSkyAndSun(
  vec3 ro,
  vec3 rd,
  vec3 sunDir,
  float sunIntensity,
  float time,
  out vec3 outSkyTransmittance
) {
  vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
  vec2 earthHit = raySphereIntersect(ro, rd, earthCenter, EARTH_RADIUS);
  vec3 sky = computeSkyOnly(ro, rd, sunDir, sunIntensity, outSkyTransmittance);

  if (earthHit.x <= 0.0) {
    if (sunDir.y > -0.05) {
      float cosTheta = dot(rd, sunDir);
      float sunCos = cos(radians(0.62));
      float disc = smoothstep(sunCos - 0.00014, sunCos + 0.00005, cosTheta);
      float innerHalo = pow(max(cosTheta, 0.0), 650.0) * 1.5;
      float midCorona = pow(max(cosTheta, 0.0), 64.0) * 0.07;

      float sunsetW = getSunsetWeight(sunDir);
      vec3 discTint = mix(vec3(1.0), uSunsetPrimary * 1.15, sunsetW * 0.85);
      float horizonVis = smoothstep(-0.045, 0.01, sunDir.y);
      sky += outSkyTransmittance * discTint * (disc * sunIntensity * 86.0 + (innerHalo + midCorona) * sunIntensity) * horizonVis;
    }

    float nightW = getNightWeight(sunDir);
    if (nightW > 0.01) {
      sky += computeStarfield(rd, uMoonDir, nightW, time);
      sky += computeMoonAndGlow(rd, uMoonDir, sunDir, nightW);
    }
  }

  return sky;
}

void computeAerialPerspective(
  vec3 ro,
  vec3 rd,
  float dist,
  vec3 sunDir,
  float sunIntensity,
  out vec3 transmittance,
  out vec3 inScatter
) {
  vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
  vec3 pMid = ro + rd * (dist * 0.5);
  float altMid = length(pMid - earthCenter) - EARTH_RADIUS;
  vec3 dens = atmoDensities(altMid);
  vec3 od = dens * dist;

  transmittance = exp(-(BETA_RAYLEIGH * od.x + BETA_MIE_EXT * od.y + BETA_OZONE * od.z));

  float cosTheta = dot(rd, sunDir);
  float phaseR = rayleighPhase(cosTheta);
  float phaseM = henyeyGreenstein(cosTheta, 0.72);
  vec3 sunTrans = getSunTransmittance(pMid, sunDir);
  vec3 midTrans = sqrt(transmittance);

  float solarScatterFade = smoothstep(-0.065, 0.015, sunDir.y);
  inScatter = sunIntensity * midTrans * sunTrans * (dens.x * dist * BETA_RAYLEIGH * phaseR + dens.y * dist * BETA_MIE_SCAT * phaseM) * solarScatterFade;

  float sunsetW = getSunsetWeight(sunDir);
  if (sunsetW > 0.001) {
    float distFrac = smoothstep(10000.0, 58000.0, dist);
    float sunAlign = pow(clamp(cosTheta * 0.5 + 0.5, 0.0, 1.0), 2.2);
    float twilightDim = smoothstep(-0.10, 0.0, sunDir.y) * 0.75 + 0.25;
    vec3 hazeTint = mix(uSunsetZenith * 0.55, uSunsetHorizon, sunAlign * 0.7) * 0.032 * uSunsetAerosol * twilightDim;
    inScatter += hazeTint * distFrac * sunsetW * (1.0 - transmittance.b * 0.5);
  }

  float nightW = getNightWeight(sunDir);
  if (nightW > 0.001) {
    // At night, prevent Rayleigh blue-extinction from yellowing distant clouds/ocean;
    // instead fade smoothly into a soft, matte misty indigo-slate horizon veil.
    float neutralExt = clamp(dot(transmittance, vec3(0.28, 0.44, 0.28)), 0.16, 1.0);
    vec3 coolNightTrans = vec3(neutralExt * 0.94, neutralExt * 0.98, min(neutralExt * 1.05, 1.0));
    transmittance = mix(transmittance, coolNightTrans, nightW);

    float distFrac = smoothstep(7000.0, 62000.0, dist);
    float matteMist = smoothstep(18000.0, 76000.0, dist);
    vec3 nightMistCol = mix(vec3(0.0024, 0.0068, 0.024), vec3(0.0052, 0.0115, 0.032), matteMist);
    inScatter += nightMistCol * distFrac * nightW;
  }
}

// Calm deep-blue & moonlit ocean swells
float oceanHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float oceanNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(oceanHash(i), oceanHash(i + vec2(1.0, 0.0)), u.x),
    mix(oceanHash(i + vec2(0.0, 1.0)), oceanHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float oceanHeight(vec2 p, float t) {
  float h = 0.0;
  h += 0.52 * oceanNoise(p * 0.0055 + vec2(t * 0.14, t * 0.09));
  h += 0.31 * oceanNoise(p * 0.0160 - vec2(t * 0.20, -t * 0.12));
  h += 0.17 * oceanNoise(p * 0.0420 + vec2(-t * 0.25, t * 0.21));
  return h;
}

vec3 shadeCalmOcean(
  vec3 ro,
  vec3 rd,
  float tHit,
  vec3 sunDir,
  float sunIntensity,
  float time,
  float cloudShadow
) {
  vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
  vec3 hitPos = ro + rd * tHit;
  vec3 up = normalize(hitPos - earthCenter);

  float waveSlope = exp(-tHit * 0.000024) * 2.8 + 0.30;
  float eps = 7.0;
  float h0 = oceanHeight(hitPos.xz, time);
  float hx = oceanHeight(hitPos.xz + vec2(eps, 0.0), time);
  float hz = oceanHeight(hitPos.xz + vec2(0.0, eps), time);
  vec3 N = normalize(up + vec3(((h0 - hx) / eps) * waveSlope, 0.0, ((h0 - hz) / eps) * waveSlope));

  vec3 V = -rd;
  float ndv = max(dot(N, V), 0.001);
  float ndl = max(dot(N, sunDir), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

  vec3 sunCol = getSunTransmittance(hitPos, sunDir) * sunIntensity;
  float sunsetW = getSunsetWeight(sunDir);
  float nightW = getNightWeight(sunDir);
  float sunUp = clamp(sunDir.y * 2.5 + 0.25, 0.04, 1.0);
  vec3 deepWater = vec3(0.0015, 0.009, 0.032);
  vec3 waterScatter = deepWater * (sunCol * ndl * cloudShadow * 0.45 + vec3(0.12, 0.28, 0.50) * sunUp + vec3(0.04, 0.12, 0.36) * nightW);

  vec3 R = reflect(rd, N);
  if (dot(R, up) < 0.015) {
    R = normalize(R + up * 0.08);
  }
  vec3 reflTrans;
  vec3 skyRefl = computeSkyOnly(hitPos + up * 5.0, R, sunDir, sunIntensity, reflTrans);
  if (nightW > 0.01) {
    float oceanDistFade = exp(-tHit * 0.000028);
    skyRefl += computeMilkyWay(R) * 0.38 * oceanDistFade * nightW;
  }

  // Shimmering GGX sun-path
  vec3 H = normalize(V + normalize(vec3(sunDir.x, max(sunDir.y, 0.02), sunDir.z)));
  float ndh = max(dot(N, H), 0.0);
  float rough = mix(0.032, 0.085, clamp(tHit / 65000.0, 0.0, 1.0));
  float a2 = rough * rough;
  float denom = (ndh * ndh * (a2 - 1.0) + 1.0);
  float D = a2 / max(PI * denom * denom, 1e-5);
  vec3 specTint = mix(vec3(1.0), uSunsetPrimary * 1.25, sunsetW * 0.85);
  float grazingSun = smoothstep(-0.04, 0.05, sunDir.y);
  vec3 specSun = sunCol * specTint * D * 0.36 * cloudShadow * max(ndl, 0.08 * sunsetW) * grazingSun;

  // Luminous silver-pearl & ice-blue lunar reflection path across the calm ocean
  vec3 specMoon = vec3(0.0);
  if (nightW > 0.01 && uMoonDir.y > 0.01) {
    vec3 Hm = normalize(V + uMoonDir);
    float ndhm = max(dot(N, Hm), 0.0);
    float mDenom = (ndhm * ndhm * (a2 - 1.0) + 1.0);
    float Dm = a2 / max(PI * mDenom * mDenom, 1e-5);
    float ndlMoon = max(dot(N, uMoonDir), 0.0);
    specMoon = vec3(0.84, 0.92, 1.00) * Dm * 0.30 * cloudShadow * ndlMoon * nightW;
  }

  vec3 oceanLocal = mix(waterScatter, skyRefl * 0.88, clamp(fresnel * 0.76, 0.0, 0.86)) + specSun + specMoon;

  vec3 apTrans, apInScatter;
  computeAerialPerspective(ro, rd, min(tHit, 58000.0), sunDir, sunIntensity, apTrans, apInScatter);
  vec3 horizonBlend = computeSkyOnly(ro, normalize(vec3(rd.x, 0.005, rd.z)), sunDir, sunIntensity, reflTrans);
  float farOceanFade = smoothstep(42000.0, 82000.0, tHit);
  return mix(oceanLocal * apTrans + apInScatter, horizonBlend, farOceanFade);
}
`;
