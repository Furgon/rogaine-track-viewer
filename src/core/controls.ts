import type { LatLon } from './projection';
import type { World } from './transform';

/** A control (checkpoint) with known ground coordinates: either UTM metres or lat/lon. */
export type ControlPosition = { kind: 'utm'; world: World } | { kind: 'latlon'; latlon: LatLon };
export interface Control { code: string; position: ControlPosition }

/**
 * CSV: one control per line, `code,x,y` (separators: comma, semicolon or tab; header lines skipped).
 * Values above 1000 in magnitude are read as UTM `code,easting,northing`;
 * otherwise as `code,lat,lon`.
 */
export function parseControlsCsv(text: string): Control[] {
  const controls: Control[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const cells = line.split(/[,;\t]/).map((c) => c.trim());
    if (cells.length < 3) continue;
    const x = Number(cells[1]);
    const y = Number(cells[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !cells[0]) continue;
    const position: ControlPosition =
      Math.abs(x) > 1000 || Math.abs(y) > 1000
        ? { kind: 'utm', world: { e: x, n: y } }
        : { kind: 'latlon', latlon: { lat: x, lon: y } };
    controls.push({ code: cells[0], position });
  }
  return controls;
}

/** GPX waypoints (`<wpt lat lon><name>`) as controls. */
export function parseControlsGpx(doc: Document): Control[] {
  return Array.from(doc.getElementsByTagName('wpt')).flatMap((wpt, i) => {
    const lat = Number(wpt.getAttribute('lat'));
    const lon = Number(wpt.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    const name = wpt.getElementsByTagName('name')[0]?.textContent?.trim() || `wpt${i + 1}`;
    return [{ code: name, position: { kind: 'latlon' as const, latlon: { lat, lon } } }];
  });
}
