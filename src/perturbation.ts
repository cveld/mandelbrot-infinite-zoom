/**
 * Reference-orbit computation for the Mandelbrot perturbation algorithm.
 *
 * Standard Mandelbrot:  Z_{n+1} = Z_n² + C,  Z_0 = 0
 *
 * For a pixel at  c = C + δc  we write  z_n = Z_n + δz_n  and derive:
 *   δz_{n+1} = 2·Z_n·δz_n + δz_n² + δc
 *
 * The orbit Z_0 … Z_{maxIter} is computed in double-double precision
 * (~31 decimal digits) so the reference stays accurate far past the
 * float64 precision limit.  The GPU only needs float32 for δz (small).
 */

import { type DD, ddAdd, ddSub, ddMul, ddScale, ddFrom } from './doubledouble';

export interface ReferenceOrbit {
  /** Interleaved float32:  [Zr_0, Zi_0, Zr_1, Zi_1, …]
   *  The cast to float32 here is intentional — the GPU operates on δz
   *  (which is small), so ~7-digit precision for Z_n is sufficient. */
  data: Float32Array;
  /** Valid iterations stored; ≤ maxIter (orbit may escape early). */
  length: number;
}

export function computeReferenceOrbit(
  cx: DD,
  cy: DD,
  maxIter: number,
  bailout2 = 256 * 256,
): ReferenceOrbit {
  // +1 entry so the shader can always read Z_{n+1} for the last step.
  const data = new Float32Array((maxIter + 1) * 2);
  let zr: DD = [0, 0];
  let zi: DD = [0, 0];
  let length = maxIter;

  for (let i = 0; i <= maxIter; i++) {
    // Store Z_n (as float32; precision limit is intentional, see above).
    data[i * 2]     = zr[0];
    data[i * 2 + 1] = zi[0];

    // Bailout check using the high word (fast, sufficient precision).
    const zr2 = ddMul(zr, zr);
    const zi2 = ddMul(zi, zi);
    if (zr2[0] + zi2[0] > bailout2) {
      length = i;
      break;
    }

    // Z_{n+1} = Z_n² + C  (double-double precision throughout)
    const newZr = ddAdd(ddSub(zr2, zi2), cx);
    const newZi = ddAdd(ddMul(ddScale(zr, 2), zi), cy);
    zr = newZr;
    zi = newZi;
  }

  return { data, length };
}

/**
 * Finds a reference point near (cx, cy) whose orbit runs for at least
 * MIN_ORBIT_FRACTION * maxIter iterations without escaping.
 *
 * The perturbation algorithm breaks when the reference orbit escapes early:
 * any pixel needing more iterations than orbitLen gets classified as "inside
 * the set", making the image look almost entirely black.  Searching outward
 * from the view centre for a long-running (ideally interior) reference fixes
 * this without requiring shader changes — only the refOffset uniform needs
 * to carry the displacement between the chosen reference and the view centre.
 *
 * Returns the best reference found and its pre-computed orbit.
 */
export interface GoodReference {
  refCx: DD;
  refCy: DD;
  orbit: ReferenceOrbit;
}

const MIN_ORBIT_FRACTION = 0.5;

export function findGoodReference(
  cx: DD,
  cy: DD,
  scale: number,
  maxIter: number,
): GoodReference {
  const threshold = Math.ceil(maxIter * MIN_ORBIT_FRACTION);

  // Fast check: is the view centre already good enough?
  let best = computeReferenceOrbit(cx, cy, maxIter);
  if (best.length >= threshold) {
    return { refCx: cx, refCy: cy, orbit: best };
  }

  // Search on rings of increasing radius around the view centre.
  // We try 8 compass directions at each radius.
  const fractions = [0.02, 0.08, 0.2, 0.5, 1.0, 2.0];
  const angles    = [0, 45, 90, 135, 180, 225, 270, 315];
  const DEG       = Math.PI / 180;

  let bestLen  = best.length;
  let bestRefCx: DD = cx;
  let bestRefCy: DD = cy;

  outer:
  for (const f of fractions) {
    const r = scale * f;
    for (const deg of angles) {
      const dx = r * Math.cos(deg * DEG);
      const dy = r * Math.sin(deg * DEG);
      const testCx = ddAdd(cx, ddFrom(dx));
      const testCy = ddAdd(cy, ddFrom(dy));
      const orbit  = computeReferenceOrbit(testCx, testCy, maxIter);
      if (orbit.length > bestLen) {
        bestLen   = orbit.length;
        best      = orbit;
        bestRefCx = testCx;
        bestRefCy = testCy;
      }
      if (bestLen >= threshold) break outer;
    }
  }

  return { refCx: bestRefCx, refCy: bestRefCy, orbit: best };
}
