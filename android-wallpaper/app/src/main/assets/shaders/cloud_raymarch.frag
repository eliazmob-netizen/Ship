#version 300 es
precision highp float;
precision mediump int;
precision highp sampler3D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler3D uBaseNoise;
uniform sampler3D uDetailNoise;
uniform sampler2D uWeatherMap;
uniform sampler2D uBlueNoise;
uniform sampler2D uMoonTex;

uniform vec3 uCameraPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform float uAspect;
uniform float uTanHalfFov;
uniform float uLensEffect;
uniform float uLensBend;

uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uSunIntensity;
uniform float uTime;
uniform float uCoverage;
uniform float uDensity;
uniform int uMaxSteps;
uniform vec3 uSkyTopAmb;

uniform vec3 uSunsetPrimary;
uniform vec3 uSunsetSecondary;
uniform vec3 uSunsetZenith;
uniform vec3 uSunsetHorizon;
uniform float uSunsetBeamIntensity;
uniform float uSunsetAerosol;

const float EARTH_RADIUS = 6371000.0;
const float ATMO_RADIUS  = 6431000.0;
const float PI = 3.14159265359;
const float CLOUD_BASE_ALT = 1050.0;
const float CLOUD_TOP_MAX  = 4050.0;
const float HIGH_CIRRUS_ALT = 8600.0;

const vec3 BETA_RAYLEIGH = vec3(5.802e-6, 13.558e-6, 33.100e-6);
const float H_RAYLEIGH   = 8000.0;
const vec3 BETA_MIE_SCAT = vec3(0.850e-6);
const vec3 BETA_MIE_EXT  = vec3(0.980e-6);
const float H_MIE        = 1150.0;
const vec3 BETA_OZONE    = vec3(0.650e-6, 1.881e-6, 0.085e-6);

mediump float getSunsetWeight(vec3 sunDir) {
    mediump float elDeg = degrees(asin(clamp(sunDir.y, -1.0, 1.0)));
    mediump float fadeIn = 1.0 - smoothstep(1.5, 19.0, elDeg);
    mediump float twilightFade = smoothstep(-5.8, -0.6, elDeg);
    return clamp(fadeIn * twilightFade, 0.0, 1.0);
}

mediump float getNightWeight(vec3 sunDir) {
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

mediump float rayleighPhase(mediump float cosTheta) {
    return (3.0 / (16.0 * PI)) * (1.0 + cosTheta * cosTheta);
}

mediump float henyeyGreenstein(mediump float cosTheta, mediump float g) {
    mediump float g2 = g * g;
    mediump float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
    return (1.0 / (4.0 * PI)) * ((1.0 - g2) / (denom * sqrt(denom)));
}

vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
}

mediump vec3 computeStarfieldLite(vec3 rd, vec3 moonDir, mediump float nightW, float time) {
    if (nightW <= 0.01 || rd.y < -0.02) return vec3(0.0);
    mediump float horizFade = smoothstep(-0.01, 0.14, rd.y);
    mediump float cosMoon = dot(rd, moonDir);
    mediump float moonMask = smoothstep(0.9975, 0.9967, cosMoon);

    vec3 p1 = rd * 44.0;
    vec3 cell1 = floor(p1);
    vec3 rnd1 = hash33(cell1);
    vec3 accum = vec3(0.0);
    if (rnd1.x > 0.80) {
        vec3 starPt = cell1 + 0.24 + 0.52 * rnd1;
        mediump float d = length(p1 - starPt);
        mediump float mag = clamp((rnd1.x - 0.80) / 0.20, 0.0, 1.0);
        mediump float core = exp(-(d * d) * 280.0);
        mediump float aura = exp(-(d * d) * 34.0) * (0.28 + 0.35 * mag);
        mediump float twinkle = 0.84 + 0.16 * sin(time * (1.4 + rnd1.y * 2.2) + rnd1.z * 62.0);
        mediump vec3 tint = mix(vec3(0.68, 0.86, 1.0), vec3(1.0, 0.82, 0.54), step(0.62, rnd1.y));
        accum += tint * (core * (1.8 + 1.8 * mag) + aura) * twinkle;
    }

    vec3 p2 = rd * 96.0 + vec3(11.3, 5.7, 19.1);
    vec3 cell2 = floor(p2);
    vec3 rnd2 = hash33(cell2);
    if (rnd2.x > 0.84) {
        vec3 starPt2 = cell2 + 0.26 + 0.48 * rnd2;
        mediump float d2 = length(p2 - starPt2);
        mediump float core2 = exp(-(d2 * d2) * 320.0);
        mediump float twinkle2 = 0.86 + 0.14 * sin(time * (1.9 + rnd2.y * 2.1) + rnd2.z * 48.0);
        accum += vec3(0.84, 0.92, 1.0) * core2 * 1.35 * twinkle2;
    }

    vec3 galNormal = normalize(vec3(0.473, -0.535, -0.700));
    mediump float galLat = dot(rd, galNormal);
    mediump float band = exp(-galLat * galLat * 6.5);
    mediump float sagBoost = exp(-pow(acos(clamp(dot(rd, normalize(vec3(-0.74, 0.34, -0.58))), -1.0, 1.0)), 2.0) * 3.8);
    mediump vec3 milky = mix(vec3(0.018, 0.064, 0.22), vec3(0.06, 0.18, 0.44), sagBoost) * band * (0.48 + 0.45 * sagBoost);

    return (accum + milky) * horizFade * moonMask * nightW;
}

