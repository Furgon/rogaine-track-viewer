import type { Control } from './controls';
import { toUtm, type UtmZone } from './projection';
import type { Pixel, TiePoint, TransformKind, World } from './transform';

/** A tie point as the user created it: a pixel bound to a control or to typed ground coordinates. */
export interface CalibrationPoint { id: string; pixel: Pixel; source: Control['position'] }

/** Saved map georeference. Version it so old files can be read later. */
export interface CalibrationFile {
  version: 1;
  image: { name: string; width: number; height: number };
  zone: UtmZone;
  kind: TransformKind;
  points: CalibrationPoint[];
}

export function worldOf(source: Control['position'], zone: UtmZone): World {
  return source.kind === 'utm' ? source.world : toUtm(source.latlon, zone);
}

export function tiePoints(points: CalibrationPoint[], zone: UtmZone): TiePoint[] {
  return points.map((p) => ({ id: p.id, pixel: p.pixel, world: worldOf(p.source, zone) }));
}

export function parseCalibrationFile(text: string): CalibrationFile {
  const data = JSON.parse(text) as CalibrationFile;
  if (data.version !== 1 || !Array.isArray(data.points) || !data.zone) {
    throw new Error('not a rogaine-track-viewer calibration file (version 1)');
  }
  return data;
}
