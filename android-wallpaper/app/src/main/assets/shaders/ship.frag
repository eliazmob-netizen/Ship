#version 300 es
precision highp float;
precision mediump int;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
in float vCamDist;

uniform sampler2D uAlbedoTex;
uniform sampler2D uCloudDepthTex;
uniform vec2 uResolution;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uSunsetPrimary;
uniform vec3 uSunsetSecondary;
uniform float uSunsetWeight;
uniform float uNightWeight;
uniform vec3 uBaseColor;
uniform float uRoughness;
uniform float uMetalness;
uniform float uEmissiveGlow;
uniform int uIsSail;
uniform int uLanternCount;

out vec4 fragColor;

void main() {
    vec3 N = normalize(vWorldNormal);
    if (!gl_FrontFacing) N = -N;
    vec3 V = normalize(uCameraPos - vWorldPos);

    vec3 texCol = texture(uAlbedoTex, vUv).rgb * uBaseColor;
    vec3 keyDir = normalize(mix(uSunDir, uMoonDir, step(0.52, uNightWeight)));
    keyDir.y = max(keyDir.y, 0.16);
    keyDir = normalize(keyDir);

    float ndl = max(dot(N, keyDir), 0.0);
    vec3 H = normalize(V + keyDir);
    float specPow = mix(64.0, 10.0, uRoughness);
    float spec = pow(max(dot(N, H), 0.0), specPow) * mix(0.12, 1.0, uMetalness);

    vec3 daySun = vec3(2.8, 2.65, 2.42);
    vec3 sunsetSun = clamp(uSunsetPrimary, 0.2, 2.5) * 1.9;
    vec3 moonLight = vec3(0.55, 0.72, 1.05);
    vec3 keyCol = mix(mix(daySun, sunsetSun, uSunsetWeight), moonLight, uNightWeight);

    // Camera-facing sky & sunlit cloud bounce fill prevents harsh black silhouettes
    float bounceNdl = max(dot(N, normalize(vec3(V.x + 0.3, 0.45, V.z))), 0.0);
    vec3 skyFill = mix(vec3(0.45, 0.62, 0.88), vec3(0.10, 0.16, 0.34), uNightWeight);
    vec3 hemiAmb = mix(vec3(0.32, 0.40, 0.52), vec3(0.08, 0.12, 0.24), uNightWeight) * (0.6 + 0.4 * N.y);

    vec3 lit = texCol * (keyCol * ndl + skyFill * bounceNdl * 0.48 + hemiAmb) + keyCol * spec;

    // Translucent sail backlighting
    if (uIsSail == 1) {
        float backSun = pow(max(dot(-V, uSunDir), 0.0), 2.4) * (1.0 - uNightWeight);
        float backMoon = pow(max(dot(-V, uMoonDir), 0.0), 2.4) * uNightWeight;
        vec3 transCol = mix(vec3(1.0, 0.94, 0.85), clamp(uSunsetPrimary, 0.0, 2.0), uSunsetWeight) * backSun * 0.55
                      + vec3(0.55, 0.75, 1.0) * backMoon * 0.38;
        lit += texCol * transCol;
    }

    // Warm ship lantern glow on dusk/night
    if (uLanternCount > 0) {
        float glowStrength = (0.15 + 0.55 * uSunsetWeight + 1.0 * uNightWeight) * (uLanternCount >= 2 ? 1.0 : 0.6);
        lit += texCol * vec3(1.0, 0.62, 0.22) * glowStrength * 0.28;
    }

    lit += texCol * uEmissiveGlow;

    // Volumetric cloud occlusion against background cloud depth buffer
    vec4 cloudSample = texture(uCloudDepthTex, gl_FragCoord.xy / max(uResolution, vec2(1.0)));
    float cloudDist = cloudSample.a * 5000.0;
    float veil = 1.0 - smoothstep(vCamDist - 24.0, vCamDist + 16.0, cloudDist);
    lit = mix(lit, cloudSample.rgb, clamp(veil, 0.0, 0.94));

    fragColor = vec4(lit, 1.0);
}
