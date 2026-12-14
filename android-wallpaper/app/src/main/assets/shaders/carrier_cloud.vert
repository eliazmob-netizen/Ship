#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aPuffCenter;
layout(location = 3) in float aPuffSeed;
layout(location = 4) in float aPuffAlpha;

uniform mat4 uModel;
uniform mat4 uViewProj;
uniform float uTime;

out vec3 vWorldPos;
out vec3 vNormalW;
out vec3 vLocalPos;
out float vPuffSeed;
out float vPuffAlpha;

void main() {
    vPuffSeed = aPuffSeed;
    vPuffAlpha = aPuffAlpha;
    vec3 dir = normalize(aPos - aPuffCenter);

    float billow = sin(uTime * 0.85 + aPuffSeed * 19.3 + dir.z * 2.4) * 0.09
                 + cos(uTime * 1.15 + aPuffSeed * 11.7 + dir.x * 2.1) * 0.06;
    vec3 pos = aPuffCenter + (aPos - aPuffCenter) * (1.0 + billow);
    float aftMask = 1.0 - smoothstep(-34.0, -6.0, aPuffCenter.z);
    pos.y += sin(uTime * 1.1 + aPuffCenter.z * 0.09) * (0.45 + aftMask * 0.9);

    vLocalPos = pos;
    vec4 wp = uModel * vec4(pos, 1.0);
    vWorldPos = wp.xyz;
    vNormalW = normalize(mat3(uModel) * aNormal);
    gl_Position = uViewProj * wp;
}
