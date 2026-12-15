#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec2 aSailData; // x = animWeight, y = phaseSeed (0 for rigid hull, >0 for sail/flag)
layout(location = 4) in vec3 aColor;

uniform mat4 uModel;
uniform mat4 uViewProj;
uniform float uTime;
uniform int uPartKind; // 0 = rigid hull/wood/brass, 1 = sail, 2 = flag

out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;
out vec3 vColor;
out float vCamDist;

void main() {
    vec3 pos = aPos;
    vec3 norm = aNormal;

    if (uPartKind == 1) {
        float w = aSailData.x;
        float seed = aSailData.y;
        float gust = sin(uTime * 0.95 + seed + pos.y * 0.08) * 0.55 + 0.45;
        float wave = sin(uTime * 2.25 - aUv.x * 5.2 + aUv.y * 3.1 + pos.y * 0.09) * 0.52
                   + cos(uTime * 3.40 + aUv.x * 8.4 - aUv.y * 2.6) * 0.22;
        float push = w * (0.40 + gust * 0.60 + wave);
        pos += norm * push;
        pos.y += w * (0.12 + gust * 0.20);
        float nWaveX = cos(uTime * 2.25 - aUv.x * 5.2 + aUv.y * 3.1 + pos.y * 0.09) * 0.12;
        float nWaveY = sin(uTime * 3.40 + aUv.x * 8.4 - aUv.y * 2.6) * 0.08;
        norm = normalize(norm + vec3(nWaveX, nWaveY, 0.0) * min(w, 1.0));
    } else if (uPartKind == 2) {
        float tip = aUv.x;
        float seed = aSailData.y;
        float flutter = sin(uTime * 3.6 + seed - tip * 6.2 + pos.y * 0.2) * 1.10
                      + sin(uTime * 5.8 + seed - tip * 10.5) * 0.34;
        pos.x += tip * tip * flutter;
        pos.y += cos(uTime * 2.5 + seed - tip * 4.4) * tip * tip * 0.34;
    }

    vec4 wp = uModel * vec4(pos, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(uModel) * norm);
    vUv = aUv;
    vColor = aColor;
    vec4 clipPos = uViewProj * wp;
    vCamDist = clipPos.w;
    gl_Position = clipPos;
}
