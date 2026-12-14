#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uCurrentCloudTex;
uniform sampler2D uHistoryCloudTex;
uniform mat4 uInvViewProj;
uniform mat4 uPrevViewProj;
uniform float uBlendFactor;
uniform vec2 uTexelSize;

void main() {
    vec4 current = texture(uCurrentCloudTex, vUv);

    // Reconstruct far-plane world direction to project into previous frame's UV
    vec4 ndc = vec4(vUv * 2.0 - 1.0, 0.999, 1.0);
    vec4 worldPos = uInvViewProj * ndc;
    worldPos.xyz /= max(worldPos.w, 1e-5);
    vec4 prevClip = uPrevViewProj * vec4(worldPos.xyz, 1.0);
    vec2 prevUv = (prevClip.xy / max(prevClip.w, 1e-5)) * 0.5 + 0.5;

    if (prevUv.x < 0.0 || prevUv.x > 1.0 || prevUv.y < 0.0 || prevUv.y > 1.0) {
        fragColor = current;
        return;
    }

    // 4-tap neighborhood clamp prevents ghosting when clouds or sun move quickly
    vec4 n0 = texture(uCurrentCloudTex, vUv + vec2(uTexelSize.x, 0.0));
    vec4 n1 = texture(uCurrentCloudTex, vUv - vec2(uTexelSize.x, 0.0));
    vec4 n2 = texture(uCurrentCloudTex, vUv + vec2(0.0, uTexelSize.y));
    vec4 n3 = texture(uCurrentCloudTex, vUv - vec2(0.0, uTexelSize.y));

    vec4 cMin = min(current, min(min(n0, n1), min(n2, n3)));
    vec4 cMax = max(current, max(max(n0, n1), max(n2, n3)));
    vec4 history = clamp(texture(uHistoryCloudTex, prevUv), cMin, cMax);

    fragColor = mix(history, current, clamp(uBlendFactor, 0.18, 1.0));
}
