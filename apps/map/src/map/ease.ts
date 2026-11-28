// One ease-out curve for all motion: cubic-bezier(0.23, 1, 0.32, 1), same as --ps-ease-out.

const X1 = 0.23;
const Y1 = 1;
const X2 = 0.32;
const Y2 = 1;

const axis = (t: number, a: number, b: number) =>
  3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;

/** Eased progress (0 to 1) for linear progress `x` (0 to 1). */
export function easeOut(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  // Find the curve parameter t where the curve's x equals the input, by bisection.
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (axis(mid, X1, X2) < x) lo = mid;
    else hi = mid;
  }
  return axis((lo + hi) / 2, Y1, Y2);
}