mediump vec3 computeMoonAndGlow(vec3 rd, vec3 moonDir, vec3 sunDir, mediump float nightW) {
    mediump float vis = clamp(nightW * 1.15 + smoothstep(0.18, -0.02, sunDir.y) * 0.35, 0.0, 1.0);
    if (vis <= 0.01 || moonDir.y < -0.08) return vec3(0.0);

    mediump float cosM = dot(rd, moonDir);
    mediump float horizVis = smoothstep(-0.04, 0.03, rd.y);
    float moonRad = radians(4.0);
    float cosEdge = cos(moonRad);

    mediump vec3 glow = (
        vec3(0.78, 0.90, 1.00) * pow(max(cosM, 0.0), 200.0) * 0.70 +
        vec3(0.30, 0.58, 0.98) * pow(max(cosM, 0.0), 56.0) * 0.18 +
        vec3(0.06, 0.20, 0.58) * pow(max(cosM, 0.0), 14.0) * 0.036
    ) * vis * horizVis;

    if (cosM > cosEdge - 0.001) {
        vec3 mRight = normalize(cross(moonDir, vec3(0.0, 1.0, 0.0)));
        vec3 mUp = cross(mRight, moonDir);
        vec2 localXY = vec2(dot(rd, mRight), dot(rd, mUp)) / sin(moonRad);
        float r2 = dot(localXY, localXY);
        if (r2 <= 1.0) {
            vec2 moonUv = localXY * 0.5 + 0.5;
            mediump float albedo = texture(uMoonTex, moonUv).r;
            mediump vec3 surf = mix(vec3(0.24, 0.26, 0.31), vec3(0.99, 0.99, 1.00), pow(clamp(albedo, 0.0, 1.0), 1.3));
            mediump float discAA = smoothstep(1.0, 0.972, sqrt(r2));
            glow = mix(glow, surf * 2.4 * vis * horizVis, discAA);
        }
    }
    return glow;
}

vec3 atmoDensities(float h) {
    float hc = max(h, 150.0);
    return vec3(
        exp(-hc / H_RAYLEIGH),
        exp(-hc / H_MIE),
        max(0.0, 1.0 - abs(hc - 24000.0) / 15000.0)
    );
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
    return exp(-tau) * smoothstep(-0.125, -0.025, relEl);
}

