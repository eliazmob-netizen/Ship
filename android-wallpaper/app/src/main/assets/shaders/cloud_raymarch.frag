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
uniform int uFrameIndex;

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
    return (1.0 / (4.0 * PI)) * ((1.0 - g2) / pow(denom, 1.5));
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

    vec3 p = rd * 44.0;
    vec3 cell = floor(p);
    vec3 rnd = hash33(cell);
    vec3 accum = vec3(0.0);
    if (rnd.x > 0.88) {
        vec3 starPt = cell + 0.25 + 0.50 * rnd;
        mediump float d = length(p - starPt);
        mediump float core = exp(-(d * d) * 320.0);
        mediump float aura = exp(-(d * d) * 38.0) * 0.30;
        mediump float twinkle = 0.86 + 0.14 * sin(time * (1.3 + rnd.y * 2.0) + rnd.z * 62.0);
        mediump vec3 tint = mix(vec3(0.72, 0.88, 1.0), vec3(1.0, 0.82, 0.55), step(0.68, rnd.y));
        accum = tint * (core * 2.4 + aura) * twinkle;
    }

    // Subtle Milky Way glow band
    vec3 galNormal = normalize(vec3(0.473, -0.535, -0.700));
    mediump float galLat = dot(rd, galNormal);
    mediump float band = exp(-galLat * galLat * 6.5);
    mediump vec3 milky = vec3(0.020, 0.068, 0.22) * band * 0.48;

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

