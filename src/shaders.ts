export const VERTEX_SRC = /* glsl */ `#version 300 es
in vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

/**
 * MAX_ITER is baked in at compile time so the loop bound is a true
 * compile-time constant (avoids driver-specific GLSL ES 3.0 quirks).
 */
export function buildFragmentSrc(maxIter: number): string {
  return /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

#define MAX_ITER ${maxIter}

// Each texel = (Zr_n, Zi_n).  Width = MAX_ITER+1, Height = 1.
uniform sampler2D u_orbit;
// Actual valid orbit length (≤ MAX_ITER; orbit may escape early).
uniform int       u_orbitLen;
uniform vec2      u_resolution;
// World-units visible along the vertical axis.
uniform float     u_scale;
// World-space offset: viewCenter − referenceCenter.
// Usually (0,0); non-zero when the reference orbit is not at the view centre.
uniform vec2      u_refOffset;

out vec4 fragColor;

// Cosine palette — Inigo Quilez
vec3 palette(float t) {
  return 0.5 + 0.5 * cos(6.2831853 * (vec3(1.0) * t + vec3(0.0, 0.33, 0.67)));
}

void main() {
  // δc: pixel offset from the *reference point* in world space.
  // = (pixel − viewCentre) + (viewCentre − refCentre)
  vec2 dc = (gl_FragCoord.xy - u_resolution * 0.5) / u_resolution.y * u_scale
            + u_refOffset;

  vec2  dz     = vec2(0.0);
  float escape = -1.0;

  int limit = min(u_orbitLen, MAX_ITER);

  for (int i = 0; i < MAX_ITER; i++) {
    if (i >= limit) break;

    vec2 Zn  = texelFetch(u_orbit, ivec2(i,   0), 0).rg;  // Z_n
    vec2 Zn1 = texelFetch(u_orbit, ivec2(i+1, 0), 0).rg;  // Z_{n+1}

    // δz_{n+1} = 2·Z_n·δz_n  +  δz_n²  +  δc
    dz = vec2(
      2.0*(Zn.x*dz.x - Zn.y*dz.y) + dz.x*dz.x - dz.y*dz.y + dc.x,
      2.0*(Zn.x*dz.y + Zn.y*dz.x) + 2.0*dz.x*dz.y          + dc.y
    );

    // Full iterate:  z_{n+1} = Z_{n+1} + δz_{n+1}
    vec2  z    = Zn1 + dz;
    float mag2 = dot(z, z);

    if (mag2 > 65536.0) {          // bailout r=256 → r²=65536
      // Smooth iteration count (IQ formula, log base 2).
      escape = float(i + 1) - log2(log2(mag2) * 0.5);
      break;
    }
  }

  if (escape < 0.0) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);   // inside set → black
  } else {
    float t   = fract(escape * 0.02 + 0.5);
    fragColor = vec4(palette(t), 1.0);
  }
}`;
}
