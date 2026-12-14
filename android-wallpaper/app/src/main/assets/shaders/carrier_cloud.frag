#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNormalW;
in vec3 vLocalPos;
in float vPuffSeed;
in float vPuffAlpha;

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

out vec4 fragColor;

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
    if (uCloudQuality < 0.5) return noise3(p);
    float v = 0.56 * noise3(p);
    p = p * 2.13 + vec3(17.1, 9.4, 23.7);
    v += 0.27 * noise3(p);
    if (uCloudQuality >= 1.5) {
        p = p * 2.13 + vec3(17.1, 9.4, 23.7);
        v += 0.13 * noise3(p);
    } else {
        v *= 1.18;
    }
    return v;
}

void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(uCameraPos - vWorldPos);
    float edgeSoft = pow(clamp(abs(dot(N, V)), 0.0, 1.0), 1.65);

    vec3 flowCoord = vLocalPos * 0.145 + vec3(vPuffSeed * 11.3, 0.0, uTime * 0.85);
    float n = fbmScaled(flowCoord);
    float fine = uCloudQuality >= 0.5 ? noise3(vLocalPos * 0.38 + vec3(0.0, 0.0, uTime * 1.45)) : n;

    float density = smoothstep(0.18, 0.72, edgeSoft * 0.92 + (n * 0.72 + fine * 0.28 - 0.42) * 0.68);
    float alpha = density * vPuffAlpha;
    if (alpha < 0.015) discard;

    float h = clamp((vLocalPos.y + 13.5) / 16.5, 0.0, 1.0);
    vec3 activeLight = normalize(mix(uSunDir, uMoonDir, uNightWeight));
    float ndl = dot(N, activeLight) * 0.5 + 0.5;
    float sunAlign = clamp(dot(-V, activeLight) * 0.5 + 0.5, 0.0, 1.0);

    vec3 dayCol = mix(vec3(0.38, 0.53, 0.78), vec3(1.22, 1.20, 1.15), clamp(0.22 + 0.55 * h + 0.35 * ndl, 0.0, 1.0));
    vec3 pMax = max(uSunsetPrimary, vec3(0.01));
    vec3 sunTint = uSunsetPrimary / max(max(pMax.x, pMax.y), max(pMax.z, 1.0));
    vec3 secTint = uSunsetSecondary / max(max(uSunsetSecondary.x, uSunsetSecondary.y), max(uSunsetSecondary.z, 1.0));
    vec3 sunsetCol = mix(
        mix(vec3(0.16, 0.17, 0.36), secTint * 0.58, h * 0.65),
        mix(secTint * 1.15, sunTint * 1.45, smoothstep(0.25, 0.85, sunAlign)),
        clamp(0.18 + 0.52 * h + 0.38 * ndl, 0.0, 1.0)
    );
    vec3 nightCol = mix(vec3(0.014, 0.032, 0.088), vec3(0.32, 0.50, 0.84), clamp(0.15 + 0.60 * h + 0.30 * ndl, 0.0, 1.0));

    vec3 cloudCol = mix(mix(dayCol, sunsetCol, uSunsetWeight), nightCol, uNightWeight);
    float dStern = length(vLocalPos - vec3(0.0, 6.0, -28.0));
    float dWaist = length(vLocalPos - vec3(0.0, 5.0, 2.0));
    float lanternGlow = (exp(-dStern * 0.075) * 0.85 + exp(-dWaist * 0.085) * 0.65)
                      * (0.15 + 0.45 * uSunsetWeight + 0.95 * uNightWeight);
    cloudCol += vec3(1.0, 0.64, 0.24) * lanternGlow * 0.48;
    cloudCol += vec3(0.12, 0.14, 0.16) * (1.0 - uNightWeight * 0.8) * smoothstep(0.55, 0.95, h) * n;

    vec4 cloudSample = texture(uCloudDepthTex, gl_FragCoord.xy / max(uResolution, vec2(1.0)));
    float cloudDist = cloudSample.a * 5000.0;
    float shipDist = length(vWorldPos - uCameraPos);
    float frontCloud = 1.0 - smoothstep(shipDist - 24.0, shipDist + 14.0, cloudDist);

    vec3 finalCol = mix(cloudCol, cloudSample.rgb, clamp(frontCloud * 0.85, 0.0, 0.85));
    fragColor = vec4(finalCol, clamp(alpha * (1.0 - frontCloud * 0.65), 0.0, 0.86));
}
