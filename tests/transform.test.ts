import { readFileSync } from 'node:fs';
import { describe as group, expect, it } from 'vitest';
import { parseControlsCsv } from '../src/core/controls';
import {
  applyAffine, describe, fitTransform, invertAffine, residuals, rms, type TiePoint,
} from '../src/core/transform';
import { PN26, rrWorldToPixel } from './rogainingroutes-reference';

const pn26Controls = parseControlsCsv(readFileSync('samples/coords_PN26_utm29n.csv', 'utf8'));

function pn26TiePoints(): TiePoint[] {
  return pn26Controls.map((c) => {
    if (c.position.kind !== 'utm') throw new Error('expected UTM');
    const world = c.position.world;
    return {
      id: c.code,
      world,
      pixel: rrWorldToPixel(world, PN26.start, PN26.startPixel, PN26.metresPerPixel, PN26.angleDeg),
    };
  });
}

group('fitTransform', () => {
  it('recovers the PN26 RogainingRoutes georeference with a Helmert fit', () => {
    const pts = pn26TiePoints();
    expect(pts.length).toBeGreaterThan(30);
    const t = fitTransform(pts, 'helmert');
    const d = describe(t);
    expect(d.metresPerPixelX).toBeCloseTo(PN26.metresPerPixel, 6);
    expect(d.metresPerPixelY).toBeCloseTo(PN26.metresPerPixel, 6);
    expect(d.rotationDeg).toBeCloseTo(PN26.angleDeg, 6);
    expect(rms(residuals(t, pts).map((r) => r.metres))).toBeLessThan(1e-6);
    const startPx = invertAffine(t, PN26.start);
    expect(startPx.x).toBeCloseTo(369, 6);
    expect(startPx.y).toBeCloseTo(839, 6);
  });

  it('works with the minimum number of points', () => {
    const pts = pn26TiePoints();
    expect(describe(fitTransform(pts.slice(0, 2), 'helmert')).metresPerPixelX).toBeCloseTo(PN26.metresPerPixel, 6);
    expect(describe(fitTransform(pts.slice(0, 3), 'affine')).metresPerPixelX).toBeCloseTo(PN26.metresPerPixel, 6);
  });

  it('affine fit captures non-uniform scale that Helmert cannot', () => {
    const pts: TiePoint[] = [
      { id: 'a', pixel: { x: 0, y: 0 }, world: { e: 1000, n: 5000 } },
      { id: 'b', pixel: { x: 100, y: 0 }, world: { e: 1400, n: 5000 } },
      { id: 'c', pixel: { x: 0, y: 100 }, world: { e: 1000, n: 4500 } },
      { id: 'd', pixel: { x: 100, y: 100 }, world: { e: 1400, n: 4500 } },
    ];
    const affine = fitTransform(pts, 'affine');
    expect(rms(residuals(affine, pts).map((r) => r.metres))).toBeLessThan(1e-9);
    expect(describe(affine).metresPerPixelX).toBeCloseTo(4, 9);
    expect(describe(affine).metresPerPixelY).toBeCloseTo(5, 9);
    expect(rms(residuals(fitTransform(pts, 'helmert'), pts).map((r) => r.metres))).toBeGreaterThan(10);
  });

  it('reports a bad point through its residual', () => {
    const pts = pn26TiePoints();
    pts[5] = { ...pts[5], pixel: { x: pts[5].pixel.x + 20, y: pts[5].pixel.y } };
    const res = residuals(fitTransform(pts, 'helmert'), pts);
    const worst = res.reduce((m, r) => (r.metres > m.metres ? r : m));
    expect(worst.id).toBe(pts[5].id);
    expect(worst.metres).toBeGreaterThan(50);
  });

  it('rejects too few points', () => {
    expect(() => fitTransform(pn26TiePoints().slice(0, 2), 'affine')).toThrow();
  });

  it('apply and invert are inverse', () => {
    const t = fitTransform(pn26TiePoints(), 'affine');
    const p = { x: 1234.5, y: 678.9 };
    const back = invertAffine(t, applyAffine(t, p));
    expect(back.x).toBeCloseTo(p.x, 6);
    expect(back.y).toBeCloseTo(p.y, 6);
  });
});