vec3 computeSkyAndSun(vec3 ro, vec3 rd, vec3 sunDir, float sunIntensity, float time, out vec3 outSkyTrans) {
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

    const int VIEW_STEPS = 4; // Tuned for mobile tile GPUs with negligible visual diff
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
        sky = mix(sky, mix(sky * 0.65, uSunsetZenith * (0.28 + 0.24 * twilightDim), 0.65), zenithMask * sunsetW * 0.72);
        sky += sunsetGlow * sunsetW;
    }

    mediump float nightW = getNightWeight(sunDir);
    if (nightW > 0.001) {
        mediump float horizSoft = exp(-max(rd.y, 0.0) * 6.2);
        mediump float midBand = exp(-max(rd.y - 0.02, 0.0) * 2.8);
        vec3 nightBase = mix(vec3(0.0002, 0.0009, 0.0095), vec3(0.0008, 0.0038, 0.028), midBand);
        nightBase = mix(nightBase, vec3(0.0040, 0.0120, 0.046), horizSoft);
        sky += nightBase * nightW;
    }

    if (earthHit.x <= 0.0) {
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

void weatherEnvelope(vec2 xz, out float outCov, out float outTopAlt, out float outType, out float outSpread) {
    vec2 wUv = xz * 0.0000155 + vec2(0.18, 0.42);
    vec4 w = texture(uWeatherMap, wUv);
    float cov = clamp(uCoverage + (w.r - 0.5) * 0.65, 0.04, 0.96);
    outCov = cov;
    outTopAlt = mix(2500.0, CLOUD_TOP_MAX, clamp(w.g * 0.72 + cov * 0.28, 0.0, 1.0));
    outType = w.b;
    outSpread = 0.5 + w.a * 0.5;
}

float sampleCloudDensity(vec3 pos, float dist, float cov, float topAlt, float cType, float spread, bool withDetail) {
    vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
    float alt = length(pos - earthCenter) - EARTH_RADIUS;
    float h = clamp((alt - CLOUD_BASE_ALT) / max(topAlt - CLOUD_BASE_ALT, 400.0), 0.0, 1.0);
    if (h <= 0.0 || h >= 1.0) return 0.0;

    float anvil = mix(0.28, 0.72, cType);
    float heightGrad = smoothstep(0.0, 0.14, h) * (1.0 - smoothstep(anvil, 1.0, h));
    if (heightGrad <= 0.001) return 0.0;

    vec4 base = texture(uBaseNoise, pos * 0.00024 + vec3(uTime * 0.0025, 0.0, 0.0));
    float lowFbm = base.g * 0.625 + base.b * 0.25 + base.a * 0.125;
    float baseShape = mix(base.r, lowFbm, 0.35) * heightGrad;

    float threshold = mix(0.68, 0.18, cov);
    float d = smoothstep(threshold, threshold + 0.38 * spread, baseShape);
    if (d <= 0.002) return 0.0;

    if (withDetail && dist < 32000.0) {
        vec3 det = texture(uDetailNoise, pos * 0.00145 + vec3(0.0, uTime * 0.006, 0.0)).rgb;
        float detFbm = det.r * 0.6 + det.g * 0.28 + det.b * 0.12;
        float erode = mix(detFbm, 1.0 - detFbm, clamp(h * 1.4, 0.0, 1.0));
        d = max(d - erode * 0.28 * (1.0 - d * 0.4), 0.0);
    }

    return d * 0.032 * uDensity;
}

float lightMarch(vec3 pos, vec3 sunDir) {
    float od = 0.0;
    float stepLen = 145.0;
    for (int i = 0; i < 4; i++) {
        pos += sunDir * stepLen;
        float cov, topAlt, cType, spread;
        weatherEnvelope(pos.xz, cov, topAlt, cType, spread);
        float d = sampleCloudDensity(pos, 0.0, cov, topAlt, cType, spread, false);
        od += d * stepLen;
        stepLen *= 1.65;
    }
    return od;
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
    float thetaTunnel = min(rCloud * mix(0.64, 1.16, lens) * (baseScale + curveGain * smoothstep(0.0, 1.55, rCloud)), 2.28);
    float thetaCloud = mix(thetaRect, thetaTunnel, lensActive);

    vec3 rdRect = normalize(cos(thetaRect) * uCamForward + sin(thetaRect) * (dir2d.x * uCamRight + dir2d.y * uCamUp));
    vec3 rdCloud = normalize(cos(thetaCloud) * uCamForward + sin(thetaCloud) * (dirCloud.x * uCamRight + dirCloud.y * uCamUp));
    vec3 ro = uCameraPos;
    vec3 sunDir = normalize(uSunDir);

    vec3 skyTrans;
    vec3 skyColor = computeSkyAndSun(ro, rdRect, sunDir, uSunIntensity, uTime, skyTrans);

    vec3 earthCenter = vec3(0.0, -EARTH_RADIUS, 0.0);
    vec2 hitOuter = raySphereIntersect(ro, rdCloud, earthCenter, EARTH_RADIUS + CLOUD_TOP_MAX);
    vec2 hitInner = raySphereIntersect(ro, rdCloud, earthCenter, EARTH_RADIUS + CLOUD_BASE_ALT);
    vec2 hitEarthCloud = raySphereIntersect(ro, rdCloud, earthCenter, EARTH_RADIUS);
    vec2 hitEarthBg = raySphereIntersect(ro, rdRect, earthCenter, EARTH_RADIUS);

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
    tEnd = min(tEnd, 78000.0);

    mediump float blue = texture(uBlueNoise, gl_FragCoord.xy / 64.0).r;
    // Rotate sample phase across frames for 2x2 Temporal Upscaling / TAA
    mediump float temporalJitter = fract(blue + float(uFrameIndex & 3) * 0.25);

    vec3 accumLight = vec3(0.0);
    float transmittance = 1.0;
    float weightedDist = 0.0;
    float totalWeight = 0.0;
    float firstCloudDist = 5000.0;

    mediump float cosThetaCloud = dot(rdCloud, sunDir);
    mediump float sunsetW = getSunsetWeight(sunDir);
    mediump float nightW = getNightWeight(sunDir);
    mediump float phaseSun = mix(henyeyGreenstein(cosThetaCloud, 0.65), henyeyGreenstein(cosThetaCloud, -0.25), 0.25);

    vec3 dummyTrans;
    vec3 skyTopAmb = computeSkyAndSun(ro, vec3(0.0, 1.0, 0.0), sunDir, uSunIntensity, uTime, dummyTrans);

    if (tEnd > tStart + 1.0) {
        float stepScale = 48.0 / max(float(uMaxSteps), 20.0);
        float t = tStart + 42.0 * stepScale * temporalJitter;
        int maxIter = clamp(uMaxSteps + 12, 24, 68);

        for (int i = 0; i < 68; i++) {
            if (i >= maxIter || t >= tEnd || transmittance < 0.025) break;

            vec3 pos = ro + rdCloud * t;
            float cov, topAlt, cType, spread;
            weatherEnvelope(pos.xz, cov, topAlt, cType, spread);
            float alt = length(pos - earthCenter) - EARTH_RADIUS;

            if (cov <= 0.005 || alt > topAlt + 50.0 || alt < CLOUD_BASE_ALT - 30.0) {
                t += clamp((155.0 + (t - tStart) * 0.042) * stepScale, 125.0, 1250.0);
                continue;
            }

            float curDt = min(clamp((48.0 + (t - tStart) * 0.006) * stepScale, 42.0, 195.0), max(tEnd - t, 1.0));
            float density = sampleCloudDensity(pos, t, cov, topAlt, cType, spread, true);

            if (density > 0.0003) {
                float odSun = lightMarch(pos, sunDir);
                vec3 sunCol = getSunTransmittance(pos, sunDir) * uSunIntensity;
                float beer = max(exp(-odSun * 0.85), exp(-odSun * 0.22) * 0.35);
                vec3 directLit = sunCol * beer * phaseSun * mix(vec3(1.0), uSunsetPrimary, sunsetW * 0.78);
                vec3 ambientLit = skyTopAmb * (0.35 + 0.55 * clamp((alt - CLOUD_BASE_ALT) / 2500.0, 0.0, 1.0));
                if (nightW > 0.01) {
                    ambientLit = mix(ambientLit, vec3(0.06, 0.11, 0.24), nightW * 0.85);
                }

                vec3 luminance = directLit + ambientLit;
                float stepTrans = exp(-density * curDt);
                float w = transmittance * (1.0 - stepTrans);
                accumLight += w * luminance;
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
    if (hitEarthBg.x > 0.0 && transmittance > 0.02) {
        bgColor = mix(vec3(0.004, 0.018, 0.055), skyColor, 0.35);
    }

    float normCloudDepth = clamp(firstCloudDist / 5000.0, 0.0, 1.0);
    if (totalWeight > 0.0005) {
        float effDist = weightedDist / totalWeight;
        float fogFrac = clamp(effDist / 78000.0, 0.0, 0.78);
        vec3 cloudFinal = mix(accumLight, skyColor * (1.0 - transmittance), fogFrac * 0.45);
        fragColor = vec4(bgColor * transmittance + cloudFinal, normCloudDepth);
    } else {
        fragColor = vec4(bgColor, normCloudDepth);
    }
}
