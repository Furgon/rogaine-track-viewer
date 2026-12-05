import type { Pixel, World } from '../src/core/transform';

/**
 * UTM → pixel exactly as RogainingRoutes does it (coord_to_pixel without int rounding):
 * offset from the start in metres / metres-per-pixel, y flipped,
 * then rotated counter-clockwise (in pixel axes) around the start pixel.
 * Used only as an independent reference for tests.
 */
export function rrWorldToPixel(
  w: World, start: World, startPixel: Pixel, metresPerPixel: number, angleDeg: number,
): Pixel {
  const px = (w.e - start.e) / metresPerPixel + startPixel.x;
  const py = -(w.n - start.n) / metresPerPixel + startPixel.y;
  const ang = (angleDeg * Math.PI) / 180;
  const dx = px - startPixel.x;
  const dy = py - startPixel.y;
  return {
    x: startPixel.x + Math.cos(ang) * dx - Math.sin(ang) * dy,
    y: startPixel.y + Math.sin(ang) * dx + Math.cos(ang) * dy,
  };
}

/** Proença-a-Nova 2026 parameters (rogaine-results site): -x 369 -y 839 -d 100 -l 16362 -a 0.56 */
export const PN26 = {
  start: { e: 598260.59, n: 4403052.95 },
  startPixel: { x: 369, y: 839 },
  metresPerPixel: (16362 * 0.0254) / 100,
  angleDeg: 0.56,
};
