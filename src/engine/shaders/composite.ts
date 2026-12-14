export const COMPOSITE_FRAGMENT_GLSL = /* glsl */ `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSceneTex;
uniform sampler2D uBlueNoise;
uniform vec2 uTexelSize;
uniform float uExposure;
uniform float uLensEffect;

// AgX Tone Mapping (Troy Sobotka / Filament AgX Punchy approximation)
// Preserves luminous snow-white cloud tops and rich cobalt blues without hue-shifting yellow
vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         - 6.868    * x2 * x
         + 0.4298   * x2
         + 0.1191   * x
         - 0.00232;
}

vec3 agxToneMap(vec3 val) {
  const mat3 agx_mat = mat3(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agx_mat_inv = mat3(
    1.19687900512017, -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433, 1.15107367264116
  );

  val = max(val, vec3(1e-6));
  val = agx_mat * val;

  const float minEv = -12.47393;
  const float maxEv = 4.026069;
  val = clamp(log2(val), minEv, maxEv);
  val = (val - minEv) / (maxEv - minEv);
  val = agxDefaultContrastApprox(val);

  val = agx_mat_inv * val;

  // Subtle punchy look (gentle saturation + clean shadow contrast)
  float luma = dot(val, vec3(0.2126, 0.7152, 0.0722));
  val = pow(max(val, vec3(0.0)), vec3(1.12));
  val = mix(vec3(luma), val, 1.08);
  return clamp(val, 0.0, 1.0);
}

// Lightweight dual-radius optical glare / bloom for sunlit cloud rims and solar aureole
vec3 sampleSoftBloom(vec2 uv) {
  vec3 bloom = vec3(0.0);
  float totalW = 0.0;

  // 12-tap wide cross + ring kernel
  vec2 offsets[12];
  offsets[0]  = vec2( 1.5,  0.0);
  offsets[1]  = vec2(-1.5,  0.0);
  offsets[2]  = vec2( 0.0,  1.5);
  offsets[3]  = vec2( 0.0, -1.5);
  offsets[4]  = vec2( 3.2,  3.2);
  offsets[5]  = vec2(-3.2,  3.2);
  offsets[6]  = vec2( 3.2, -3.2);
  offsets[7]  = vec2(-3.2, -3.2);
  offsets[8]  = vec2( 7.0,  0.0);
  offsets[9]  = vec2(-7.0,  0.0);
  offsets[10] = vec2( 0.0,  7.0);
  offsets[11] = vec2( 0.0, -7.0);

  for (int i = 0; i < 12; i++) {
    vec2 suv = clamp(uv + offsets[i] * uTexelSize * 2.6, vec2(0.001), vec2(0.999));
    vec3 s = texture(uSceneTex, suv).rgb;
    vec3 bright = max(s - vec3(3.2), vec3(0.0));
    bright = bright / (1.0 + bright * 0.25);
    float w = (i < 4) ? 1.2 : ((i < 8) ? 0.85 : 0.50);
    bloom += bright * w;
    totalW += w;
  }

  return bloom / max(totalW, 1.0);
}

void main() {
  vec3 hdr = texture(uSceneTex, vUv).rgb;
  vec3 bloom = sampleSoftBloom(vUv);

  // Subtle solar halo restricted to the sun photosphere (zero cloud-edge burning)
  hdr += bloom * 0.22;

  // Exposure + AgX Filmic Tone Mapping (already outputs sRGB-encoded perceptual curve)
  vec3 srgb = agxToneMap(hdr * uExposure);

  // Subtle photographic optical vignette
  vec2 d = vUv - 0.5;
  float vig = 1.0 - dot(d, d) * 0.12;
  srgb *= vig;

  // Micro blue-noise dither to completely eliminate 8-bit sky gradient banding
  float dither = texture(uBlueNoise, gl_FragCoord.xy / 64.0).r - 0.5;
  srgb += dither * (1.2 / 255.0);

  fragColor = vec4(clamp(srgb, 0.0, 1.0), 1.0);
}
`;
