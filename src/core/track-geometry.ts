import type { Track } from './gpx';
import { toUtm, type UtmZone } from './projection';
import { invertAffine, type Affine, type Pixel } from './transform';

export function trackLengthMetres(track: Track, zone: UtmZone): number {
  let total = 0;
  for (let i = 1; i < track.points.length; i++) {
    const a = toUtm(track.points[i - 1], zone);
    const b = toUtm(track.points[i], zone);
    total += Math.hypot(b.e - a.e, b.n - a.n);
  }
  return total;
}

export function trackToPixels(track: Track, zone: UtmZone, t: Affine): Pixel[] {
  return track.points.map((p) => invertAffine(t, toUtm(p, zone)));
}

export function trackDurationMs(track: Track): number | null {
  const times = track.points.map((p) => p.time).filter((t): t is number => t !== null);
  return times.length >= 2 ? times[times.length - 1] - times[0] : null;
}
