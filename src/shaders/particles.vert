precision highp float;

attribute vec2 a_uv;
attribute vec3 a_seed;

uniform sampler2D u_videoTex;
uniform float u_hasVideoFrame;
uniform float u_time;
uniform float u_formation;
uniform float u_dissolve;
uniform vec2 u_stageScale;
uniform vec2 u_resolution;
uniform vec2 u_texelStep;
uniform float u_dpr;
uniform float u_pointScale;

varying float v_luma;
varying float v_alpha;
varying float v_edge;

float getLuma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  // Sample live video frame and neighbor pixels for subtle structural edge definition
  vec3 c0 = texture2D(u_videoTex, a_uv).rgb;
  vec3 cR = texture2D(u_videoTex, min(a_uv + vec2(u_texelStep.x, 0.0), vec2(1.0))).rgb;
  vec3 cD = texture2D(u_videoTex, min(a_uv + vec2(0.0, u_texelStep.y), vec2(1.0))).rgb;

  float rawLuma = getLuma(c0);
  float edge = clamp((abs(rawLuma - getLuma(cR)) + abs(rawLuma - getLuma(cD))) * 4.5, 0.0, 1.0);

  // Lift midtones with gamma while preserving genuine blacks and facial contours
  float gammaLuma = pow(clamp(rawLuma, 0.0, 1.0), 0.75);
  float contrastLuma = smoothstep(0.02, 0.88, gammaLuma);
  float sculpted = mix(gammaLuma, contrastLuma, 0.58);
  float videoLuma = clamp(sculpted + edge * 0.18, 0.0, 1.0);

  // Initial monochrome dust luminance before first frame arrives
  float dustLuma = 0.12 + 0.52 * pow(a_seed.x, 1.5);
  float luma = mix(dustLuma, videoLuma, u_hasVideoFrame);

  // Target position in clip space (16:9 eye frame)
  vec2 targetXY = (a_uv * 2.0 - 1.0) * u_stageScale;

  // Staggered per-particle 3.6s convergence: chaos from across 3D void -> face
  float stagger = a_seed.z * 0.24;
  float localForm = clamp((u_formation - stagger) / (1.0 - 0.24), 0.0, 1.0);
  // Smooth gravitational S-curve across the full 3.6s assembly
  float easeOut = smoothstep(0.0, 1.0, pow(localForm, 1.15));
  float chaos = 1.0 - easeOut;

  // 3D void coordinates spread across the entire viewport and deep Z space
  float theta = a_seed.x * 6.2831853 + a_seed.z * 3.14159;
  float phi = (a_seed.y - 0.5) * 3.14159;
  float voidRadius = 0.55 + 1.85 * pow(a_seed.y, 0.6);

  // Swirl angle decays as particles are pulled inward
  float swirlAngle = chaos * (1.35 * (a_seed.z - 0.5) + 0.55);
  vec2 voidXY = vec2(
    cos(theta + swirlAngle) * voidRadius,
    sin(theta + swirlAngle) * voidRadius * 1.45
  ) + vec2(sin(phi) * 0.35, cos(phi) * 0.45) * chaos;

  // Depth z: starts scattered deep in void (0.45 .. 3.4), settles to ~1.0
  float voidZ = 0.48 + 2.75 * a_seed.y;
  // Subtle volumetric 3D relief once formed (brighter highlights sit slightly forward)
  float formedZ = 1.0 - luma * 0.045;
  float currentZ = mix(voidZ, formedZ, easeOut);

  // Ambient drifting turbulence while floating in void
  vec2 voidDrift = vec2(
    sin(u_time * 0.42 + a_seed.x * 12.566),
    cos(u_time * 0.38 + a_seed.y * 12.566)
  ) * 0.075 * chaos;

  // Subtle living computational motion once formed (0.4-1.1px, keeps eyes crisp)
  vec2 ndcPerPx = 2.0 / max(u_resolution, vec2(1.0));
  vec2 livingMicro = vec2(
    cos(u_time * 1.55 + a_seed.x * 18.849 + a_uv.y * 7.0),
    sin(u_time * 1.35 + a_seed.y * 18.849 + a_uv.x * 7.0)
  ) * (0.35 + 0.65 * a_seed.z) * u_dpr * ndcPerPx * easeOut * (1.0 - u_dissolve);

  // Subtle micro Z-breathing once formed
  float zBreath = sin(u_time * 0.95 + a_seed.z * 9.42) * 0.008 * easeOut;
  currentZ += zBreath;

  // End dissolve: particles loosen, drift outward and fade into void
  float d = clamp(u_dissolve, 0.0, 1.0);
  float dEase = d * d;
  vec2 radialDir = normalize((a_uv - 0.5) + (a_seed.xy - 0.5) * 0.4 + vec2(0.0001));
  vec2 dissolveOffset =
    radialDir * (0.15 + 0.95 * a_seed.z) * dEase +
    vec2(sin(a_seed.y * 10.0 + u_time) * 0.04, 0.18 * a_seed.x) * dEase;
  currentZ += dEase * (0.4 + 0.9 * a_seed.y);

  // Combine 3D position and apply true perspective divide
  vec2 worldXY = mix(voidXY + voidDrift, targetXY, easeOut) + livingMicro + dissolveOffset;
  vec2 projectedXY = worldXY / max(currentZ, 0.35);

  gl_Position = vec4(projectedXY, 0.0, 1.0);

  // Tiny shimmering variation
  float shimmer = 0.88 + 0.12 * sin(u_time * 2.4 + a_seed.z * 15.707);

  // Very fine, dense computational point size scaled by perspective depth
  float depthScale = clamp(1.0 / max(currentZ, 0.5), 0.38, 1.45);
  float lumaSize = 0.65 + 0.58 * luma + 0.18 * edge;
  float formedSize = u_pointScale * u_dpr * lumaSize * shimmer * depthScale;
  float cloudSize = u_pointScale * u_dpr * (0.55 + 0.65 * a_seed.z) * depthScale;
  float dissolveSize = mix(1.0, 0.45, dEase);

  gl_PointSize = max(1.0, mix(cloudSize, formedSize, easeOut) * dissolveSize);

  v_luma = luma;
  v_edge = edge;

  // Keep genuinely dark regions deep while lifting midtones and highlights for readability
  float formedAlpha = mix(0.05, 1.0, smoothstep(0.03, 0.42, luma)) + edge * 0.20;
  float cloudAlpha = (0.18 + 0.45 * a_seed.x) * smoothstep(0.35, 0.95, depthScale);
  float dissolveAlpha = 1.0 - smoothstep(0.04, 1.0, d);

  v_alpha = clamp(mix(cloudAlpha, formedAlpha, easeOut) * dissolveAlpha, 0.0, 1.0);
}
