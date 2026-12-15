#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSceneTex;
uniform sampler2D uBlueNoise;
uniform vec2 uTexelSize;
uniform float uExposure;

vec3 agxDefaultContrastApprox(vec3 x) {
    vec3 x2 = x * x;
    vec3 x4 = x2 * x2;
    return + 15.5    * x4 * x2
           - 40.14   * x4 * x
           + 31.96   * x4
           - 6.868   * x2 * x
           + 0.4298  * x2
           + 0.1191  * x
           - 0.00232;
}

vec3 agxToneMap(vec3 val) {
    const mat3 agxMat = mat3(
        0.84247906, 0.04232824, 0.04237565,
        0.07843360, 0.87846864, 0.07843360,
        0.07922375, 0.07916613, 0.87914297
    );
    const mat3 agxMatInv = mat3(
        1.19687901, -0.05289685, -0.05297164,
        -0.09802088, 1.15190313, -0.09804345,
        -0.09902974, -0.09896118, 1.15107367
    );

    val = max(val, vec3(1e-6));
    val = agxMat * val;
    val = clamp(log2(val), -12.47393, 4.026069);
    val = (val + 12.47393) / (4.026069 + 12.47393);
    val = agxDefaultContrastApprox(val);
    val = agxMatInv * val;

    float luma = dot(val, vec3(0.2126, 0.7152, 0.0722));
    val = pow(max(val, vec3(0.0)), vec3(1.10));
    val = mix(vec3(luma), val, 1.09);
    return clamp(val, 0.0, 1.0);
}

void main() {
    vec3 hdr = texture(uSceneTex, vUv).rgb;

    // 4-tap lightweight solar & sunlit cloud-rim bloom
    vec3 b0 = max(texture(uSceneTex, clamp(vUv + vec2(uTexelSize.x * 2.5, 0.0), 0.001, 0.999)).rgb - 3.0, 0.0);
    vec3 b1 = max(texture(uSceneTex, clamp(vUv - vec2(uTexelSize.x * 2.5, 0.0), 0.001, 0.999)).rgb - 3.0, 0.0);
    vec3 b2 = max(texture(uSceneTex, clamp(vUv + vec2(0.0, uTexelSize.y * 2.5), 0.001, 0.999)).rgb - 3.0, 0.0);
    vec3 b3 = max(texture(uSceneTex, clamp(vUv - vec2(0.0, uTexelSize.y * 2.5), 0.001, 0.999)).rgb - 3.0, 0.0);
    vec3 bloom = (b0 + b1 + b2 + b3) * 0.25;
    hdr += (bloom / (1.0 + bloom * 0.25)) * 0.22;

    vec3 srgb = agxToneMap(hdr * uExposure);
    vec2 d = vUv - 0.5;
    srgb *= 1.0 - dot(d, d) * 0.10;
    float dither = texture(uBlueNoise, gl_FragCoord.xy / 64.0).r - 0.5;
    srgb += dither * (1.2 / 255.0);
    fragColor = vec4(clamp(srgb, 0.0, 1.0), 1.0);
}
