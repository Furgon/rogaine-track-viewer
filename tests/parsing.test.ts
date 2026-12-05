// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { parseCalibrationFile } from '../src/core/calibration';
import { parseControlsCsv, parseControlsGpx } from '../src/core/controls';
import { parseGpxTrack } from '../src/core/gpx';
import { formatZone, fromUtm, parseZone, toUtm, zoneForLatLon } from '../src/core/projection';
import { trackDurationMs, trackLengthMetres } from '../src/core/track-geometry';

const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml') as unknown as Document;

describe('controls', () => {
  it('reads UTM and lat/lon CSV, skipping headers and comments', () => {
    const c = parseControlsCsv('code;x;y\n# comment\nstart,598260.59,4403052.95\n31\t39.7, -7.9\n');
    expect(c).toEqual([
      { code: 'start', position: { kind: 'utm', world: { e: 598260.59, n: 4403052.95 } } },
      { code: '31', position: { kind: 'latlon', latlon: { lat: 39.7, lon: -7.9 } } },
    ]);
  });

  it('reads GPX waypoints', () => {
    const c = parseControlsGpx(xml('<gpx><wpt lat="39.7" lon="-7.9"><name>101</name></wpt><wpt lat="39.8" lon="-7.8"/></gpx>'));
    expect(c.map((x) => x.code)).toEqual(['101', 'wpt2']);
  });
});

describe('gpx track', () => {
  const doc = xml(`<gpx><trk><name>Morning run</name><trkseg>
    <trkpt lat="39.70" lon="-7.90"><time>2026-12-01T10:45:00Z</time></trkpt>
    <trkpt lat="39.71" lon="-7.90"><time>2026-12-01T10:55:00Z</time></trkpt>
  </trkseg></trk></gpx>`);

  it('reads points, times and name', () => {
    const t = parseGpxTrack(doc, 'file.gpx');
    expect(t.name).toBe('Morning run');
    expect(t.points).toHaveLength(2);
    expect(trackDurationMs(t)).toBe(10 * 60 * 1000);
    // 0.01° of latitude ≈ 1110 m
    expect(trackLengthMetres(t, { zone: 29, south: false })).toBeGreaterThan(1100);
    expect(trackLengthMetres(t, { zone: 29, south: false })).toBeLessThan(1120);
  });

  it('falls back to the file name and tolerates missing time', () => {
    const t = parseGpxTrack(xml('<gpx><trk><trkseg><trkpt lat="1" lon="2"/></trkseg></trk></gpx>'), 'file.gpx');
    expect(t.name).toBe('file.gpx');
    expect(t.points[0].time).toBeNull();
    expect(trackDurationMs(t)).toBeNull();
  });
});

describe('projection', () => {
  it('picks the zone and round-trips', () => {
    const p = { lat: 39.77, lon: -7.93 };
    const z = zoneForLatLon(p);
    expect(formatZone(z)).toBe('29N');
    const back = fromUtm(toUtm(p, z), z);
    expect(back.lat).toBeCloseTo(p.lat, 9);
    expect(back.lon).toBeCloseTo(p.lon, 9);
  });

  it('parses zone strings', () => {
    expect(parseZone('29N')).toEqual({ zone: 29, south: false });
    expect(parseZone(' 33 s')).toEqual({ zone: 33, south: true });
    expect(parseZone('61N')).toBeNull();
    expect(parseZone('abc')).toBeNull();
  });
});

describe('calibration file', () => {
  it('rejects foreign JSON', () => {
    expect(() => parseCalibrationFile('{"foo":1}')).toThrow();
  });
});

import { parsePublishedMap, slugify } from '../src/core/published';

describe('published maps', () => {
  it('slugifies Latin with accents and Cyrillic', () => {
    expect(slugify('Rogaine de Proença-a-Nova 2026')).toBe('rogaine-de-proenca-a-nova-2026');
    expect(slugify('Рогейн Синтра 2027')).toBe('rogeyn-sintra-2027');
    expect(slugify('***')).toBe('map');
  });

  it('reads the committed PN26 map.json', async () => {
    const { readFileSync } = await import('node:fs');
    const m = parsePublishedMap(readFileSync('public/data/maps/proenca-a-nova-2026/map.json', 'utf8'));
    expect(m.points.length).toBe(40);
    expect(m.zone).toEqual({ zone: 29, south: false });
  });

  it('rejects foreign JSON', () => {
    expect(() => parsePublishedMap('{"version":2}')).toThrow();
  });
});
