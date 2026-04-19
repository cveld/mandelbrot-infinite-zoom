/**
 * Double-double arithmetic — roughly 31 decimal digits of precision.
 * Represents a number as hi + lo where |lo| ≤ ulp(hi)/2.
 *
 * This allows the reference-orbit centre to stay precise far beyond the
 * ~15-digit limit of a regular float64, enabling zoom depths past 1e28.
 */

export type DD = readonly [number, number]; // [hi, lo]

export function ddFrom(x: number): DD { return [x, 0]; }
export function ddHi([hi]: DD): number { return hi; }

/** Knuth two-sum: (a+b) split exactly into (hi, lo). */
function twoSum(a: number, b: number): DD {
  const s = a + b;
  const v = s - a;
  return [s, (a - (s - v)) + (b - v)];
}

/** Dekker split: splits a 53-bit float into two 26-bit halves. */
function split(a: number): [number, number] {
  const c = 134217729 * a; // 2^27 + 1
  const hi = c - (c - a);
  return [hi, a - hi];
}

/** Two-product: (a*b) split exactly into (hi, lo). */
function twoProd(a: number, b: number): DD {
  const p = a * b;
  const [ahi, alo] = split(a);
  const [bhi, blo] = split(b);
  return [p, ((ahi * bhi - p) + ahi * blo + alo * bhi) + alo * blo];
}

export function ddAdd([ahi, alo]: DD, [bhi, blo]: DD): DD {
  const [shi, slo] = twoSum(ahi, bhi);
  return twoSum(shi, alo + blo + slo);
}

export function ddSub(a: DD, [bhi, blo]: DD): DD {
  return ddAdd(a, [-bhi, -blo]);
}

export function ddMul([ahi, alo]: DD, [bhi, blo]: DD): DD {
  const [phi, plo] = twoProd(ahi, bhi);
  return twoSum(phi, ahi * blo + alo * bhi + plo);
}

/** Scale a DD number by an exact float (e.g. 2.0). */
export function ddScale([hi, lo]: DD, s: number): DD {
  return twoSum(hi * s, lo * s);
}
