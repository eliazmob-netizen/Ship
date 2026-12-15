#version 300 es
precision highp float;
precision mediump int;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
in vec3 vColor;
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

    vec3 texCol = texture(uAlbedoTex, vUv).rgb * uBaseColor * vColor;
    vec3 keyDir = normalize(mix(uSunDir, uMoonDir, step(0.52, uNightWeight)));
    keyDir.y = max(keyDir.y, 0.16);
    keyDir = normalize(keyDir);

    float ndl = max(dot(N, keyDir), 0.0);
    vec3 H = normalize(V + keyDir);
    float specPow = mix(72.0, 12.0, uRoughness);
    float spec = pow(max(dot(N, H), 0.0), specPow) * mix(0.10, 1.15, uMetalness);

    vec3 daySun = vec3(2.85, 2.70, 2.48);
    vec3 sunsetSun = clamp(uSunsetPrimary, 0.2, 2.5) * 1.95;
    vec3 moonLight = vec3(0.58, 0.76, 1.08);
    vec3 keyCol = mix(mix(daySun, sunsetSun, uSunsetWeight), moonLight, uNightWeight);

    // Camera-facing sky & sunlit cloud bounce fill keeps rigging, hull planking, and brass legible
    float bounceNdl = max(dot(N, normalize(vec3(V.x + 0.3, 0.42, V.z))), 0.0);
    vec3 skyFill = mix(
        mix(vec3(0.50, 0.68, 0.94), clamp(uSunsetSecondary, 0.15, 1.2) * 0.65, uSunsetWeight),
        vec3(0.11, 0.18, 0.38),
        uNightWeight
    );
    vec3 hemiUp = mix(vec3(0.36, 0.46, 0.62), vec3(0.09, 0.14, 0.28), uNightWeight);
    vec3 hemiDown = mix(vec3(0.46, 0.48, 0.56), vec3(0.06, 0.09, 0.18), uNightWeight);
    vec3 hemiAmb = mix(hemiDown, hemiUp, N.y * 0.5 + 0.5);

    vec3 lit = texCol * (keyCol * ndl + skyFill * bounceNdl * 0.45 + hemiAmb * 0.72)
             + mix(vec3(1.0), texCol, uMetalness) * keyCol * spec;

    // Translucent sail backlighting
    if (uIsSail == 1) {
        float backSun = pow(max(dot(-V, uSunDir), 0.0), 2.4) * (1.0 - uNightWeight);
        float backMoon = pow(max(dot(-V, uMoonDir), 0.0), 2.4) * uNightWeight;
        vec3 transCol = mix(vec3(1.0, 0.94, 0.85), clamp(uSunsetPrimary, 0.0, 2.0), uSunsetWeight) * backSun * 0.55
                      + vec3(0.55, 0.75, 1.0) * backMoon * 0.38;
        lit += texCol * transCol;
    }

    // Warm ship lantern bounce on dusk/night
    if (uLanternCount > 0) {
        float glowStrength = (0.14 + 0.52 * uSunsetWeight + 0.95 * uNightWeight) * (uLanternCount >= 2 ? 1.0 : 0.6);
        lit += texCol * vec3(1.0, 0.62, 0.22) * glowStrength * 0.26;
    }

    if (uEmissiveGlow > 0.01) {
        float emissiveBoost = 0.55 + 0.55 * uSunsetWeight + 0.85 * uNightWeight;
        lit += texCol * uEmissiveGlow * emissiveBoost;
    }

    // Depth-aware volumetric cloud occlusion only if a foreground cloud actually hit closer than the ship
    vec4 cloudSample = texture(uCloudDepthTex, gl_FragCoord.xy / max(uResolution, vec2(1.0)));
    if (cloudSample.a < 0.96) {
        float cloudDist = cloudSample.a * 5000.0;
        float veil = 1.0 - smoothstep(vCamDist - 28.0, vCamDist + 18.0, cloudDist);
        lit = mix(lit, cloudSample.rgb, clamp(veil, 0.0, 0.88));
    }

    fragColor = vec4(lit, 1.0);
}
