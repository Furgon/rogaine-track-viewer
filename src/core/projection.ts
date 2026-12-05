import proj4 from 'proj4';
import type { World } from './transform';

export interface LatLon { lat: number; lon: number }
export interface UtmZone { zone: number; south: boolean }

export function zoneForLatLon(p: LatLon): UtmZone {
  const zone = Math.min(60, Math.max(1, Math.floor((p.lon + 180) / 6) + 1));
  return { zone, south: p.lat < 0 };
}

/** Parses "29N", "29 n", "33S". Returns null if not a valid zone. */
export function parseZone(text: string): UtmZone | null {
  const m = /^\s*(\d{1,2})\s*([NnSs])\s*$/.exec(text);
  if (!m) return null;
  const zone = Number(m[1]);
  if (zone < 1 || zone > 60) return null;
  return { zone, south: m[2].toUpperCase() === 'S' };
}

export function formatZone(z: UtmZone): string {
  return `${z.zone}${z.south ? 'S' : 'N'}`;
}

function utmDef(z: UtmZone): string {
  return `+proj=utm +zone=${z.zone}${z.south ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;
}

export function toUtm(p: LatLon, z: UtmZone): World {
  const [e, n] = proj4('WGS84', utmDef(z), [p.lon, p.lat]);
  return { e, n };
}

export function fromUtm(w: World, z: UtmZone): LatLon {
  const [lon, lat] = proj4(utmDef(z), 'WGS84', [w.e, w.n]);
  return { lat, lon };
}