vec3 computeSkyOnly(vec3 ro, vec3 rd, vec3 sunDir, float sunIntensity, out vec3 outSkyTrans) {
    vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
    vec2 atmoHit = raySphereIntersect(ro, rd, earthCenter, ATMO_RADIUS);
    vec2 earthHit = raySphereIntersect(ro, rd, earthCenter, EARTH_RADIUS);
    float tStart = max(atmoHit.x, 0.0);
    float tEnd = min(atmoHit.y, 140000.0);
    if (earthHit.x > 0.0) tEnd = min(tEnd, earthHit.x);

    if (tEnd <= tStart) {
        outSkyTrans = vec3(1.0);
        return vec3(0.0);
    }

    const int VIEW_STEPS = 4;
    float dt = (tEnd - tStart) / float(VIEW_STEPS);
    mediump float cosTheta = dot(rd, sunDir);
    mediump float phaseR = rayleighPhase(cosTheta);
    mediump float phaseM = henyeyGreenstein(cosTheta, 0.80);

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

    outSkyTrans = exp(-(BETA_RAYLEIGH * viewOD.x + BETA_MIE_EXT * viewOD.y + BETA_OZONE * viewOD.z));
    mediump float solarScatterFade = smoothstep(-0.085, 0.015, sunDir.y);
    vec3 sky = sunIntensity * (totalR * BETA_RAYLEIGH * phaseR + totalM * BETA_MIE_SCAT * phaseM) * solarScatterFade;

    mediump float sunUp = clamp(sunDir.y * 2.5 + 0.30, 0.0, 1.0) * solarScatterFade;
    sky += vec3(0.010, 0.042, 0.115) * sunUp * (1.0 - outSkyTrans.b * 0.40);

    mediump float sunsetW = getSunsetWeight(sunDir);
    if (sunsetW > 0.001) {
        mediump float horizMask = exp(-max(rd.y + 0.015, 0.0) * 10.5);
        mediump float zenithMask = smoothstep(0.04, 0.48, max(rd.y, 0.0));
        mediump float sunFocus = pow(clamp(cosTheta * 0.5 + 0.5, 0.0, 1.0), 3.0);
        mediump float twilightDim = smoothstep(-0.10, -0.005, sunDir.y) * 0.65 + 0.35;

        vec3 sunsetGlow =
            uSunsetHorizon * horizMask * (0.14 + 0.86 * sunFocus) * 0.42 * uSunsetAerosol * twilightDim +
            uSunsetSecondary * horizMask * (1.0 - sunFocus) * 0.14 * twilightDim;

        float antiSun = pow(clamp(-cosTheta * 0.5 + 0.5, 0.0, 1.0), 2.2);
        float beltHeight = exp(-pow((rd.y - 0.050) / 0.065, 2.0));
        vec3 beltOfVenus = uSunsetSecondary * antiSun * beltHeight * 0.14 * twilightDim;

        sky = mix(sky, mix(sky * 0.65, uSunsetZenith * (0.28 + 0.24 * twilightDim), 0.65), zenithMask * sunsetW * 0.72);
        sky += (sunsetGlow + beltOfVenus) * sunsetW;
    }

    mediump float nightW = getNightWeight(sunDir);
    if (nightW > 0.001) {
        mediump float horizSoft = exp(-max(rd.y, 0.0) * 6.2);
        mediump float midBand = exp(-max(rd.y - 0.02, 0.0) * 2.8);
        vec3 nightBase = mix(vec3(0.0002, 0.0009, 0.0095), vec3(0.0008, 0.0038, 0.028), midBand);
        nightBase = mix(nightBase, vec3(0.0040, 0.0120, 0.046), horizSoft);
        sky += nightBase * nightW;
    }
    return sky;
}

