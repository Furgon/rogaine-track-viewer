import { solveLeastSquares } from './linalg';

/** Image pixel: x to the right, y down. */
export interface Pixel { x: number; y: number }
/** Projected (UTM) coordinates in metres. */
export interface World { e: number; n: number }

/**
 * Pixel → world affine transform:
 *   e = a·x + b·y + c
 *   n = d·x + f·y + g
 */
export interface Affine { a: number; b: number; c: number; d: number; f: number; g: number }

export type TransformKind = 'helmert' | 'affine';

export interface TiePoint { id: string; pixel: Pixel; world: World }

export const MIN_POINTS: Record<TransformKind, number> = { helmert: 2, affine: 3 };

export function applyAffine(t: Affine, p: Pixel): World {
  return { e: t.a * p.x + t.b * p.y + t.c, n: t.d * p.x + t.f * p.y + t.g };
}

export function invertAffine(t: Affine, w: World): Pixel {
  const det = t.a * t.f - t.b * t.d;
  const de = w.e - t.c;
  const dn = w.n - t.g;
  return { x: (t.f * de - t.b * dn) / det, y: (-t.d * de + t.a * dn) / det };
}

/**
 * Least-squares fit of a pixel → world transform.
 * helmert: similarity (shift, rotation, uniform scale), y axis flipped (image y down, north up).
 * affine: general 6-parameter transform (handles non-uniform scale and skew).
 * Coordinates are centred before solving for numerical stability.
 */
export function fitTransform(points: TiePoint[], kind: TransformKind): Affine {
  if (points.length < MIN_POINTS[kind]) {
    throw new Error(`${kind} needs at least ${MIN_POINTS[kind]} points`);
  }
  const mx = mean(points.map((p) => p.pixel.x));
  const my = mean(points.map((p) => p.pixel.y));
  const me = mean(points.map((p) => p.world.e));
  const mn = mean(points.map((p) => p.world.n));

  let a: number, b: number, d: number, f: number;
  if (kind === 'helmert') {
    // e' = p·x' + q·y',  n' = q·x' − p·y'
    const rows: number[][] = [];
    const rhs: number[] = [];
    for (const pt of points) {
      const x = pt.pixel.x - mx;
      const y = pt.pixel.y - my;
      rows.push([x, y]); rhs.push(pt.world.e - me);
      rows.push([-y, x]); rhs.push(pt.world.n - mn);
    }
    const [p, q] = solveLeastSquares(rows, rhs);
    a = p; b = q; d = q; f = -p;
  } else {
    const rows = points.map((pt) => [pt.pixel.x - mx, pt.pixel.y - my]);
    [a, b] = solveLeastSquares(rows, points.map((pt) => pt.world.e - me));
    [d, f] = solveLeastSquares(rows, points.map((pt) => pt.world.n - mn));
  }
  return { a, b, c: me - a * mx - b * my, d, f, g: mn - d * mx - f * my };
}

export interface Residual { id: string; metres: number }

export function residuals(t: Affine, points: TiePoint[]): Residual[] {
  return points.map((pt) => {
    const w = applyAffine(t, pt.pixel);
    return { id: pt.id, metres: Math.hypot(w.e - pt.world.e, w.n - pt.world.n) };
  });
}

export function rms(values: number[]): number {
  return values.length ? Math.sqrt(mean(values.map((v) => v * v))) : 0;
}

/**
 * Human-readable summary: metres per pixel along image x and y, and the angle of the
 * image x axis from grid east in degrees (counter-clockwise positive). The sign matches
 * the RogainingRoutes `-a` option (verified in tests on the PN26 map).
 */
export function describe(t: Affine): { metresPerPixelX: number; metresPerPixelY: number; rotationDeg: number } {
  return {
    metresPerPixelX: Math.hypot(t.a, t.d),
    metresPerPixelY: Math.hypot(t.b, t.f),
    rotationDeg: (Math.atan2(t.d, t.a) * 180) / Math.PI,
  };
}

function mean(values: number[]): number {
  return values.reduce((s, v) => s + v, 0) / values.length;
}
