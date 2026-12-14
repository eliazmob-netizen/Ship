export const TEMPORAL_FRAGMENT_GLSL = /* glsl */ `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uCurrentTex;
uniform sampler2D uHistoryTex;
uniform vec2 uTexelSize;

uniform vec3 uCameraPos;
uniform mat4 uInvViewProj;
uniform mat4 uPrevViewProj;
uniform float uHistoryValid;
uniform float uBlendFactor;

// YCoCg color space for perceptual variance clipping (prevents color ghosting)
vec3 rgbToYCoCg(vec3 c) {
  return vec3(
     0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
     0.5  * c.r             - 0.5  * c.b,
    -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
  );
}

vec3 yCoCgToRgb(vec3 c) {
  return vec3(
    c.x + c.y - c.z,
    c.x       + c.z,
    c.x - c.y - c.z
  );
}

void main() {
  vec4 currentSample = texture(uCurrentTex, vUv);
  vec3 currentCol = currentSample.rgb;
  float effDist = max(currentSample.a, 100.0);

  if (uHistoryValid < 0.5) {
    fragColor = currentSample;
    return;
  }

  // Reconstruct 3D world position at cloud optical centroid for accurate reprojection
  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 farClip = uInvViewProj * vec4(ndc, 1.0, 1.0);
  vec3 farWorld = farClip.xyz / farClip.w;
  vec3 rd = normalize(farWorld - uCameraPos);
  vec3 worldPos = uCameraPos + rd * effDist;

  vec4 prevClip = uPrevViewProj * vec4(worldPos, 1.0);
  if (prevClip.w <= 0.001) {
    fragColor = currentSample;
    return;
  }

  vec2 prevUv = (prevClip.xy / prevClip.w) * 0.5 + 0.5;
  if (prevUv.x < 0.0 || prevUv.x > 1.0 || prevUv.y < 0.0 || prevUv.y > 1.0) {
    fragColor = currentSample;
    return;
  }

  // 3x3 neighborhood variance statistics in YCoCg
  vec3 m1 = vec3(0.0);
  vec3 m2 = vec3(0.0);
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 uv = clamp(vUv + vec2(float(dx), float(dy)) * uTexelSize, vec2(0.0), vec2(1.0));
      vec3 c = rgbToYCoCg(texture(uCurrentTex, uv).rgb);
      m1 += c;
      m2 += c * c;
    }
  }
  vec3 mean = m1 / 9.0;
  vec3 variance = max(m2 / 9.0 - mean * mean, vec3(0.0));
  vec3 sigma = sqrt(variance);

  float gamma = 1.25;
  vec3 boxMin = mean - gamma * sigma;
  vec3 boxMax = mean + gamma * sigma;

  vec3 historyRgb = texture(uHistoryTex, prevUv).rgb;
  vec3 historyYCoCg = clamp(rgbToYCoCg(historyRgb), boxMin, boxMax);
  vec3 clampedHistory = max(yCoCgToRgb(historyYCoCg), vec3(0.0));

  vec3 blended = mix(currentCol, clampedHistory, uBlendFactor);
  fragColor = vec4(blended, effDist);
}
`;