vec3 computeSkyAndSun(vec3 ro, vec3 rd, vec3 sunDir, float sunIntensity, float time, out vec3 outSkyTrans) {
    vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
    vec2 earthHit = raySphereIntersect(ro, rd, earthCenter, EARTH_RADIUS);
    vec3 sky = computeSkyOnly(ro, rd, sunDir, sunIntensity, outSkyTrans);

    if (earthHit.x <= 0.0) {
        mediump float sunsetW = getSunsetWeight(sunDir);
        mediump float nightW = getNightWeight(sunDir);
        mediump float cosTheta = dot(rd, sunDir);
        if (sunDir.y > -0.05) {
            float sunCos = cos(radians(0.65));
            float disc = smoothstep(sunCos - 0.00018, sunCos + 0.00006, cosTheta);
            float innerHalo = pow(max(cosTheta, 0.0), 520.0) * 1.4;
            float midCorona = pow(max(cosTheta, 0.0), 56.0) * 0.065;
            vec3 discTint = mix(vec3(1.0), uSunsetPrimary * 1.15, sunsetW * 0.85);
            float horizonVis = smoothstep(-0.045, 0.01, sunDir.y);
            sky += outSkyTrans * discTint * (disc * sunIntensity * 82.0 + (innerHalo + midCorona) * sunIntensity) * horizonVis;
        }
        if (nightW > 0.01) {
            sky += computeStarfieldLite(rd, uMoonDir, nightW, time);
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

    mediump float cosTheta = dot(rd, sunDir);
    mediump float phaseR = rayleighPhase(cosTheta);
    mediump float phaseM = henyeyGreenstein(cosTheta, 0.72);
    vec3 sunTrans = getSunTransmittance(pMid, sunDir);
    vec3 midTrans = sqrt(transmittance);

    mediump float solarScatterFade = smoothstep(-0.065, 0.015, sunDir.y);
    inScatter = sunIntensity * midTrans * sunTrans * (dens.x * dist * BETA_RAYLEIGH * phaseR + dens.y * dist * BETA_MIE_SCAT * phaseM) * solarScatterFade;

    mediump float sunsetW = getSunsetWeight(sunDir);
    if (sunsetW > 0.001) {
        float distFrac = smoothstep(10000.0, 58000.0, dist);
        float sunAlign = pow(clamp(cosTheta * 0.5 + 0.5, 0.0, 1.0), 2.2);
        float twilightDim = smoothstep(-0.10, 0.0, sunDir.y) * 0.75 + 0.25;
        vec3 hazeTint = mix(uSunsetZenith * 0.55, uSunsetHorizon, sunAlign * 0.7) * 0.032 * uSunsetAerosol * twilightDim;
        inScatter += hazeTint * distFrac * sunsetW * (1.0 - transmittance.b * 0.5);
    }

    mediump float nightW = getNightWeight(sunDir);
    if (nightW > 0.001) {
        float neutralExt = clamp(dot(transmittance, vec3(0.28, 0.44, 0.28)), 0.16, 1.0);
        vec3 coolNightTrans = vec3(neutralExt * 0.94, neutralExt * 0.98, min(neutralExt * 1.05, 1.0));
        transmittance = mix(transmittance, coolNightTrans, nightW);

        float distFrac = smoothstep(7000.0, 62000.0, dist);
        float matteMist = smoothstep(18000.0, 76000.0, dist);
        vec3 nightMistCol = mix(vec3(0.0024, 0.0068, 0.024), vec3(0.0052, 0.0115, 0.032), matteMist);
        inScatter += nightMistCol * distFrac * nightW;
    }
}

void weatherEnvelope(vec2 xz, out float outCov, out float outTopAlt, out float outType, out float outSpread) {
    vec2 uv1 = xz * 0.000028;
    vec2 uv2 = vec2(xz.x * 0.8 - xz.y * 0.6, xz.x * 0.6 + xz.y * 0.8) * 0.000072 + vec2(0.37, 0.71);

    vec4 w1 = texture(uWeatherMap, uv1);
    vec4 w2 = texture(uWeatherMap, uv2);

    float rawCov = mix(w1.r, w2.r, 0.22);
    float covNorm = clamp((uCoverage - 0.05) / 0.95, 0.0, 1.0);
    float thresh = mix(0.62, -0.02, pow(covNorm, 1.22));
    outCov = clamp((rawCov - thresh) / 0.36, 0.0, 1.0);

    outType = clamp(mix(w1.g, w2.g, 0.30), 0.0, 1.0);
    outSpread = clamp(mix(w1.b, w2.b, 0.25), 0.0, 1.0);

    float spireBurst = smoothstep(0.55, 0.95, outType) * smoothstep(0.40, 0.88, w2.g);
    float heightScale = clamp(pow(outType, 1.28) * 0.82 + spireBurst * 0.20, 0.0, 1.0) * (0.38 + 0.62 * outCov);
    outTopAlt = mix(CLOUD_BASE_ALT + 520.0, CLOUD_TOP_MAX, heightScale);
}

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
    float spireFactor = smoothstep(0.40, 0.92, cloudType);
    float terracedTaper = mix(1.0, 1.0 - 0.14 * smoothstep(0.36, 0.95, h), spireFactor);
    float vProfile = baseFade * topFade * terracedTaper;
    if (vProfile <= 0.002) return 0.0;

    vec3 baseCoord = p;
    baseCoord.xz += vec2(h * 150.0, h * 80.0);
    vec4 baseSample = texture(uBaseNoise, baseCoord * 0.00031);
    vec4 puffSample = texture(uBaseNoise, baseCoord * 0.00050 + vec3(0.23, 0.08, 0.41));

    float macro = mix(baseSample.r, baseSample.a, 0.24 + 0.38 * smoothstep(0.42, 0.95, h) * spread);
    float bumps = baseSample.g * 0.58 + baseSample.b * 0.26 + puffSample.g * 0.16;
    float baseCloud = clamp(macro * 0.65 + bumps * 0.47, 0.0, 1.0);

    float towerBonus = smoothstep(0.45, 0.85, baseCloud) * spireFactor * smoothstep(0.25, 0.75, h) * 0.11;
    float shapeMask = (vProfile + towerBonus) * mix(0.45, 1.06, weatherCov);
    float baseField = baseCloud * 0.73 + shapeMask * 0.52 - 0.47;
    float baseDensity = clamp(baseField * 2.25, 0.0, 1.0);
    if (baseDensity <= 0.002) return 0.0;

    float dens = baseDensity;
    if (fullDetail && distToCam < 22000.0) {
        float detailFade = 1.0 - smoothstep(9500.0, 22000.0, distToCam);
        vec4 detailSample = texture(uDetailNoise, p * 0.0019 + vec3(0.0, h * 0.14, 0.0));
        float worleyDetail = detailSample.r * 0.52 + detailSample.g * 0.32 + detailSample.b * 0.16;
        float detailMix = mix(worleyDetail, detailSample.a, 0.24);
        float detailErode = clamp(1.0 - detailMix, 0.0, 1.0);
        float erodeWeight = 0.40 * detailFade * (1.0 - baseDensity * 0.42);
        dens = clamp((baseDensity - detailErode * erodeWeight) / max(1.0 - erodeWeight * 0.5, 0.12), 0.0, 1.0);
    }
    if (dens <= 0.001) return 0.0;

    float islandFeather = smoothstep(0.0, 0.24, weatherCov);
    // Keep a crystal-clear foreground corridor around camera & ship so foreground clouds never swallow the ship
    float nearFade = smoothstep(420.0, 760.0, distToCam);
    float farFade = 1.0 - smoothstep(62000.0, 84000.0, distToCam);
    return dens * islandFeather * nearFade * farFade * uDensity * 0.056;
}

float lightMarch(vec3 p, vec3 sunDir, float distToCam) {
    float stepSizes[4];
    stepSizes[0] = 55.0;
    stepSizes[1] = 145.0;
    stepSizes[2] = 340.0;
    stepSizes[3] = 820.0;

    float opticalDepth = 0.0;
    vec3 pos = p;
    mediump float nightW = getNightWeight(sunDir);
    vec3 sunTrace = normalize(vec3(sunDir.x, max(sunDir.y, 0.045), sunDir.z));
    vec3 moonTrace = normalize(vec3(uMoonDir.x, max(uMoonDir.y, 0.06), uMoonDir.z));
    vec3 traceDir = normalize(mix(sunTrace, moonTrace, nightW));

    for (int i = 0; i < 4; i++) {
        pos += traceDir * stepSizes[i];
        float cov, topAlt, cType, spread, h;
        weatherEnvelope(pos.xz, cov, topAlt, cType, spread);
        if (cov > 0.004) {
            float d = sampleCloudDensity(pos, distToCam + stepSizes[i], cov, topAlt, cType, spread, false, h);
            opticalDepth += d * stepSizes[i];
        }
    }
    return opticalDepth;
}

mediump vec3 computeCloudLighting(
    float opticalDepthSun,
    float localDensity,
    mediump float cosTheta,
    mediump float cosMoon,
    float h,
    vec3 sunDir,
    vec3 sunCol,
    vec3 skyAmbientTop,
    vec3 skyAmbientHoriz
) {
    mediump float nightW = getNightWeight(sunDir);
    mediump float activeCos = mix(cosTheta, cosMoon, nightW);

    float p0 = henyeyGreenstein(activeCos, 0.74);
    float p1 = henyeyGreenstein(activeCos, 0.34);
    float p2 = henyeyGreenstein(activeCos, 0.05);

    float phase0 = clamp(mix(0.32, 1.38, clamp(p0 * 0.45, 0.0, 1.0)), 0.28, 1.48);
    float phase1 = clamp(mix(0.45, 1.12, clamp(p1 * 0.85, 0.0, 1.0)), 0.40, 1.18);
    float phase2 = 0.65 + 0.25 * clamp(p2 * 2.0, 0.0, 1.0);

    float powder = 1.0 - exp(-opticalDepthSun * 2.1 - localDensity * 18.0);
    float powderFactor = mix(0.76, 1.0, powder);

    float oct0 = 0.60 * exp(-opticalDepthSun * 1.00) * phase0 * powderFactor;
    float oct1 = 0.28 * exp(-opticalDepthSun * 0.34) * phase1;
    float oct2 = 0.12 * exp(-opticalDepthSun * 0.10) * phase2;

    mediump float sunsetW = getSunsetWeight(sunDir);
    mediump float sunAlign = clamp(cosTheta * 0.5 + 0.5, 0.0, 1.0);
    vec3 primaryRimTint = mix(vec3(1.0), uSunsetPrimary * 1.15, sunsetW);
    vec3 secondaryBounceTint = mix(vec3(1.0), uSunsetSecondary * 1.15, sunsetW);
    vec3 rimHighlight = mix(secondaryBounceTint, primaryRimTint, smoothstep(0.15, 0.85, sunAlign));

    float underglowMix = sunsetW * (1.0 - smoothstep(0.05, 0.75, h)) * 0.55;
    vec3 directColor0 = sunCol * mix(rimHighlight, uSunsetPrimary * 1.25, underglowMix);
    vec3 directColor1 = sunCol * mix(vec3(1.0), uSunsetSecondary * 1.18, sunsetW * 0.85);
    vec3 directColor2 = sunCol * mix(vec3(1.0), mix(uSunsetSecondary, uSunsetZenith * 2.2, 0.35), sunsetW * 0.75);

    vec3 dayDirect = (directColor0 * oct0 + directColor1 * oct1 + directColor2 * oct2) * 0.084;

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

vec3 applyHighCirrus(vec3 skyColor, vec3 ro, vec3 rd, vec3 sunDir, float sunIntensity, float cosTheta) {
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

    mediump float sunsetW = getSunsetWeight(sunDir);
    mediump float nightW = getNightWeight(sunDir);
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

vec3 shadeOceanFast(vec3 ro, vec3 rd, float tHit, vec3 sunDir, float sunIntensity, vec3 horizonCol) {
    vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
    vec3 hitPos = ro + rd * tHit;
    vec3 N = normalize(hitPos - earthCenter);
    float ndv = max(dot(N, -rd), 0.001);
    float fresnel = 0.03 + 0.82 * pow(1.0 - ndv, 4.0);

    mediump float sunsetW = getSunsetWeight(sunDir);
    mediump float nightW = getNightWeight(sunDir);
    float sunUp = clamp(sunDir.y * 2.5 + 0.25, 0.04, 1.0);
    vec3 deepWater = mix(vec3(0.004, 0.022, 0.065) * sunUp, vec3(0.002, 0.008, 0.026), nightW);

    vec3 sunCol = getSunTransmittance(hitPos, sunDir) * sunIntensity;
    vec3 H = normalize(-rd + normalize(vec3(sunDir.x, max(sunDir.y, 0.02), sunDir.z)));
    float specD = pow(max(dot(N, H), 0.0), 64.0) * 0.38 * smoothstep(-0.04, 0.05, sunDir.y);
    vec3 specSun = sunCol * mix(vec3(1.0), uSunsetPrimary * 1.2, sunsetW * 0.85) * specD;

    vec3 oceanLocal = mix(deepWater, horizonCol * 0.85, fresnel) + specSun;
    vec3 apTrans, apInScatter;
    computeAerialPerspective(ro, rd, min(tHit, 56000.0), sunDir, sunIntensity, apTrans, apInScatter);
    float farFade = smoothstep(38000.0, 78000.0, tHit);
    return mix(oceanLocal * apTrans + apInScatter, horizonCol, farFade);
}

vec3 computeSunbeamsFast(vec3 ro, vec3 rd, vec3 sunDir, float maxDist, float cosTheta, float blueJitter) {
    mediump float sunsetW = getSunsetWeight(sunDir);
    float sunVis = smoothstep(-0.09, -0.01, sunDir.y);
    if (sunsetW <= 0.03 || cosTheta < 0.12 || sunVis <= 0.005) return vec3(0.0);

    float angularEnvelope = pow(clamp((cosTheta - 0.12) / 0.88, 0.0, 1.0), 2.2);
    float rayRange = clamp(maxDist, 6000.0, 42000.0);
    vec3 traceSun = normalize(vec3(sunDir.x, max(sunDir.y, 0.05), sunDir.z));
    float shaftSum = 0.0;

    for (int i = 0; i < 3; i++) {
        float frac = (float(i) + 0.25 + 0.5 * blueJitter) / 3.0;
        float t = frac * rayRange;
        vec3 p = ro + rd * t;
        vec3 shadowPos = p + traceSun * 1650.0;
        float cov, topAlt, cType, spread;
        weatherEnvelope(shadowPos.xz, cov, topAlt, cType, spread);
        float blocked = (cov > 0.08) ? smoothstep(0.18, 0.62, cov * 0.72 + texture(uBaseNoise, shadowPos * 0.00030).r * 0.42) : 0.0;
        float openBeam = 1.0 - blocked * 0.88;
        float heightMask = smoothstep(-0.08, 0.35, 1.0 - abs(p.y - 2400.0) / 3600.0);
        shaftSum += openBeam * heightMask * (0.65 + 0.35 * (1.0 - frac));
    }
    shaftSum /= 3.0;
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

    float fovZoom = clamp(uTanHalfFov / 0.56, 0.55, 2.20);
    float rCloudScaled = rCloud * fovZoom;
    float baseScale = mix(0.72, 0.56, max(bend, 0.0));
    float curveGain = 0.38 + max(bend, 0.0) * 0.44;
    float thetaTunnel = min(rCloudScaled * mix(0.64, 1.16, lens) * (baseScale + curveGain * smoothstep(0.0, 1.55, rCloud)), 2.28);
    float thetaCloud = mix(thetaRect, thetaTunnel, lensActive);

    vec3 rdRect = normalize(cos(thetaRect) * uCamForward + sin(thetaRect) * (dir2d.x * uCamRight + dir2d.y * uCamUp));
    vec3 rdCloud = normalize(cos(thetaCloud) * uCamForward + sin(thetaCloud) * (dirCloud.x * uCamRight + dirCloud.y * uCamUp));
    vec3 ro = uCameraPos;
    vec3 sunDir = normalize(uSunDir);

    mediump float cosThetaBg = dot(rdRect, sunDir);
    mediump float cosThetaCloud = dot(rdCloud, sunDir);
    mediump float cosMoonCloud = dot(rdCloud, uMoonDir);

    vec3 skyTrans;
    vec3 skyColor = computeSkyAndSun(ro, rdRect, sunDir, uSunIntensity, uTime, skyTrans);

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
    if (hitEarthCloud.x > 0.0) tEnd = min(tEnd, hitEarthCloud.x);
    tEnd = min(tEnd, 84000.0);

    vec3 accumLight = vec3(0.0);
    float transmittance = 1.0;
    float weightedDist = 0.0;
    float totalWeight = 0.0;
    float firstCloudDist = 5000.0;

    mediump float blue = texture(uBlueNoise, gl_FragCoord.xy / 64.0).r;

    vec3 skyHorizAmb = vec3(0.0);
    bool horizAmbComputed = false;

    if (tEnd > tStart + 1.0) {
        vec3 dummyTrans;
        skyHorizAmb = computeSkyOnly(ro, normalize(vec3(rdCloud.x, 0.12, rdCloud.z)), sunDir, uSunIntensity, dummyTrans);
        horizAmbComputed = true;
        float stepScale = 48.0 / clamp(float(uMaxSteps), 24.0, 64.0);
        float initDt = clamp(32.0 * stepScale, 26.0, 64.0);
        float t = tStart + initDt * blue;
        int maxIter = clamp(uMaxSteps + 36, 48, 96);

        for (int i = 0; i < 96; i++) {
            if (i >= maxIter || t >= tEnd || transmittance < 0.022) break;

            vec3 pos = ro + rdCloud * t;
            float alt = length(pos - earthCenter) - EARTH_RADIUS;
            float cov, topAlt, cType, spread;
            weatherEnvelope(pos.xz, cov, topAlt, cType, spread);

            if (cov <= 0.004 || alt < CLOUD_BASE_ALT - 30.0) {
                t += clamp((90.0 + (t - tStart) * 0.028) * stepScale, 75.0, 750.0);
                continue;
            }
            if (alt > topAlt + 28.0) {
                // Step by at most 0.72 * vertical clearance so rays neither waste iterations high above nor overshoot cloud tops
                float approachStep = clamp((alt - topAlt) * 0.72, 32.0, 650.0);
                t += approachStep;
                continue;
            }

            float curDt = min(clamp((32.0 + (t - tStart) * 0.0045) * stepScale, 28.0, 145.0), max(tEnd - t, 1.0));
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
                    uSkyTopAmb,
                    skyHorizAmb
                );

                float stepTrans = exp(-density * curDt);
                float w = transmittance * (1.0 - stepTrans);
                accumLight += w * luminance;
                weightedDist += t * w;
                totalWeight += w;
                transmittance *= stepTrans;
                if (transmittance < 0.76 && firstCloudDist > 4999.0) {
                    firstCloudDist = t;
                }
            }
            t += curDt;
        }
    }

    vec3 bgColor = skyColor;
    if (hitEarthBg.x > 0.0 && transmittance > 0.02) {
        if (!horizAmbComputed) {
            vec3 dummyTrans;
            skyHorizAmb = computeSkyOnly(ro, normalize(vec3(rdCloud.x, 0.12, rdCloud.z)), sunDir, uSunIntensity, dummyTrans);
        }
        bgColor = shadeOceanFast(ro, rdRect, hitEarthBg.x, sunDir, uSunIntensity, skyHorizAmb);
    }

    float beamSpan = (totalWeight > 0.0005) ? min(weightedDist / totalWeight, 42000.0) : ((hitEarthBg.x > 0.0) ? min(hitEarthBg.x, 42000.0) : 42000.0);
    vec3 sunbeams = computeSunbeamsFast(ro, rdRect, sunDir, beamSpan, cosThetaBg, blue);
    // Foreground clouds store [0..0.94], visible mid/far clouds (>3% opacity) store 0.98 for cloud-only smoothing, clear sky = 1.0
    float normCloudDepth = (firstCloudDist < 4999.0)
        ? clamp(firstCloudDist / 5000.0, 0.0, 0.94)
        : ((totalWeight > 0.03) ? 0.98 : 1.0);

    if (totalWeight > 0.0005) {
        float effDist = weightedDist / totalWeight;
        vec3 apTrans, apInScatter;
        computeAerialPerspective(ro, rdCloud, min(effDist, 80000.0), sunDir, uSunIntensity, apTrans, apInScatter);
        vec3 cloudFinal = accumLight * apTrans + apInScatter * (1.0 - transmittance);
        fragColor = vec4(bgColor * transmittance + cloudFinal + sunbeams * mix(0.35, 1.0, transmittance), normCloudDepth);
    } else {
        fragColor = vec4(bgColor + sunbeams, normCloudDepth);
    }
}
